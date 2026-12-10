import { HttpStatus, UseGuards } from '@nestjs/common';
import {
  Args,
  Context,
  Field,
  GraphQLISODateTime,
  ID,
  Int,
  ObjectType,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import {
  ASTNode,
  GraphQLError,
  Kind,
  ValidationContext,
} from 'graphql';
import { JwtAuthGuard, RolesGuard } from '../auth/jwt-auth.guard';
import { ApiException } from '../common/api-error';
import {
  AuthUser,
  CurrentUser,
  ParseObjectIdPipe,
} from '../common/decorators';
import { CoursesService } from '../study/courses.service';
import { SubmissionsService } from '../study/submissions.service';

/**
 * Ограничение глубины GraphQL AST-запроса (раздел 10.2 ТЗ)
 */
export function createMaxDepthValidationRule(maxDepth = 5) {
  return (validationCtx: ValidationContext) => {
    const checkDepth = (node: ASTNode, currentDepth: number): void => {
      if (currentDepth > maxDepth) {
        validationCtx.reportError(
          new GraphQLError(
            `Превышена допустимая глубина GraphQL-запроса (максимум ${maxDepth})`,
            {
              nodes: [node],
              extensions: { code: 'GRAPHQL_MAX_DEPTH_EXCEEDED', httpStatus: 400 },
            },
          ),
        );
        return;
      }
      if ('selectionSet' in node && node.selectionSet) {
        for (const selection of node.selectionSet.selections) {
          if (selection.kind === Kind.FIELD) {
            checkDepth(selection, currentDepth + 1);
          } else if (selection.kind === Kind.INLINE_FRAGMENT) {
            checkDepth(selection, currentDepth);
          }
        }
      }
    };

    return {
      OperationDefinition(node: ASTNode) {
        checkDepth(node, 0);
      },
    };
  };
}

@ObjectType()
export class GqlCourseItem {
  @Field(() => ID)
  id: string;

  @Field()
  title: string;

  @Field()
  description: string;

  @Field()
  code: string;

  @Field()
  categoryId: string;

  @Field()
  categoryName: string;

  @Field()
  teacherId: string;

  @Field()
  teacherName: string;

  @Field()
  status: string;

  @Field()
  startDate: string;

  @Field(() => Int)
  version: number;
}

@ObjectType()
export class GqlCoursePage {
  @Field(() => [GqlCourseItem])
  items: GqlCourseItem[];

  @Field(() => Int)
  page: number;

  @Field(() => Int)
  limit: number;

  @Field(() => Int)
  total: number;
}

@ObjectType()
export class GqlAssignmentParams {
  @Field()
  allowLate: boolean;

  @Field(() => Int)
  maxAttempts: number;

  @Field(() => Int)
  minLength: number;

  @Field()
  formatHint: string;
}

@ObjectType()
export class GqlSubmissionItem {
  @Field(() => ID)
  id: string;

  @Field(() => Int)
  versionNumber: number;

  @Field()
  authorId: string;

  @Field()
  authorName: string;

  @Field()
  content: string;

  @Field()
  isLate: boolean;

  @Field()
  status: string;

  @Field(() => Int, { nullable: true })
  currentScore: number | null;

  @Field()
  feedback: string;

  @Field(() => GraphQLISODateTime)
  submittedAt: Date;
}

@ObjectType()
export class GqlEnrollmentItem {
  @Field(() => ID)
  id: string;

  @Field()
  studentName: string;

  @Field()
  studentEmail: string;

  @Field()
  status: string;
}

@ObjectType()
export class GqlAssignmentDetail {
  @Field(() => ID)
  id: string;

  @Field()
  courseId: string;

  @Field()
  courseTitle: string;

  @Field()
  courseCode: string;

  @Field()
  teacherName: string;

  @Field()
  title: string;

  @Field()
  description: string;

  @Field(() => GraphQLISODateTime)
  dueAt: Date;

  @Field(() => Int)
  maxScore: number;

  @Field()
  status: string;

  @Field(() => GqlAssignmentParams)
  params: GqlAssignmentParams;

  @Field(() => [GqlSubmissionItem])
  submissions: GqlSubmissionItem[];

  @Field(() => Int, { nullable: true })
  effectiveScore: number | null;
}

@Resolver(() => GqlAssignmentDetail)
@UseGuards(JwtAuthGuard, RolesGuard)
export class StudyResolver {
  constructor(
    private readonly coursesService: CoursesService,
    private readonly submissionsService: SubmissionsService,
  ) {}

  @Query(() => GqlCoursePage, {
    name: 'myCourses',
    description:
      'Список курсов текущего пользователя с пагинацией (переиспользует CoursesService)',
  })
  async myCourses(
    @CurrentUser() user: AuthUser,
    @Args('page', { type: () => Int, defaultValue: 1 }) page: number,
    @Args('limit', { type: () => Int, defaultValue: 20 }) limit: number,
  ): Promise<GqlCoursePage> {
    if (page < 1 || limit < 1 || limit > 50) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Параметры пагинации GraphQL: page >= 1, 1 <= limit <= 50',
      );
    }
    return this.coursesService.listMyCourses(user, { page, limit });
  }

  @Query(() => GqlAssignmentDetail, {
    name: 'assignment',
    description:
      'Задание с версиями работ (студенту — собственные версии, преподавателю — разрешенные работы курса)',
  })
  async assignment(
    @CurrentUser() user: AuthUser,
    @Args('id', { type: () => ID }, ParseObjectIdPipe) id: string,
    @Args('submissionsLimit', { type: () => Int, defaultValue: 20 })
    submissionsLimit: number,
  ): Promise<GqlAssignmentDetail> {
    if (submissionsLimit < 1 || submissionsLimit > 50) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'submissionsLimit должен быть в пределах 1..50',
      );
    }

    const [detail, submissionsPage] = await Promise.all([
      this.coursesService.getAssignmentDetail(user, id),
      this.submissionsService.listAssignmentSubmissions(user, id, {
        page: 1,
        limit: submissionsLimit,
      }),
    ]);

    return {
      id: detail.id,
      courseId: detail.courseId,
      courseTitle: detail.courseTitle,
      courseCode: detail.courseCode,
      teacherName: detail.teacherName,
      title: detail.title,
      description: detail.description,
      dueAt: new Date(detail.dueAt),
      maxScore: detail.maxScore,
      status: detail.status,
      params: detail.params,
      submissions: submissionsPage.items.map((s) => ({
        id: s.id,
        versionNumber: s.versionNumber,
        authorId: s.authorId,
        authorName: s.authorName,
        content: s.content,
        isLate: s.isLate,
        status: s.status,
        currentScore: s.currentScore,
        feedback: s.feedback,
        submittedAt: new Date(s.submittedAt),
      })),
      effectiveScore: submissionsPage.summary?.effectiveScore ?? null,
    };
  }

  /**
   * Поле зачислений курса доступно только преподавателю курса или admin (раздел 10.2: показать отказ для роли)
   */
  @ResolveField(() => [GqlEnrollmentItem], {
    name: 'courseEnrollments',
    description: 'Список зачисленных студентов (только для преподавателя курса)',
  })
  async resolveCourseEnrollments(
    @Parent() assignment: GqlAssignmentDetail,
    @Context() ctx: { req: { user?: AuthUser } },
  ): Promise<GqlEnrollmentItem[]> {
    const user = ctx.req.user;
    if (!user) {
      throw new ApiException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Требуется вход',
      );
    }
    if (user.role === 'student') {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Список зачислений курса недоступен для роли student',
      );
    }
    const list = await this.coursesService.listCourseEnrollments(
      user,
      assignment.courseId,
    );
    return list.items.map((e) => ({
      id: e.id,
      studentName: e.studentName,
      studentEmail: e.studentEmail,
      status: e.status,
    }));
  }
}
