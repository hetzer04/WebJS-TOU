import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import {
  CreateSubmissionDto,
  GradeSubmissionDto,
  PaginationQueryDto,
  SubmissionQueryDto,
} from './study.dto';
import { SubmissionsService } from './submissions.service';

@ApiTags('Submissions & Grades')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/v1')
export class SubmissionsController {
  constructor(private readonly submissionsService: SubmissionsService) {}

  @Post('assignments/:id/submissions')
  @Roles('student')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Главная команда: отправка новой версии текста работы студентом (транзакция с guardVersion)',
  })
  @ApiResponse({
    status: 201,
    description: 'Новая версия работы успешно сохранена',
    schema: {
      example: {
        id: '675000000000000000000101',
        assignmentId: '675000000000000000000051',
        courseId: '675000000000000000000011',
        authorId: '675000000000000000000003',
        authorName: 'Алия Сарсенова',
        authorEmail: 'aliya@studytrack.kz',
        versionNumber: 2,
        content: 'Исправленная схема индексов и проверена транзакция Replica Set.',
        submittedAt: '2026-12-03T04:00:00.000Z',
        isLate: false,
        status: 'submitted',
        currentScore: null,
        maxScore: 100,
        feedback: '',
        gradedAt: null,
        version: 1,
      },
    },
  })
  @ApiResponse({
    status: 409,
    description:
      'Отказ по предметному правилу: лимит попыток исчерпан, прием закрыт или запрещена просрочка',
    schema: {
      example: {
        error: {
          code: 'MAX_ATTEMPTS_EXCEEDED',
          message: 'Исчерпан лимит попыток по заданию (максимум 3)',
        },
      },
    },
  })
  createSubmission(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) assignmentId: string,
    @Body() dto: CreateSubmissionDto,
  ) {
    return this.submissionsService.createSubmission(user, assignmentId, dto);
  }

  @Get('assignments/:id/submissions')
  @ApiOperation({
    summary:
      'Версии работ по заданию (студенту — свои и текущий итог, преподавателю — все работы курса)',
  })
  listSubmissions(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) assignmentId: string,
    @Query() query: SubmissionQueryDto,
  ) {
    return this.submissionsService.listAssignmentSubmissions(
      user,
      assignmentId,
      query,
    );
  }

  @Post('submissions/:id/grade')
  @Roles('teacher', 'admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Оценка конкретной версии работы преподавателем (совместное обновление версии и истории оценок)',
  })
  @ApiResponse({
    status: 200,
    description: 'Оценка выставлена и записана в историю grades',
  })
  @ApiResponse({
    status: 400,
    description: 'Балл вне диапазона 0..maxScore или не указана причина пересмотра',
  })
  gradeSubmission(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) submissionId: string,
    @Body() dto: GradeSubmissionDto,
  ) {
    return this.submissionsService.gradeSubmission(user, submissionId, dto);
  }

  @Get('submissions/:id/grades')
  @ApiOperation({ summary: 'История выставленных оценок для конкретной версии работы' })
  listSubmissionGrades(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) submissionId: string,
  ) {
    return this.submissionsService.listSubmissionGradeHistory(
      user,
      submissionId,
    );
  }

  @Get('results/my')
  @Roles('student')
  @ApiOperation({
    summary:
      'Личные результаты студента (расчет по последней оцененной версии каждого задания)',
  })
  getMyResults(
    @CurrentUser() user: AuthUser,
    @Query() query: PaginationQueryDto,
  ) {
    return this.submissionsService.getStudentPersonalResults(user, query);
  }
}
