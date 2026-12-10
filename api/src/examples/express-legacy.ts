import { NextFunction, Request, Response, Router } from 'express';

/**
 * Учебный пример (Раздел 3.4 ТЗ):
 * Первоначальный короткий Express-маршрут с middleware проверки роли преподавателя
 * и его прямое соответствие архитектуре NestJS:
 * - requireTeacherMiddleware -> @UseGuards(JwtAuthGuard, RolesGuard) + @Roles('teacher') в CoursesController
 * - проверка тела запроса    -> CreateCourseDto + ValidationPipe (whitelist/forbidNonWhitelisted)
 * - бизнес-логика записи     -> CoursesService.createCourse() с Dependency Injection
 */
interface AuthedRequest extends Request {
  user?: { id: string; role: 'student' | 'teacher' | 'admin' };
}

function requireTeacherMiddleware(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!req.user) {
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Требуется вход в систему' },
    });
    return;
  }
  if (req.user.role !== 'teacher' && req.user.role !== 'admin') {
    res.status(403).json({
      error: {
        code: 'FORBIDDEN_ROLE',
        message: 'Создавать курсы может только преподаватель',
      },
    });
    return;
  }
  next();
}

export function createLegacyCoursesRouter(courseStore: {
  create: (data: { title: string; code: string; teacherId: string }) => Promise<unknown>;
}) {
  const router = Router();

  router.post(
    '/api/v1/courses',
    requireTeacherMiddleware,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const { title, code } = req.body ?? {};
        if (typeof title !== 'string' || title.trim().length < 3) {
          res.status(400).json({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Некорректное название курса',
              fields: { title: 'Минимум 3 символа' },
            },
          });
          return;
        }
        const created = await courseStore.create({
          title: title.trim(),
          code: String(code ?? '').trim().toUpperCase(),
          teacherId: req.user!.id,
        });
        res.status(201).json(created);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
