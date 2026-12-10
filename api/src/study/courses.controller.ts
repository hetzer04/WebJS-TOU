import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard, RolesGuard } from '../auth/jwt-auth.guard';
import {
  AuthUser,
  CurrentUser,
  ParseObjectIdPipe,
  Roles,
} from '../common/decorators';
import { CoursesService } from './courses.service';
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

@ApiTags('Courses, Categories & Assignments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/v1')
export class CoursesController {
  constructor(private readonly coursesService: CoursesService) {}

  // --- Категории курсов (с parent_id) ---

  @Get('categories')
  @ApiOperation({ summary: 'Список категорий курсов с поддержкой parentId' })
  listCategories(@Query() query: CategoryQueryDto) {
    return this.coursesService.listCategories(query);
  }

  @Post('categories')
  @Roles('teacher', 'admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Создание категории курса преподавателем или администратором' })
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.coursesService.createCategory(dto);
  }

  @Patch('categories/:id')
  @Roles('teacher', 'admin')
  @ApiOperation({ summary: 'Обновление или архивирование категории с проверкой version' })
  updateCategory(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.coursesService.updateCategory(id, dto);
  }

  // --- Курсы ---

  @Get('courses')
  @ApiOperation({ summary: 'Мои курсы (преподавателю — свои, студенту — зачисленные)' })
  @ApiResponse({ status: 200, description: 'Список курсов с пагинацией items/page/limit/total' })
  listCourses(@CurrentUser() user: AuthUser, @Query() query: CourseQueryDto) {
    return this.coursesService.listMyCourses(user, query);
  }

  @Post('courses')
  @Roles('teacher', 'admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Создание нового курса преподавателем' })
  @ApiResponse({ status: 201, description: 'Курс создан' })
  @ApiResponse({ status: 403, description: 'Запрещено для роли student' })
  @ApiResponse({ status: 409, description: 'Код курса уже занят' })
  createCourse(@CurrentUser() user: AuthUser, @Body() dto: CreateCourseDto) {
    return this.coursesService.createCourse(user, dto);
  }

  @Get('courses/:id')
  @ApiOperation({ summary: 'Карточка курса (кешируется на 60 сек с очисткой при изменении)' })
  @ApiResponse({ status: 200, description: 'Детали курса' })
  @ApiResponse({ status: 404, description: 'Курс не найден или нет доступа' })
  getCourse(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return this.coursesService.getCourseDetail(user, id);
  }

  @Patch('courses/:id')
  @Roles('teacher', 'admin')
  @ApiOperation({ summary: 'Редактирование курса с оптимистичной проверкой version' })
  @ApiResponse({ status: 200, description: 'Курс обновлен, кеш очищен' })
  @ApiResponse({ status: 409, description: 'Конфликт версий (VERSION_CONFLICT)' })
  updateCourse(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateCourseDto,
  ) {
    return this.coursesService.updateCourse(user, id, dto);
  }

  // --- Зачисления ---

  @Get('courses/:id/enrollments')
  @Roles('teacher', 'admin')
  @ApiOperation({ summary: 'Список зачислений студентов на курс преподавателя' })
  listEnrollments(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return this.coursesService.listCourseEnrollments(user, id);
  }

  @Post('courses/:id/enrollments')
  @Roles('teacher', 'admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Зачисление студента на курс преподавателем' })
  @ApiResponse({ status: 201, description: 'Студент зачислен' })
  @ApiResponse({ status: 409, description: 'Студент уже активно зачислен (ALREADY_ENROLLED)' })
  enrollStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: EnrollStudentDto,
  ) {
    return this.coursesService.enrollStudent(user, id, dto);
  }

  @Delete('courses/:id/enrollments/:enrollmentId')
  @Roles('teacher', 'admin')
  @ApiOperation({ summary: 'Отмена зачисления студента с указанием причины' })
  dropEnrollment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
    @Param('enrollmentId', ParseObjectIdPipe) enrollmentId: string,
    @Body() dto: DropEnrollmentDto,
  ) {
    return this.coursesService.dropEnrollment(user, id, enrollmentId, dto);
  }

  // --- Задания ---

  @Get('courses/:id/assignments')
  @ApiOperation({ summary: 'Список учебных заданий курса' })
  listAssignments(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
    @Query() query: AssignmentQueryDto,
  ) {
    return this.coursesService.listCourseAssignments(user, id, query);
  }

  @Post('courses/:id/assignments')
  @Roles('teacher', 'admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Создание задания курса с вложенным объектом параметров' })
  @ApiResponse({ status: 201, description: 'Задание создано' })
  createAssignment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: CreateAssignmentDto,
  ) {
    return this.coursesService.createAssignment(user, id, dto);
  }

  @Get('assignments/:id')
  @ApiOperation({ summary: 'Карточка учебного задания' })
  @ApiResponse({ status: 200, description: 'Детали задания' })
  @ApiResponse({ status: 404, description: 'Задание не найдено или чужой курс' })
  getAssignment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return this.coursesService.getAssignmentDetail(user, id);
  }

  @Patch('assignments/:id')
  @Roles('teacher', 'admin')
  @ApiOperation({ summary: 'Закрытие/открытие приема работ по заданию (с проверкой version)' })
  updateAssignmentStatus(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateAssignmentStatusDto,
  ) {
    return this.coursesService.updateAssignmentStatus(user, id, dto);
  }
}
