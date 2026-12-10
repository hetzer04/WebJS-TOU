import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page должен быть целым числом' })
  @Min(1, { message: 'page должен быть не меньше 1' })
  page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit должен быть целым числом' })
  @Min(1, { message: 'limit должен быть не меньше 1' })
  @Max(100, { message: 'limit не может превышать 100' })
  limit = 20;
}

export class CategoryQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId({ message: 'Некорректный parentId' })
  parentId?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  includeArchived?: 'true' | 'false';
}

export class CreateCategoryDto {
  @ApiProperty({ example: 'Веб-разработка и серверные системы', minLength: 3, maxLength: 120 })
  @IsString()
  @Length(3, 120, { message: 'Название категории должно быть от 3 до 120 символов' })
  name: string;

  @ApiProperty({ example: 'web-backend', minLength: 2, maxLength: 80 })
  @IsString()
  @Matches(/^[a-z0-9-]+$/, {
    message: 'Slug может содержать только строчные латинские буквы, цифры и дефис',
  })
  @Length(2, 80)
  slug: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsMongoId({ message: 'parentId должен быть корректным ObjectId' })
  parentId?: string | null;
}

export class UpdateCategoryDto {
  @ApiPropertyOptional({ minLength: 3, maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(3, 120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  @ApiProperty({ description: 'Текущая версия документа для контроля конкурентности', example: 1 })
  @IsInt()
  @Min(1)
  version: number;
}

export class CourseQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Поиск по названию или коду курса' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ enum: ['active', 'archived'] })
  @IsOptional()
  @IsIn(['active', 'archived'])
  status?: 'active' | 'archived';

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId({ message: 'Некорректный categoryId' })
  categoryId?: string;

  @ApiPropertyOptional({ enum: ['createdAt_desc', 'createdAt_asc', 'title_asc'] })
  @IsOptional()
  @IsIn(['createdAt_desc', 'createdAt_asc', 'title_asc'])
  sort?: 'createdAt_desc' | 'createdAt_asc' | 'title_asc';
}

export class CreateCourseDto {
  @ApiProperty({ example: 'Веб-программирование на TypeScript и NestJS', minLength: 3, maxLength: 120 })
  @IsString()
  @Length(3, 120, { message: 'Название курса должно быть от 3 до 120 символов' })
  title: string;

  @ApiPropertyOptional({ example: 'Практический курс по разработке fullstack-систем', maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000, { message: 'Описание не должно превышать 4000 символов' })
  description?: string;

  @ApiProperty({ example: 'JS-306', minLength: 3, maxLength: 24 })
  @IsString()
  @Matches(/^[A-Za-z0-9-]+$/, {
    message: 'Код курса может содержать латинские буквы, цифры и дефис',
  })
  @Length(3, 24, { message: 'Код курса должен быть от 3 до 24 символов' })
  code: string;

  @ApiProperty({ example: '675000000000000000000001' })
  @IsMongoId({ message: 'Выберите существующую категорию курса' })
  categoryId: string;

  @ApiProperty({ example: '2026-09-01', description: 'Календарная дата начала курса YYYY-MM-DD' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Дата начала должна быть в формате YYYY-MM-DD',
  })
  startDate: string;
}

export class UpdateCourseDto {
  @ApiPropertyOptional({ minLength: 3, maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(3, 120)
  title?: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  categoryId?: string;

  @ApiPropertyOptional({ enum: ['active', 'archived'] })
  @IsOptional()
  @IsIn(['active', 'archived'])
  status?: 'active' | 'archived';

  @ApiProperty({ example: 1, description: 'Ожидаемая версия курса (optimistic lock)' })
  @IsInt()
  @Min(1)
  version: number;
}

export class EnrollStudentDto {
  @ApiProperty({ example: 'aliya@studytrack.kz', description: 'Email зачисляемого студента' })
  @IsEmail({}, { message: 'Укажите корректный email студента' })
  studentEmail: string;
}

export class DropEnrollmentDto {
  @ApiProperty({ example: 'Перевод студента в другую академическую группу', minLength: 3, maxLength: 300 })
  @IsString()
  @Length(3, 300, { message: 'Укажите причину отчисления (3–300 символов)' })
  reason: string;
}

export class AssignmentParamsDto {
  @ApiProperty({ example: true, default: true })
  @IsBoolean()
  allowLate: boolean;

  @ApiProperty({ example: 5, minimum: 1, maximum: 20 })
  @IsInt()
  @Min(1)
  @Max(20)
  maxAttempts: number;

  @ApiProperty({ example: 20, minimum: 1, maximum: 2000 })
  @IsInt()
  @Min(1)
  @Max(2000)
  minLength: number;

  @ApiPropertyOptional({ example: 'Опишите решение и приложите выводы по проверке', maxLength: 240 })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  formatHint?: string;
}

export class CreateAssignmentDto {
  @ApiProperty({ example: 'Лабораторная №1: Схемы Mongoose и индексы', minLength: 3, maxLength: 120 })
  @IsString()
  @Length(3, 120, { message: 'Название задания должно быть от 3 до 120 символов' })
  title: string;

  @ApiProperty({ example: 'Составьте схему коллекций, уникальные индексы и обоснуйте выбор.', minLength: 5, maxLength: 4000 })
  @IsString()
  @Length(5, 4000, { message: 'Текст задания должен быть от 5 до 4000 символов' })
  description: string;

  @ApiProperty({ example: '2026-12-20T18:59:00.000Z', description: 'ISO 8601 с часовым поясом' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/, {
    message: 'Срок сдачи должен быть в формате ISO 8601 с часовым поясом',
  })
  dueAt: string;

  @ApiProperty({ example: 100, minimum: 1, maximum: 1000 })
  @IsInt({ message: 'Максимальный балл должен быть целым числом' })
  @Min(1)
  @Max(1000)
  maxScore: number;

  @ApiProperty({ type: AssignmentParamsDto })
  @ValidateNested()
  @Type(() => AssignmentParamsDto)
  params: AssignmentParamsDto;
}

export class UpdateAssignmentStatusDto {
  @ApiProperty({ enum: ['published', 'closed'] })
  @IsIn(['published', 'closed'])
  status: 'published' | 'closed';

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  version: number;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class AssignmentQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ enum: ['published', 'closed'] })
  @IsOptional()
  @IsIn(['published', 'closed'])
  status?: 'published' | 'closed';

  @ApiPropertyOptional({ enum: ['dueAt_asc', 'dueAt_desc', 'createdAt_desc'] })
  @IsOptional()
  @IsIn(['dueAt_asc', 'dueAt_desc', 'createdAt_desc'])
  sort?: 'dueAt_asc' | 'dueAt_desc' | 'createdAt_desc';
}

export class CreateSubmissionDto {
  @ApiProperty({
    example: 'Реализованы коллекции users, courses, assignments, submissions и grades с транзакцией Replica Set.',
    minLength: 1,
    maxLength: 10000,
  })
  @IsString({ message: 'Текст работы должен быть строкой' })
  @Length(1, 10000, { message: 'Текст работы должен содержать от 1 до 10000 символов' })
  content: string;
}

export class SubmissionQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ enum: ['submitted', 'graded'] })
  @IsOptional()
  @IsIn(['submitted', 'graded'])
  status?: 'submitted' | 'graded';

  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  isLate?: 'true' | 'false';

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  studentId?: string;
}

export class GradeSubmissionDto {
  @ApiProperty({ example: 92, minimum: 0, maximum: 1000 })
  @IsInt({ message: 'Оценка должна быть целым числом' })
  @Min(0, { message: 'Оценка не может быть меньше 0' })
  @Max(1000, { message: 'Оценка не может превышать 1000' })
  score: number;

  @ApiPropertyOptional({ example: 'Отличная проработка индексов и транзакций!', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string;

  @ApiPropertyOptional({
    description: 'Причина изменения уже выставленной оценки (при переоценке версии)',
    maxLength: 300,
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;

  @ApiPropertyOptional({ description: 'Ожидаемая версия записи работы для защиты от гонки' })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class ReportPeriodQueryDto {
  @ApiPropertyOptional({ example: '2026-10-01', description: 'YYYY-MM-DD или ISO 8601 с TZ' })
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-25', description: 'YYYY-MM-DD или ISO 8601 с TZ (период <= 90 дней)' })
  @IsOptional()
  @IsString()
  to?: string;
}

export class ExportCsvQueryDto extends ReportPeriodQueryDto {
  @ApiProperty({ description: 'ID курса для выгрузки отчета CSV' })
  @IsMongoId({ message: 'Укажите корректный courseId' })
  courseId: string;
}
