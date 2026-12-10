import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, FilterQuery, Model, Types } from 'mongoose';
import { User, UserDocument } from '../auth/user.schema';
import { ApiException } from '../common/api-error';
import { AuthUser } from '../common/decorators';
import {
  computeLatestGradedResult,
  evaluateSubmissionWindow,
  validateScoreRange,
} from '../common/domain-rules';
import { runInTransaction } from '../common/tx.helper';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CoursesService } from './courses.service';
import {
  CreateSubmissionDto,
  GradeSubmissionDto,
  PaginationQueryDto,
  SubmissionQueryDto,
} from './study.dto';
import {
  Assignment,
  AssignmentDocument,
  Course,
  CourseDocument,
  Enrollment,
  EnrollmentDocument,
  Grade,
  GradeDocument,
  Submission,
  SubmissionDocument,
} from './study.schemas';

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class SubmissionsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(Enrollment.name)
    private readonly enrollmentModel: Model<EnrollmentDocument>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(Submission.name)
    private readonly submissionModel: Model<SubmissionDocument>,
    @InjectModel(Grade.name)
    private readonly gradeModel: Model<GradeDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly coursesService: CoursesService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /**
   * Ключевая операция (раздел 6 ТЗ):
   * Сдача версии: согласованное изменение записи зачисления (guardVersion) в принятом порядке,
   * определение следующего номера версии и вставка новой версии внутри MongoDB-транзакции.
   */
  async createSubmission(
    user: AuthUser,
    assignmentId: string,
    dto: CreateSubmissionDto,
  ) {
    if (user.role !== 'student') {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Отправлять версии работ могут только зачисленные студенты',
      );
    }

    const trimmedContent = dto.content.trim();
    if (!trimmedContent) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Текст работы не может состоять только из пробелов',
        { content: 'Введите содержательный текст ответа' },
      );
    }

    const assignmentCheck = await this.assignmentModel
      .findById(assignmentId)
      .lean();
    if (!assignmentCheck) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'ASSIGNMENT_NOT_FOUND',
        'Задание не найдено',
      );
    }

    // Проверка доступа до предметных деталей (чужой курс -> 404)
    const course = await this.coursesService.assertCourseAccess(
      user,
      String(assignmentCheck.courseId),
      false,
    );

    if (trimmedContent.length < assignmentCheck.params.minLength) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `Текст работы короче минимального порога задания (${assignmentCheck.params.minLength} симв.)`,
        {
          content: `Минимум ${assignmentCheck.params.minLength} символов (сейчас ${trimmedContent.length})`,
        },
      );
    }

    const txResult = await runInTransaction(this.connection, async (session) => {
      const now = new Date();

      // 1. В принятом порядке изменяем общий документ ресурса зачисления (guardVersion) в сессии
      const enrollment = await this.enrollmentModel.findOneAndUpdate(
        {
          courseId: assignmentCheck.courseId,
          studentId: new Types.ObjectId(user.id),
          status: 'active',
        },
        {
          $inc: { guardVersion: 1, submissionCount: 1 },
          $set: { lastSubmittedAt: now },
        },
        { session, new: true },
      );

      if (!enrollment) {
        throw new ApiException(
          HttpStatus.NOT_FOUND,
          'ASSIGNMENT_NOT_FOUND',
          'Активное зачисление на курс не найдено',
        );
      }

      // 2. Перечитываем актуальные условия задания внутри той же транзакции
      const assignment = await this.assignmentModel
        .findById(assignmentId)
        .session(session);
      if (!assignment) {
        throw new ApiException(
          HttpStatus.NOT_FOUND,
          'ASSIGNMENT_NOT_FOUND',
          'Задание не найдено',
        );
      }

      if (assignment.status !== 'published') {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'ASSIGNMENT_CLOSED',
          'Прием работ по данному заданию закрыт преподавателем',
        );
      }

      const { isLate } = evaluateSubmissionWindow(
        now,
        assignment.dueAt,
        assignment.params.allowLate,
      );

      // 3. Определяем следующий уникальный номер версии внутри пары (студент, задание)
      const latestVersionDoc = await this.submissionModel
        .findOne({
          assignmentId: assignment._id,
          authorId: new Types.ObjectId(user.id),
        })
        .sort({ versionNumber: -1 })
        .select('versionNumber')
        .session(session)
        .lean();

      const nextVersion = (latestVersionDoc?.versionNumber ?? 0) + 1;
      if (nextVersion > assignment.params.maxAttempts) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'MAX_ATTEMPTS_EXCEEDED',
          `Исчерпан лимит попыток по заданию (максимум ${assignment.params.maxAttempts})`,
        );
      }

      // 4. Вставляем новую версию работы в той же транзакции
      const [created] = await this.submissionModel.create(
        [
          {
            assignmentId: assignment._id,
            courseId: assignment.courseId,
            authorId: new Types.ObjectId(user.id),
            versionNumber: nextVersion,
            content: trimmedContent,
            submittedAt: now,
            isLate,
            status: 'submitted',
            currentScore: null,
            feedback: '',
            gradedAt: null,
            gradedBy: null,
            version: 1,
          },
        ],
        { session },
      );

      return created.toObject();
    });

    // После успешного коммита транзакции отправляем событие автору и преподавателю курса
    this.realtime.emitSubmissionCreated({
      submissionId: String(txResult._id),
      assignmentId: String(txResult.assignmentId),
      courseId: String(txResult.courseId),
      versionNumber: txResult.versionNumber,
      isLate: txResult.isLate,
      studentId: user.id,
      teacherId: String(course.teacherId),
    });

    return this.formatSubmission(txResult, user.displayName, user.email, assignmentCheck.maxScore);
  }

  async listAssignmentSubmissions(
    user: AuthUser,
    assignmentId: string,
    query: SubmissionQueryDto,
  ) {
    const assignment = await this.assignmentModel.findById(assignmentId).lean();
    if (!assignment) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'ASSIGNMENT_NOT_FOUND',
        'Задание не найдено',
      );
    }

    await this.coursesService.assertCourseAccess(
      user,
      String(assignment.courseId),
      false,
    );

    const filter: FilterQuery<SubmissionDocument> = {
      assignmentId: assignment._id,
    };

    if (user.role === 'student') {
      filter.authorId = new Types.ObjectId(user.id);
    } else if (query.studentId) {
      filter.authorId = new Types.ObjectId(query.studentId);
    }

    if (query.status) {
      filter.status = query.status;
    }
    if (query.isLate !== undefined) {
      filter.isLate = query.isLate === 'true';
    }

    if (query.q?.trim()) {
      const escaped = escapeRegex(query.q.trim());
      if (user.role !== 'student') {
        const matchedUsers = await this.userModel
          .find({
            $or: [
              { displayName: { $regex: escaped, $options: 'i' } },
              { email: { $regex: escaped, $options: 'i' } },
            ],
          })
          .select('_id')
          .limit(50)
          .lean();
        const matchedIds = matchedUsers.map((u) => u._id);
        filter.$or = [
          { content: { $regex: escaped, $options: 'i' } },
          ...(matchedIds.length ? [{ authorId: { $in: matchedIds } }] : []),
        ];
      } else {
        filter.content = { $regex: escaped, $options: 'i' };
      }
    }

    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.submissionModel
        .find(filter)
        .sort({ submittedAt: -1, versionNumber: -1 })
        .skip(skip)
        .limit(query.limit)
        .lean(),
      this.submissionModel.countDocuments(filter),
    ]);

    const authorIds = Array.from(
      new Set(docs.map((d) => String(d.authorId))),
    ).map((id) => new Types.ObjectId(id));
    const authors = authorIds.length
      ? await this.userModel
          .find({ _id: { $in: authorIds } })
          .select('_id displayName email')
          .lean()
      : [];
    const authorMap = new Map(authors.map((a) => [String(a._id), a]));

    let mySummary = null;
    if (user.role === 'student') {
      const allOwn = await this.submissionModel
        .find({
          assignmentId: assignment._id,
          authorId: new Types.ObjectId(user.id),
        })
        .select('versionNumber status currentScore isLate submittedAt')
        .lean();
      mySummary = {
        ...computeLatestGradedResult(allOwn),
        maxScore: assignment.maxScore,
      };
    }

    return {
      items: docs.map((d) => {
        const author = authorMap.get(String(d.authorId));
        return this.formatSubmission(
          d,
          author?.displayName ?? 'Студент',
          author?.email ?? '',
          assignment.maxScore,
        );
      }),
      page: query.page,
      limit: query.limit,
      total,
      summary: mySummary,
    };
  }

  /**
   * Выставление оценки конкретной версии преподавателем:
   * Обновление версии работы и запись оценки с ее датой в коллекцию grades выполняются совместно в транзакции.
   */
  async gradeSubmission(
    user: AuthUser,
    submissionId: string,
    dto: GradeSubmissionDto,
  ) {
    if (user.role === 'student') {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Студент не имеет права выставлять оценки',
      );
    }

    const submissionDoc = await this.submissionModel.findById(submissionId).lean();
    if (!submissionDoc) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'SUBMISSION_NOT_FOUND',
        'Версия работы не найдена',
      );
    }

    // Проверка владения курсом (чужой курс для другого преподавателя -> 404)
    const course = await this.coursesService.assertCourseAccess(
      user,
      String(submissionDoc.courseId),
      true,
    );

    const assignment = await this.assignmentModel
      .findById(submissionDoc.assignmentId)
      .lean();
    if (!assignment) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'ASSIGNMENT_NOT_FOUND',
        'Задание не найдено',
      );
    }

    validateScoreRange(dto.score, assignment.maxScore);

    // Если оценка уже была выставлена и меняется — требуем краткую причину пересмотра (раздел 8.2)
    if (
      submissionDoc.status === 'graded' &&
      submissionDoc.currentScore !== dto.score &&
      (!dto.reason || dto.reason.trim().length < 3)
    ) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'REASON_REQUIRED',
        'При изменении ранее выставленной оценки укажите причину пересмотра (не менее 3 символов)',
        { reason: 'Укажите причину изменения оценки' },
      );
    }

    const feedbackText = dto.reason?.trim()
      ? `${(dto.feedback ?? '').trim()}${dto.feedback ? ' | ' : ''}Причина пересмотра: ${dto.reason.trim()}`
      : (dto.feedback ?? '').trim();

    const updated = await runInTransaction(this.connection, async (session) => {
      const gradedAt = new Date();
      const matchQuery: FilterQuery<SubmissionDocument> = {
        _id: new Types.ObjectId(submissionId),
      };
      if (dto.expectedVersion !== undefined) {
        matchQuery.version = dto.expectedVersion;
      }

      const updatedSub = await this.submissionModel
        .findOneAndUpdate(
          matchQuery,
          {
            $set: {
              status: 'graded',
              currentScore: dto.score,
              feedback: feedbackText,
              gradedAt,
              gradedBy: new Types.ObjectId(user.id),
            },
            $inc: { version: 1 },
          },
          { session, new: true },
        )
        .lean();

      if (!updatedSub) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'VERSION_CONFLICT',
          'Версия работы была изменена параллельно. Обновите данные перед повторным оцениванием.',
        );
      }

      await this.gradeModel.create(
        [
          {
            submissionId: updatedSub._id,
            assignmentId: updatedSub.assignmentId,
            courseId: updatedSub.courseId,
            studentId: updatedSub.authorId,
            teacherId: new Types.ObjectId(user.id),
            versionNumber: updatedSub.versionNumber,
            score: dto.score,
            maxScore: assignment.maxScore,
            feedback: feedbackText,
            gradedAt,
          },
        ],
        { session },
      );

      return updatedSub;
    });

    const author = await this.userModel
      .findById(updated.authorId)
      .select('displayName email')
      .lean();

    this.realtime.emitGradeChanged({
      submissionId: String(updated._id),
      assignmentId: String(updated.assignmentId),
      courseId: String(updated.courseId),
      versionNumber: updated.versionNumber,
      score: dto.score,
      studentId: String(updated.authorId),
      teacherId: String(course.teacherId),
    });

    return this.formatSubmission(
      updated,
      author?.displayName ?? 'Студент',
      author?.email ?? '',
      assignment.maxScore,
    );
  }

  async listSubmissionGradeHistory(user: AuthUser, submissionId: string) {
    const sub = await this.submissionModel.findById(submissionId).lean();
    if (!sub) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'SUBMISSION_NOT_FOUND',
        'Версия работы не найдена',
      );
    }

    if (user.role === 'student') {
      if (String(sub.authorId) !== user.id) {
        throw new ApiException(
          HttpStatus.NOT_FOUND,
          'SUBMISSION_NOT_FOUND',
          'Версия работы не найдена',
        );
      }
    } else {
      await this.coursesService.assertCourseAccess(
        user,
        String(sub.courseId),
        true,
      );
    }

    const grades = await this.gradeModel
      .find({ submissionId: sub._id })
      .sort({ gradedAt: -1 })
      .limit(50)
      .lean();

    const teacherIds = Array.from(
      new Set(grades.map((g) => String(g.teacherId))),
    ).map((id) => new Types.ObjectId(id));
    const teachers = teacherIds.length
      ? await this.userModel
          .find({ _id: { $in: teacherIds } })
          .select('_id displayName')
          .lean()
      : [];
    const teacherMap = new Map(
      teachers.map((t) => [String(t._id), t.displayName]),
    );

    return {
      items: grades.map((g) => ({
        id: String(g._id),
        submissionId: String(g.submissionId),
        versionNumber: g.versionNumber,
        score: g.score,
        maxScore: g.maxScore,
        feedback: g.feedback,
        teacherName: teacherMap.get(String(g.teacherId)) ?? 'Преподаватель',
        gradedAt: g.gradedAt.toISOString(),
      })),
      page: 1,
      limit: 50,
      total: grades.length,
    };
  }

  async getStudentPersonalResults(user: AuthUser, query: PaginationQueryDto) {
    if (user.role !== 'student') {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Экран личных учебных результатов предназначен для студентов',
      );
    }

    const enrollments = await this.enrollmentModel
      .find({ studentId: new Types.ObjectId(user.id), status: 'active' })
      .select('courseId')
      .lean();

    const courseIds = enrollments.map((e) => e.courseId);
    if (courseIds.length === 0) {
      return {
        items: [],
        courseTotals: [],
        page: query.page,
        limit: query.limit,
        total: 0,
      };
    }

    const skip = (query.page - 1) * query.limit;
    const [assignments, total, courses] = await Promise.all([
      this.assignmentModel
        .find({ courseId: { $in: courseIds } })
        .sort({ dueAt: 1 })
        .skip(skip)
        .limit(query.limit)
        .lean(),
      this.assignmentModel.countDocuments({ courseId: { $in: courseIds } }),
      this.courseModel
        .find({ _id: { $in: courseIds } })
        .select('_id title code')
        .lean(),
    ]);

    const courseMap = new Map(courses.map((c) => [String(c._id), c]));
    const assignmentIds = assignments.map((a) => a._id);
    const submissions = assignmentIds.length
      ? await this.submissionModel
          .find({
            assignmentId: { $in: assignmentIds },
            authorId: new Types.ObjectId(user.id),
          })
          .select('assignmentId versionNumber status currentScore isLate submittedAt')
          .lean()
      : [];

    const byAssignment = new Map<string, typeof submissions>();
    for (const sub of submissions) {
      const key = String(sub.assignmentId);
      const arr = byAssignment.get(key) ?? [];
      arr.push(sub);
      byAssignment.set(key, arr);
    }

    const items = assignments.map((a) => {
      const versions = byAssignment.get(String(a._id)) ?? [];
      const calc = computeLatestGradedResult(versions);
      const course = courseMap.get(String(a.courseId));
      return {
        assignmentId: String(a._id),
        assignmentTitle: a.title,
        courseId: String(a.courseId),
        courseTitle: course?.title ?? 'Курс',
        courseCode: course?.code ?? '',
        dueAt: a.dueAt.toISOString(),
        maxScore: a.maxScore,
        effectiveScore: calc.effectiveScore,
        gradedVersionNumber: calc.gradedVersionNumber,
        latestVersionNumber: calc.latestVersionNumber,
        versionsCount: versions.length,
        hasLateSubmission: calc.hasLateSubmission,
      };
    });

    const totalsMap = new Map<
      string,
      {
        courseId: string;
        courseTitle: string;
        earnedScore: number;
        maxPossibleScore: number;
        gradedCount: number;
        assignmentsCount: number;
      }
    >();

    for (const row of items) {
      const cur = totalsMap.get(row.courseId) ?? {
        courseId: row.courseId,
        courseTitle: row.courseTitle,
        earnedScore: 0,
        maxPossibleScore: 0,
        gradedCount: 0,
        assignmentsCount: 0,
      };
      cur.assignmentsCount += 1;
      cur.maxPossibleScore += row.maxScore;
      if (typeof row.effectiveScore === 'number') {
        cur.earnedScore += row.effectiveScore;
        cur.gradedCount += 1;
      }
      totalsMap.set(row.courseId, cur);
    }

    return {
      items,
      courseTotals: Array.from(totalsMap.values()),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  private formatSubmission(
    doc: {
      _id: Types.ObjectId;
      assignmentId: Types.ObjectId;
      courseId: Types.ObjectId;
      authorId: Types.ObjectId;
      versionNumber: number;
      content: string;
      submittedAt: Date;
      isLate: boolean;
      status: 'submitted' | 'graded';
      currentScore: number | null;
      feedback: string;
      gradedAt: Date | null;
      version: number;
    },
    authorName: string,
    authorEmail: string,
    maxScore: number,
  ) {
    return {
      id: String(doc._id),
      assignmentId: String(doc.assignmentId),
      courseId: String(doc.courseId),
      authorId: String(doc.authorId),
      authorName,
      authorEmail,
      versionNumber: doc.versionNumber,
      content: doc.content,
      submittedAt: doc.submittedAt.toISOString(),
      isLate: doc.isLate,
      status: doc.status,
      currentScore: doc.currentScore,
      maxScore,
      feedback: doc.feedback,
      gradedAt: doc.gradedAt ? doc.gradedAt.toISOString() : null,
      version: doc.version,
    };
  }
}
