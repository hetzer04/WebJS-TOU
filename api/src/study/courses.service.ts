import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import { User, UserDocument } from '../auth/user.schema';
import { ApiException } from '../common/api-error';
import { BoundedCacheService } from '../common/cache.service';
import { AuthUser } from '../common/decorators';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  AssignmentQueryDto,
  CategoryQueryDto,
  CourseQueryDto,
  CreateAssignmentDto,
  CreateCategoryDto,
  CreateCourseDto,
  DropEnrollmentDto,
  EnrollStudentDto,
  UpdateAssignmentStatusDto,
  UpdateCategoryDto,
  UpdateCourseDto,
} from './study.dto';
import {
  Assignment,
  AssignmentDocument,
  Category,
  CategoryDocument,
  Course,
  CourseDocument,
  Enrollment,
  EnrollmentDocument,
} from './study.schemas';

const COURSE_CACHE_TTL_MS = 60_000; // 60 секунд по разделу 11 ТЗ

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class CoursesService {
  constructor(
    @InjectModel(Category.name)
    private readonly categoryModel: Model<CategoryDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(Enrollment.name)
    private readonly enrollmentModel: Model<EnrollmentDocument>,
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly cache: BoundedCacheService,
    private readonly realtime: RealtimeGateway,
  ) {}

  courseCacheKey(courseId: string): string {
    return `course:detail:${courseId}`;
  }

  // --- Справочник категорий с parent_id ---

  async listCategories(query: CategoryQueryDto) {
    const filter: FilterQuery<CategoryDocument> = {};
    if (query.includeArchived !== 'true') {
      filter.archived = false;
    }
    if (query.parentId) {
      filter.parentId = new Types.ObjectId(query.parentId);
    }
    if (query.q?.trim()) {
      filter.name = { $regex: escapeRegex(query.q.trim()), $options: 'i' };
    }

    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.categoryModel
        .find(filter)
        .sort({ name: 1 })
        .skip(skip)
        .limit(query.limit)
        .lean(),
      this.categoryModel.countDocuments(filter),
    ]);

    const parentIds = Array.from(
      new Set(docs.filter((d) => d.parentId).map((d) => String(d.parentId))),
    );
    const parents = parentIds.length
      ? await this.categoryModel
          .find({ _id: { $in: parentIds.map((id) => new Types.ObjectId(id)) } })
          .select('_id name')
          .lean()
      : [];
    const parentMap = new Map(parents.map((p) => [String(p._id), p.name]));

    return {
      items: docs.map((d) => ({
        id: String(d._id),
        name: d.name,
        slug: d.slug,
        parentId: d.parentId ? String(d.parentId) : null,
        parentName: d.parentId ? (parentMap.get(String(d.parentId)) ?? null) : null,
        archived: d.archived,
        version: d.version,
      })),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async createCategory(dto: CreateCategoryDto) {
    let parentObjectId: Types.ObjectId | null = null;
    if (dto.parentId) {
      const parent = await this.categoryModel.findById(dto.parentId).lean();
      if (!parent || parent.archived) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'INVALID_PARENT_CATEGORY',
          'Родительская категория не найдена или архивирована',
          { parentId: 'Укажите действующую родительскую категорию' },
        );
      }
      parentObjectId = new Types.ObjectId(dto.parentId);
    }

    const created = await this.categoryModel.create({
      name: dto.name.trim(),
      slug: dto.slug.trim().toLowerCase(),
      parentId: parentObjectId,
      archived: false,
      version: 1,
    });

    return {
      id: String(created._id),
      name: created.name,
      slug: created.slug,
      parentId: created.parentId ? String(created.parentId) : null,
      archived: created.archived,
      version: created.version,
    };
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    const existing = await this.categoryModel.findById(id).lean();
    if (!existing) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'CATEGORY_NOT_FOUND',
        'Категория не найдена',
      );
    }

    // Раздел 5.3: перед архивированием связанного справочника проверить зависимости, сохраняя историю
    if (dto.archived === true && !existing.archived) {
      const [activeChildren, activeCourses] = await Promise.all([
        this.categoryModel.countDocuments({
          parentId: new Types.ObjectId(id),
          archived: false,
        }),
        this.courseModel.countDocuments({
          categoryId: new Types.ObjectId(id),
          status: 'active',
        }),
      ]);

      if (activeChildren > 0 || activeCourses > 0) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'CATEGORY_IN_USE',
          `Нельзя архивировать категорию: активных подкатегорий (${activeChildren}), активных курсов (${activeCourses})`,
        );
      }
    }

    const setFields: Record<string, unknown> = {};
    if (dto.name !== undefined) setFields.name = dto.name.trim();
    if (dto.archived !== undefined) setFields.archived = dto.archived;

    const updated = await this.categoryModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), version: dto.version },
        { $set: setFields, $inc: { version: 1 } },
        { new: true },
      )
      .lean();

    if (!updated) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'VERSION_CONFLICT',
        'Категория была изменена другим пользователем. Обновите данные.',
      );
    }

    this.cache.delByPrefix('course:detail:');
    return {
      id: String(updated._id),
      name: updated.name,
      slug: updated.slug,
      parentId: updated.parentId ? String(updated.parentId) : null,
      archived: updated.archived,
      version: updated.version,
    };
  }

  // --- Курсы ---

  async listMyCourses(user: AuthUser, query: CourseQueryDto) {
    const filter: FilterQuery<CourseDocument> = {};

    if (user.role === 'teacher') {
      filter.teacherId = new Types.ObjectId(user.id);
    } else if (user.role === 'student') {
      const enrollments = await this.enrollmentModel
        .find({
          studentId: new Types.ObjectId(user.id),
          status: 'active',
        })
        .select('courseId')
        .lean();
      const courseIds = enrollments.map((e) => e.courseId);
      if (courseIds.length === 0) {
        return { items: [], page: query.page, limit: query.limit, total: 0 };
      }
      filter._id = { $in: courseIds };
    }

    if (query.status) {
      filter.status = query.status;
    }
    if (query.categoryId) {
      filter.categoryId = new Types.ObjectId(query.categoryId);
    }
    if (query.q?.trim()) {
      const escaped = escapeRegex(query.q.trim());
      filter.$or = [
        { title: { $regex: escaped, $options: 'i' } },
        { code: { $regex: escaped, $options: 'i' } },
      ];
    }

    const sortSpec: Record<string, 1 | -1> =
      query.sort === 'createdAt_asc'
        ? { createdAt: 1 }
        : query.sort === 'title_asc'
          ? { title: 1 }
          : { createdAt: -1 };

    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.courseModel
        .find(filter)
        .sort(sortSpec)
        .skip(skip)
        .limit(query.limit)
        .lean(),
      this.courseModel.countDocuments(filter),
    ]);

    const enriched = await this.enrichCourseRows(docs);
    return {
      items: enriched,
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async createCourse(user: AuthUser, dto: CreateCourseDto) {
    const category = await this.categoryModel.findById(dto.categoryId).lean();
    if (!category || category.archived) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'CATEGORY_NOT_AVAILABLE',
        'Выбранная категория не существует или находится в архиве',
        { categoryId: 'Выберите действующую категорию' },
      );
    }

    const created = await this.courseModel.create({
      title: dto.title.trim(),
      description: (dto.description ?? '').trim(),
      code: dto.code.trim().toUpperCase(),
      categoryId: new Types.ObjectId(dto.categoryId),
      teacherId: new Types.ObjectId(user.id), // Владелец назначается строго из проверенного контекста
      status: 'active',
      startDate: dto.startDate,
      version: 1,
    });

    const [item] = await this.enrichCourseRows([created.toObject()]);
    return item;
  }

  /**
   * Проверяет право доступа к курсу:
   * - Преподаватель: только свой курс (чужой приватный объект -> 404, раздел 4.4)
   * - Студент: только курс с активным зачислением (чужой -> 404)
   * - Admin: все курсы
   */
  async assertCourseAccess(
    user: AuthUser,
    courseId: string,
    requireOwnerTeacher = false,
  ): Promise<CourseDocument> {
    const course = await this.courseModel.findById(courseId);
    if (!course) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'COURSE_NOT_FOUND',
        'Курс не найден',
      );
    }

    if (user.role === 'admin') {
      return course;
    }

    if (user.role === 'teacher') {
      if (String(course.teacherId) !== user.id) {
        throw new ApiException(
          HttpStatus.NOT_FOUND,
          'COURSE_NOT_FOUND',
          'Курс не найден',
        );
      }
      return course;
    }

    if (requireOwnerTeacher) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Операция разрешена только преподавателю курса',
      );
    }

    const activeEnrollment = await this.enrollmentModel
      .findOne({
        courseId: course._id,
        studentId: new Types.ObjectId(user.id),
        status: 'active',
      })
      .select('_id')
      .lean();

    if (!activeEnrollment) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'COURSE_NOT_FOUND',
        'Курс не найден',
      );
    }

    return course;
  }

  async getCourseDetail(user: AuthUser, courseId: string) {
    // 1. Сначала обязательная проверка доступа (чужой курс -> 404)
    await this.assertCourseAccess(user, courseId, false);

    // 2. Чтение описания курса из ограниченного кеша (TTL 60 сек, без личных оценок!)
    const cacheKey = this.courseCacheKey(courseId);
    const cached = this.cache.get<Record<string, unknown>>(cacheKey);
    if (cached) {
      return { ...cached, cacheHit: true };
    }

    const course = await this.courseModel.findById(courseId).lean();
    if (!course) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'COURSE_NOT_FOUND',
        'Курс не найден',
      );
    }

    const [enriched] = await this.enrichCourseRows([course]);
    const [assignmentsCount, activeEnrollmentsCount] = await Promise.all([
      this.assignmentModel.countDocuments({ courseId: course._id }),
      this.enrollmentModel.countDocuments({
        courseId: course._id,
        status: 'active',
      }),
    ]);

    const detail = {
      ...enriched,
      assignmentsCount,
      activeEnrollmentsCount,
    };

    this.cache.set(cacheKey, detail, COURSE_CACHE_TTL_MS);
    return { ...detail, cacheHit: false };
  }

  async updateCourse(user: AuthUser, courseId: string, dto: UpdateCourseDto) {
    await this.assertCourseAccess(user, courseId, true);

    if (dto.categoryId) {
      const category = await this.categoryModel.findById(dto.categoryId).lean();
      if (!category || category.archived) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'CATEGORY_NOT_AVAILABLE',
          'Выбранная категория не существует или архивирована',
          { categoryId: 'Выберите действующую категорию' },
        );
      }
    }

    const setFields: Record<string, unknown> = {};
    if (dto.title !== undefined) setFields.title = dto.title.trim();
    if (dto.description !== undefined) setFields.description = dto.description.trim();
    if (dto.categoryId !== undefined) {
      setFields.categoryId = new Types.ObjectId(dto.categoryId);
    }
    if (dto.status !== undefined) setFields.status = dto.status;

    // Раздел 5.5: условное обновление по version с увеличением на 1
    const updated = await this.courseModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(courseId), version: dto.version },
        { $set: setFields, $inc: { version: 1 } },
        { new: true },
      )
      .lean();

    if (!updated) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'VERSION_CONFLICT',
        'Курс уже был изменен в другом окне (устаревшая версия). Обновите данные карточки.',
      );
    }

    // Раздел 11: немедленная очистка кеша описания курса при изменении
    this.cache.del(this.courseCacheKey(courseId));

    const [enriched] = await this.enrichCourseRows([updated]);
    return enriched;
  }

  // --- Зачисления ---

  async enrollStudent(user: AuthUser, courseId: string, dto: EnrollStudentDto) {
    const course = await this.assertCourseAccess(user, courseId, true);
    if (course.status !== 'active') {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'COURSE_ARCHIVED',
        'Нельзя зачислять студентов на архивный курс',
      );
    }

    const normalizedEmail = dto.studentEmail.trim().toLowerCase();
    const student = await this.userModel
      .findOne({ email: normalizedEmail })
      .select('_id email displayName role active')
      .lean();

    if (!student || !student.active) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'STUDENT_NOT_FOUND',
        'Активный пользователь с таким email не найден',
        { studentEmail: 'Проверьте email зарегистрированного студента' },
      );
    }

    if (student.role !== 'student') {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'USER_NOT_STUDENT',
        'Зачислить на курс можно только пользователя с ролью студента',
        { studentEmail: `Роль пользователя — ${student.role}, ожидается student` },
      );
    }

    const existingActive = await this.enrollmentModel
      .findOne({
        courseId: course._id,
        studentId: student._id,
        status: 'active',
      })
      .select('_id')
      .lean();

    if (existingActive) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'ALREADY_ENROLLED',
        'Студент уже имеет активное зачисление на данный курс',
        { studentEmail: 'Студент уже зачислен' },
      );
    }

    const created = await this.enrollmentModel.create({
      courseId: course._id,
      studentId: student._id,
      enrolledBy: new Types.ObjectId(user.id),
      status: 'active',
      guardVersion: 0,
      submissionCount: 0,
      lastSubmittedAt: null,
    });

    this.cache.del(this.courseCacheKey(courseId));

    return {
      id: String(created._id),
      courseId: String(created.courseId),
      studentId: String(student._id),
      studentName: student.displayName,
      studentEmail: student.email,
      status: created.status,
      submissionCount: created.submissionCount,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async listCourseEnrollments(user: AuthUser, courseId: string) {
    await this.assertCourseAccess(user, courseId, true);

    const enrollments = await this.enrollmentModel
      .find({ courseId: new Types.ObjectId(courseId) })
      .sort({ status: 1, createdAt: -1 })
      .limit(100)
      .lean();

    const studentIds = enrollments.map((e) => e.studentId);
    const students = studentIds.length
      ? await this.userModel
          .find({ _id: { $in: studentIds } })
          .select('_id displayName email')
          .lean()
      : [];
    const studentMap = new Map(students.map((s) => [String(s._id), s]));

    return {
      items: enrollments.map((e) => {
        const st = studentMap.get(String(e.studentId));
        return {
          id: String(e._id),
          courseId: String(e.courseId),
          studentId: String(e.studentId),
          studentName: st?.displayName ?? 'Неизвестный студент',
          studentEmail: st?.email ?? '',
          status: e.status,
          submissionCount: e.submissionCount,
          lastSubmittedAt: e.lastSubmittedAt ? e.lastSubmittedAt.toISOString() : null,
          createdAt: e.createdAt.toISOString(),
        };
      }),
      page: 1,
      limit: 100,
      total: enrollments.length,
    };
  }

  async dropEnrollment(
    user: AuthUser,
    courseId: string,
    enrollmentId: string,
    _dto: DropEnrollmentDto,
  ) {
    await this.assertCourseAccess(user, courseId, true);

    // Раздел 6.4: проверка исходного состояния — повторное отчисление не проходит второй раз
    const updated = await this.enrollmentModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(enrollmentId),
          courseId: new Types.ObjectId(courseId),
          status: 'active',
        },
        { $set: { status: 'dropped' } },
        { new: true },
      )
      .lean();

    if (!updated) {
      const exists = await this.enrollmentModel
        .findOne({
          _id: new Types.ObjectId(enrollmentId),
          courseId: new Types.ObjectId(courseId),
        })
        .select('status')
        .lean();

      if (!exists) {
        throw new ApiException(
          HttpStatus.NOT_FOUND,
          'ENROLLMENT_NOT_FOUND',
          'Запись о зачислении не найдена',
        );
      }

      throw new ApiException(
        HttpStatus.CONFLICT,
        'INVALID_STATE_TRANSITION',
        'Зачисление уже было отменено ранее',
      );
    }

    this.cache.del(this.courseCacheKey(courseId));
    await this.realtime.revokeCourseMembership(
      String(updated.studentId),
      courseId,
    );

    return {
      id: String(updated._id),
      status: updated.status,
    };
  }

  // --- Задания курса ---

  async createAssignment(
    user: AuthUser,
    courseId: string,
    dto: CreateAssignmentDto,
  ) {
    const course = await this.assertCourseAccess(user, courseId, true);
    if (course.status !== 'active') {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'COURSE_ARCHIVED',
        'Нельзя создавать задания в архивном курсе',
      );
    }

    const dueAt = new Date(dto.dueAt);
    if (Number.isNaN(dueAt.getTime())) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_FORMAT',
        'Некорректная дата срока сдачи dueAt',
        { dueAt: 'Укажите дату в формате ISO 8601 с часовым поясом' },
      );
    }

    const created = await this.assignmentModel.create({
      courseId: course._id,
      createdBy: new Types.ObjectId(user.id),
      title: dto.title.trim(),
      description: dto.description.trim(),
      dueAt,
      maxScore: dto.maxScore,
      status: 'published',
      params: {
        allowLate: dto.params.allowLate,
        maxAttempts: dto.params.maxAttempts,
        minLength: dto.params.minLength,
        formatHint: (dto.params.formatHint ?? '').trim(),
      },
      version: 1,
      guardVersion: 0,
    });

    this.cache.del(this.courseCacheKey(courseId));

    return this.formatAssignment(created.toObject(), course.title, course.code);
  }

  async listCourseAssignments(
    user: AuthUser,
    courseId: string,
    query: AssignmentQueryDto,
  ) {
    const course = await this.assertCourseAccess(user, courseId, false);

    const filter: FilterQuery<AssignmentDocument> = {
      courseId: course._id,
    };
    if (query.status) {
      filter.status = query.status;
    }
    if (query.q?.trim()) {
      filter.title = { $regex: escapeRegex(query.q.trim()), $options: 'i' };
    }

    const sortSpec: Record<string, 1 | -1> =
      query.sort === 'dueAt_desc'
        ? { dueAt: -1 }
        : query.sort === 'createdAt_desc'
          ? { createdAt: -1 }
          : { dueAt: 1 };

    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.assignmentModel
        .find(filter)
        .sort(sortSpec)
        .skip(skip)
        .limit(query.limit)
        .lean(),
      this.assignmentModel.countDocuments(filter),
    ]);

    return {
      items: docs.map((d) => this.formatAssignment(d, course.title, course.code)),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async getAssignmentDetail(user: AuthUser, assignmentId: string) {
    const assignment = await this.assignmentModel.findById(assignmentId).lean();
    if (!assignment) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'ASSIGNMENT_NOT_FOUND',
        'Задание не найдено',
      );
    }

    const course = await this.assertCourseAccess(
      user,
      String(assignment.courseId),
      false,
    );

    const teacher = await this.userModel
      .findById(course.teacherId)
      .select('displayName email')
      .lean();

    return {
      ...this.formatAssignment(assignment, course.title, course.code),
      teacherId: String(course.teacherId),
      teacherName: teacher?.displayName ?? 'Преподаватель',
    };
  }

  async updateAssignmentStatus(
    user: AuthUser,
    assignmentId: string,
    dto: UpdateAssignmentStatusDto,
  ) {
    const assignment = await this.assignmentModel.findById(assignmentId).lean();
    if (!assignment) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'ASSIGNMENT_NOT_FOUND',
        'Задание не найдено',
      );
    }

    const course = await this.assertCourseAccess(
      user,
      String(assignment.courseId),
      true,
    );

    if (assignment.status === dto.status) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'INVALID_STATE_TRANSITION',
        `Задание уже находится в статусе "${dto.status}"`,
      );
    }

    const updated = await this.assignmentModel
      .findOneAndUpdate(
        { _id: assignment._id, version: dto.version },
        { $set: { status: dto.status }, $inc: { version: 1 } },
        { new: true },
      )
      .lean();

    if (!updated) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'VERSION_CONFLICT',
        'Задание было изменено параллельно. Обновите страницу.',
      );
    }

    return this.formatAssignment(updated, course.title, course.code);
  }

  private formatAssignment(
    doc: {
      _id: Types.ObjectId;
      courseId: Types.ObjectId;
      title: string;
      description: string;
      dueAt: Date;
      maxScore: number;
      status: 'published' | 'closed';
      params: {
        allowLate: boolean;
        maxAttempts: number;
        minLength: number;
        formatHint: string;
      };
      version: number;
      createdAt: Date;
      updatedAt: Date;
    },
    courseTitle: string,
    courseCode: string,
  ) {
    return {
      id: String(doc._id),
      courseId: String(doc.courseId),
      courseTitle,
      courseCode,
      title: doc.title,
      description: doc.description,
      dueAt: doc.dueAt.toISOString(),
      maxScore: doc.maxScore,
      status: doc.status,
      params: {
        allowLate: doc.params.allowLate,
        maxAttempts: doc.params.maxAttempts,
        minLength: doc.params.minLength,
        formatHint: doc.params.formatHint,
      },
      version: doc.version,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  private async enrichCourseRows(
    docs: Array<{
      _id: Types.ObjectId;
      title: string;
      description: string;
      code: string;
      categoryId: Types.ObjectId;
      teacherId: Types.ObjectId;
      status: 'active' | 'archived';
      startDate: string;
      version: number;
      createdAt: Date;
      updatedAt: Date;
    }>,
  ) {
    if (docs.length === 0) return [];

    const categoryIds = Array.from(
      new Set(docs.map((d) => String(d.categoryId))),
    ).map((id) => new Types.ObjectId(id));
    const teacherIds = Array.from(
      new Set(docs.map((d) => String(d.teacherId))),
    ).map((id) => new Types.ObjectId(id));

    const [categories, teachers] = await Promise.all([
      this.categoryModel
        .find({ _id: { $in: categoryIds } })
        .select('_id name slug')
        .lean(),
      this.userModel
        .find({ _id: { $in: teacherIds } })
        .select('_id displayName email')
        .lean(),
    ]);

    const catMap = new Map(categories.map((c) => [String(c._id), c]));
    const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));

    return docs.map((d) => {
      const cat = catMap.get(String(d.categoryId));
      const teacher = teacherMap.get(String(d.teacherId));
      return {
        id: String(d._id),
        title: d.title,
        description: d.description,
        code: d.code,
        categoryId: String(d.categoryId),
        categoryName: cat?.name ?? 'Без категории',
        teacherId: String(d.teacherId),
        teacherName: teacher?.displayName ?? 'Преподаватель',
        status: d.status,
        startDate: d.startDate,
        version: d.version,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      };
    });
  }
}
