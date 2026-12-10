import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

// 1. Категории курсов с parentId (иерархия справочника)
export type CategoryDocument = HydratedDocument<Category>;

@Schema({ collection: 'categories', timestamps: true })
export class Category {
  @Prop({ required: true, trim: true, minlength: 3, maxlength: 120 })
  name: string;

  @Prop({
    required: true,
    trim: true,
    lowercase: true,
    minlength: 2,
    maxlength: 80,
  })
  slug: string;

  @Prop({ type: Types.ObjectId, ref: 'Category', default: null })
  parentId: Types.ObjectId | null;

  @Prop({ required: true, default: false })
  archived: boolean;

  @Prop({ required: true, default: 1, min: 1 })
  version: number;

  createdAt: Date;
  updatedAt: Date;
}

export const CategorySchema = SchemaFactory.createForClass(Category);
CategorySchema.index({ slug: 1 }, { unique: true, name: 'idx_categories_slug_unique' });
CategorySchema.index({ parentId: 1, archived: 1 }, { name: 'idx_categories_parent_archived' });

// 2. Курсы
export type CourseDocument = HydratedDocument<Course>;

@Schema({ collection: 'courses', timestamps: true })
export class Course {
  @Prop({ required: true, trim: true, minlength: 3, maxlength: 120 })
  title: string;

  @Prop({ default: '', trim: true, maxlength: 4000 })
  description: string;

  @Prop({
    required: true,
    trim: true,
    uppercase: true,
    minlength: 3,
    maxlength: 24,
  })
  code: string;

  @Prop({ type: Types.ObjectId, ref: 'Category', required: true })
  categoryId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  teacherId: Types.ObjectId;

  @Prop({
    required: true,
    enum: ['active', 'archived'],
    default: 'active',
  })
  status: 'active' | 'archived';

  // Календарная дата без времени (YYYY-MM-DD) по разделу 5.1 ТЗ
  @Prop({
    required: true,
    match: /^\d{4}-\d{2}-\d{2}$/,
  })
  startDate: string;

  @Prop({ required: true, default: 1, min: 1 })
  version: number;

  createdAt: Date;
  updatedAt: Date;
}

export const CourseSchema = SchemaFactory.createForClass(Course);
CourseSchema.index({ code: 1 }, { unique: true, name: 'idx_courses_code_unique' });
CourseSchema.index(
  { teacherId: 1, status: 1, createdAt: -1 },
  { name: 'idx_courses_teacher_status_created' },
);
CourseSchema.index(
  { categoryId: 1, status: 1 },
  { name: 'idx_courses_category_status' },
);

// 3. Зачисления на курс
export type EnrollmentDocument = HydratedDocument<Enrollment>;

@Schema({ collection: 'enrollments', timestamps: true })
export class Enrollment {
  @Prop({ type: Types.ObjectId, ref: 'Course', required: true })
  courseId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  studentId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  enrolledBy: Types.ObjectId;

  @Prop({
    required: true,
    enum: ['active', 'dropped'],
    default: 'active',
  })
  status: 'active' | 'dropped';

  // Счетчик согласования транзакций при конкурентной сдаче работ (раздел 6.3 ТЗ)
  @Prop({ required: true, default: 0, min: 0 })
  guardVersion: number;

  @Prop({ required: true, default: 0, min: 0 })
  submissionCount: number;

  @Prop({ type: Date, default: null })
  lastSubmittedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

export const EnrollmentSchema = SchemaFactory.createForClass(Enrollment);
// Частичный уникальный индекс: запрещает два действующих (active) зачисления одного студента на курс
EnrollmentSchema.index(
  { courseId: 1, studentId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'active' },
    name: 'idx_enrollments_active_unique',
  },
);
EnrollmentSchema.index(
  { studentId: 1, status: 1, createdAt: -1 },
  { name: 'idx_enrollments_student_status' },
);

// 4. Вложенный объект дополнительных параметров задания (Mongoose Subdocument, раздел 1 и 5)
@Schema({ _id: false })
export class AssignmentParams {
  @Prop({ required: true, default: true })
  allowLate: boolean;

  @Prop({ required: true, default: 5, min: 1, max: 20 })
  maxAttempts: number;

  @Prop({ required: true, default: 10, min: 1, max: 2000 })
  minLength: number;

  @Prop({ default: 'Текстовый ответ или ссылка на репозиторий', maxlength: 240 })
  formatHint: string;
}

export const AssignmentParamsSchema = SchemaFactory.createForClass(AssignmentParams);

// 5. Учебные задания курса
export type AssignmentDocument = HydratedDocument<Assignment>;

@Schema({ collection: 'assignments', timestamps: true })
export class Assignment {
  @Prop({ type: Types.ObjectId, ref: 'Course', required: true })
  courseId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  @Prop({ required: true, trim: true, minlength: 3, maxlength: 120 })
  title: string;

  @Prop({ required: true, trim: true, minlength: 1, maxlength: 4000 })
  description: string;

  @Prop({ type: Date, required: true })
  dueAt: Date;

  @Prop({ required: true, min: 1, max: 1000 })
  maxScore: number;

  @Prop({
    required: true,
    enum: ['published', 'closed'],
    default: 'published',
  })
  status: 'published' | 'closed';

  @Prop({ type: AssignmentParamsSchema, required: true })
  params: AssignmentParams;

  @Prop({ required: true, default: 1, min: 1 })
  version: number;

  @Prop({ required: true, default: 0, min: 0 })
  guardVersion: number;

  createdAt: Date;
  updatedAt: Date;
}

export const AssignmentSchema = SchemaFactory.createForClass(Assignment);
AssignmentSchema.index(
  { courseId: 1, status: 1, dueAt: 1 },
  { name: 'idx_assignments_course_status_due' },
);

// 6. Версии работ студентов
export type SubmissionDocument = HydratedDocument<Submission>;

@Schema({ collection: 'submissions', timestamps: true })
export class Submission {
  @Prop({ type: Types.ObjectId, ref: 'Assignment', required: true })
  assignmentId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Course', required: true })
  courseId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  authorId: Types.ObjectId;

  @Prop({ required: true, min: 1 })
  versionNumber: number;

  @Prop({ required: true, trim: true, minlength: 1, maxlength: 10000 })
  content: string;

  @Prop({ type: Date, required: true })
  submittedAt: Date;

  @Prop({ required: true, default: false })
  isLate: boolean;

  @Prop({
    required: true,
    enum: ['submitted', 'graded'],
    default: 'submitted',
  })
  status: 'submitted' | 'graded';

  @Prop({ type: Number, default: null, min: 0, max: 1000 })
  currentScore: number | null;

  @Prop({ default: '', maxlength: 2000 })
  feedback: string;

  @Prop({ type: Date, default: null })
  gradedAt: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  gradedBy: Types.ObjectId | null;

  @Prop({ required: true, default: 1, min: 1 })
  version: number;

  createdAt: Date;
  updatedAt: Date;
}

export const SubmissionSchema = SchemaFactory.createForClass(Submission);
// Индекс 2 (ключевая предметная уникальность): номер версии уникален внутри пары студент-задание
SubmissionSchema.index(
  { assignmentId: 1, authorId: 1, versionNumber: 1 },
  { unique: true, name: 'idx_submissions_pair_version_unique' },
);
// Индекс 3 (составной индекс списка по фильтру/сортировке и отчетам просрочек)
SubmissionSchema.index(
  { courseId: 1, isLate: 1, submittedAt: -1 },
  { name: 'idx_submissions_course_late_submitted' },
);
SubmissionSchema.index(
  { assignmentId: 1, authorId: 1, status: 1, versionNumber: -1 },
  { name: 'idx_submissions_assignment_author_status' },
);

// 7. Оценки (сохранение всей истории оценивания версий без бесконечного встраивания в один документ)
export type GradeDocument = HydratedDocument<Grade>;

@Schema({ collection: 'grades', timestamps: true })
export class Grade {
  @Prop({ type: Types.ObjectId, ref: 'Submission', required: true })
  submissionId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Assignment', required: true })
  assignmentId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Course', required: true })
  courseId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  studentId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  teacherId: Types.ObjectId;

  @Prop({ required: true, min: 1 })
  versionNumber: number;

  @Prop({ required: true, min: 0, max: 1000 })
  score: number;

  @Prop({ required: true, min: 1, max: 1000 })
  maxScore: number;

  @Prop({ default: '', maxlength: 2000 })
  feedback: string;

  @Prop({ type: Date, required: true })
  gradedAt: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const GradeSchema = SchemaFactory.createForClass(Grade);
GradeSchema.index(
  { submissionId: 1, gradedAt: -1 },
  { name: 'idx_grades_submission_date' },
);
GradeSchema.index(
  { courseId: 1, gradedAt: -1 },
  { name: 'idx_grades_course_date' },
);

export const STUDY_MODELS = [
  { name: Category.name, schema: CategorySchema },
  { name: Course.name, schema: CourseSchema },
  { name: Enrollment.name, schema: EnrollmentSchema },
  { name: Assignment.name, schema: AssignmentSchema },
  { name: Submission.name, schema: SubmissionSchema },
  { name: Grade.name, schema: GradeSchema },
];
