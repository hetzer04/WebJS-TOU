import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Request, Response } from 'express';
import { FilterQuery, Model, Types } from 'mongoose';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { User, UserDocument } from '../auth/user.schema';
import { ApiException } from '../common/api-error';
import { AuthUser } from '../common/decorators';
import { formatCsvRow, parseReportPeriod } from '../common/domain-rules';
import { CoursesService } from './courses.service';
import { ExportCsvQueryDto, ReportPeriodQueryDto } from './study.dto';
import {
  Assignment,
  AssignmentDocument,
  Enrollment,
  EnrollmentDocument,
  Submission,
  SubmissionDocument,
} from './study.schemas';

interface ReportServiceSummaryItem {
  group: string;
  count: number;
  total: number;
  average: number;
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(Enrollment.name)
    private readonly enrollmentModel: Model<EnrollmentDocument>,
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<SubmissionDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly coursesService: CoursesService,
  ) {}

  /**
   * GET /api/v1/courses/:id/report
   * Объединяет два обязательных отчета раздела 11:
   * 1) Сдаваемость заданий и просрочки (MongoDB aggregation по курсу за период <= 90 дней)
   * 2) Текущие оценки (по последней оцененной версии) и средние результаты через отдельный report-service
   */
  async getCourseReport(
    user: AuthUser,
    courseId: string,
    query: ReportPeriodQueryDto,
  ) {
    // Преподаватель видит отчет своего курса; студент — отчет курса в части общих агрегатов зачисленного курса (чужой -> 404)
    const course = await this.coursesService.assertCourseAccess(
      user,
      courseId,
      false,
    );
    const { from, to } = parseReportPeriod(query.from, query.to);

    const [assignments, activeEnrollments] = await Promise.all([
      this.assignmentModel
        .find({ courseId: course._id })
        .sort({ dueAt: 1 })
        .limit(100)
        .lean(),
      this.enrollmentModel
        .find({ courseId: course._id, status: 'active' })
        .select('studentId')
        .lean(),
    ]);

    const activeStudentIds = activeEnrollments.map((e) => e.studentId);
    const enrolledCount = activeStudentIds.length;

    // 1. MongoDB Aggregation: сдаваемость и просрочки в заданном периоде [from, to]
    const completionAgg =
      assignments.length > 0
        ? await this.submissionModel.aggregate<{
            _id: Types.ObjectId;
            totalVersions: number;
            lateVersions: number;
            submittedStudents: Types.ObjectId[];
            gradedStudents: Types.ObjectId[];
          }>([
            {
              $match: {
                courseId: course._id,
                submittedAt: { $gte: from, $lte: to },
                ...(activeStudentIds.length > 0
                  ? { authorId: { $in: activeStudentIds } }
                  : { authorId: null }),
              },
            },
            {
              $group: {
                _id: '$assignmentId',
                totalVersions: { $sum: 1 },
                lateVersions: {
                  $sum: { $cond: [{ $eq: ['$isLate', true] }, 1, 0] },
                },
                submittedStudents: { $addToSet: '$authorId' },
                gradedStudents: {
                  $addToSet: {
                    $cond: [
                      { $eq: ['$status', 'graded'] },
                      '$authorId',
                      '$$REMOVE',
                    ],
                  },
                },
              },
            },
          ])
        : [];

    const aggByAssignment = new Map(
      completionAgg.map((row) => [String(row._id), row]),
    );

    // 2. Сбор последних оцененных версий (effectiveScore) каждого зачисленного студента для report-service
    const latestGradedDocs =
      assignments.length > 0 && activeStudentIds.length > 0
        ? await this.submissionModel.aggregate<{
            _id: { assignmentId: Types.ObjectId; authorId: Types.ObjectId };
            effectiveScore: number;
          }>([
            {
              $match: {
                courseId: course._id,
                authorId: { $in: activeStudentIds },
                status: 'graded',
                currentScore: { $ne: null },
                submittedAt: { $gte: from, $lte: to },
              },
            },
            { $sort: { versionNumber: -1 } },
            {
              $group: {
                _id: {
                  assignmentId: '$assignmentId',
                  authorId: '$authorId',
                },
                effectiveScore: { $first: '$currentScore' },
              },
            },
            { $limit: 5000 },
          ])
        : [];

    const assignmentTitleMap = new Map(
      assignments.map((a) => [String(a._id), a.title]),
    );

    const anonymizedFacts = latestGradedDocs.map((row) => ({
      group:
        assignmentTitleMap.get(String(row._id.assignmentId)) ??
        String(row._id.assignmentId),
      value: row.effectiveScore,
    }));

    // Вызов изолированного микросервиса report-service (таймаут 3 сек., 503 при недоступности)
    const summaryFromService = await this.callReportService(anonymizedFacts);
    const summaryMap = new Map(
      summaryFromService.map((item) => [item.group, item]),
    );

    const rows = assignments.map((a) => {
      const agg = aggByAssignment.get(String(a._id));
      const submittedStudentsCount = agg ? agg.submittedStudents.length : 0;
      const gradedStudentsCount = agg ? agg.gradedStudents.length : 0;
      const totalVersions = agg?.totalVersions ?? 0;
      const lateVersions = agg?.lateVersions ?? 0;
      const completionRate =
        enrolledCount === 0
          ? 0
          : Math.round((submittedStudentsCount / enrolledCount) * 10000) / 100;

      const scoreStats = summaryMap.get(a.title);
      return {
        assignmentId: String(a._id),
        assignmentTitle: a.title,
        dueAt: a.dueAt.toISOString(),
        maxScore: a.maxScore,
        enrolledStudentsCount: enrolledCount,
        submittedStudentsCount,
        gradedStudentsCount,
        completionRatePercent: completionRate,
        totalVersions,
        lateVersions,
        gradedCount: scoreStats?.count ?? 0,
        totalScore: scoreStats?.total ?? 0,
        averageScore: scoreStats?.average ?? 0,
      };
    });

    const totals = rows.reduce(
      (acc, r) => {
        acc.totalVersions += r.totalVersions;
        acc.lateVersions += r.lateVersions;
        acc.gradedFacts += r.gradedCount;
        acc.sumScoresScaled += Math.round(r.totalScore * 100);
        return acc;
      },
      { totalVersions: 0, lateVersions: 0, gradedFacts: 0, sumScoresScaled: 0 },
    );

    const overallAverageScore =
      totals.gradedFacts === 0
        ? 0
        : Math.round(totals.sumScoresScaled / totals.gradedFacts) / 100;

    return {
      course: {
        id: String(course._id),
        title: course.title,
        code: course.code,
        enrolledStudentsCount: enrolledCount,
      },
      period: {
        from: from.toISOString(),
        to: to.toISOString(),
      },
      items: rows,
      totals: {
        assignmentsCount: rows.length,
        totalVersions: totals.totalVersions,
        lateVersions: totals.lateVersions,
        gradedFacts: totals.gradedFacts,
        totalScore: Math.round(totals.sumScoresScaled) / 100,
        overallAverageScore,
      },
    };
  }

  /**
   * GET /api/v1/reports/export.csv
   * Потоковая выгрузка CSV через курсор MongoDB и pipeline (backpressure) без накопления всего файла в памяти.
   */
  async streamCsvExport(
    user: AuthUser,
    query: ExportCsvQueryDto,
    req: Request,
    res: Response,
  ): Promise<void> {
    // 1. Все проверки доступа и диапазона дат строго ДО отправки HTTP-заголовков (раздел 9.5)
    const course = await this.coursesService.assertCourseAccess(
      user,
      query.courseId,
      false,
    );
    const { from, to } = parseReportPeriod(query.from, query.to);

    const assignments = await this.assignmentModel
      .find({ courseId: course._id })
      .select('_id title maxScore dueAt')
      .lean();
    const assignmentMap = new Map(
      assignments.map((a) => [String(a._id), a]),
    );

    const enrollments = await this.enrollmentModel
      .find({ courseId: course._id })
      .select('studentId')
      .lean();
    const studentIds = enrollments.map((e) => e.studentId);
    const users = studentIds.length
      ? await this.userModel
          .find({ _id: { $in: studentIds } })
          .select('_id displayName email')
          .lean()
      : [];
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    const filter: FilterQuery<SubmissionDocument> = {
      courseId: course._id,
      submittedAt: { $gte: from, $lte: to },
    };
    // Студент выгружает только свои разрешенные записи; преподаватель курса — все работы курса
    if (user.role === 'student') {
      filter.authorId = new Types.ObjectId(user.id);
    }

    const safeCode = course.code.replace(/[^A-Za-z0-9_-]/g, '_');
    res.status(HttpStatus.OK);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="studytrack-report-${safeCode}.csv"`,
    );

    const cursor = this.submissionModel
      .find(filter)
      .sort({ submittedAt: -1 })
      .lean()
      .cursor({ batchSize: 100 });

    const onClose = () => {
      cursor.close().catch(() => undefined);
    };
    req.on('close', onClose);

    // Создаем асинхронный генератор (Readable.from) поверх курсора MongoDB
    async function* generateRows() {
      // UTF-8 BOM + заголовок таблицы
      yield '\uFEFF' +
        formatCsvRow([
          'Код курса',
          'Задание',
          'Студент',
          'Email',
          'Версия',
          'Статус',
          'Просрочена',
          'Оценка',
          'Макс. балл',
          'Комментарий',
          'Дата сдачи (UTC)',
        ]);

      for await (const doc of cursor) {
        const assignment = assignmentMap.get(String(doc.assignmentId));
        const student =
          userMap.get(String(doc.authorId)) ??
          (user.id === String(doc.authorId)
            ? { displayName: user.displayName, email: user.email }
            : undefined);

        yield formatCsvRow([
          course.code,
          assignment?.title ?? String(doc.assignmentId),
          student?.displayName ?? String(doc.authorId),
          student?.email ?? '',
          doc.versionNumber,
          doc.status === 'graded' ? 'Оценена' : 'Отправлена',
          doc.isLate ? 'Да' : 'Нет',
          doc.currentScore !== null ? doc.currentScore : '',
          assignment?.maxScore ?? '',
          doc.feedback ?? '',
          doc.submittedAt.toISOString(),
        ]);
      }
    }

    const passThrough = new Transform({
      transform(chunk, _encoding, callback) {
        callback(null, chunk);
      },
    });

    try {
      await pipeline(Readable.from(generateRows()), passThrough, res);
    } catch (err) {
      await cursor.close().catch(() => undefined);
      // Раздел 9.5: при поздней ошибке потока не отправлять второй JSON-ответ после заголовков
      if (!res.headersSent) {
        throw err;
      }
      res.destroy();
    } finally {
      req.off('close', onClose);
    }
  }

  private async callReportService(
    facts: Array<{ group: string; value: number }>,
  ): Promise<ReportServiceSummaryItem[]> {
    const baseUrl = (
      process.env.REPORT_SERVICE_URL ?? 'http://127.0.0.1:4001'
    ).replace(/\/+$/, '');
    const internalKey =
      process.env.REPORT_SERVICE_KEY ?? 'studytrack-internal-report-key-2026';
    const timeoutMs = Number(process.env.REPORT_SERVICE_TIMEOUT_MS ?? 3000);

    try {
      const response = await fetch(`${baseUrl}/summary`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Key': internalKey,
        },
        body: JSON.stringify({ facts: facts.slice(0, 5000) }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        items?: ReportServiceSummaryItem[];
      };
      return Array.isArray(data.items) ? data.items : [];
    } catch {
      throw new ApiException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'REPORT_SERVICE_UNAVAILABLE',
        'Сервис сводных отчетов временно недоступен (503). Остальные разделы сайта продолжают работу.',
      );
    }
  }
}
