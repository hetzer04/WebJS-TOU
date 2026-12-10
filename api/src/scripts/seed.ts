import path from 'node:path';
import dotenv from 'dotenv';
import * as bcrypt from 'bcryptjs';
import mongoose, { Types } from 'mongoose';
import { UserSchema } from '../auth/user.schema';
import {
  AssignmentSchema,
  CategorySchema,
  CourseSchema,
  EnrollmentSchema,
  GradeSchema,
  SubmissionSchema,
} from '../study/study.schemas';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const DAY_MS = 24 * 60 * 60 * 1000;

async function main() {
  const uri =
    process.env.MONGODB_URI ??
    'mongodb://127.0.0.1:27017/studytrack?replicaSet=rs0';
  const forceReset = process.argv.includes('--reset');

  await mongoose.connect(uri);
  const UserModel = mongoose.model('User', UserSchema);
  const CategoryModel = mongoose.model('Category', CategorySchema);
  const CourseModel = mongoose.model('Course', CourseSchema);
  const EnrollmentModel = mongoose.model('Enrollment', EnrollmentSchema);
  const AssignmentModel = mongoose.model('Assignment', AssignmentSchema);
  const SubmissionModel = mongoose.model('Submission', SubmissionSchema);
  const GradeModel = mongoose.model('Grade', GradeSchema);

  await Promise.all([
    UserModel.syncIndexes(),
    CategoryModel.syncIndexes(),
    CourseModel.syncIndexes(),
    EnrollmentModel.syncIndexes(),
    AssignmentModel.syncIndexes(),
    SubmissionModel.syncIndexes(),
    GradeModel.syncIndexes(),
  ]);

  if (forceReset) {
    console.log('[seed] --reset указан: очистка демо-коллекций...');
    await Promise.all([
      GradeModel.deleteMany({}),
      SubmissionModel.deleteMany({}),
      AssignmentModel.deleteMany({}),
      EnrollmentModel.deleteMany({}),
      CourseModel.deleteMany({}),
      CategoryModel.deleteMany({}),
      UserModel.deleteMany({}),
    ]);
  } else {
    const existingCount = await CourseModel.countDocuments({ code: 'JS-306' });
    if (existingCount > 0) {
      console.log(
        '[seed] Демонстрационные данные уже присутствуют (рабочая БД не очищается по умолчанию). Для пересоздания используйте --reset.',
      );
      await mongoose.disconnect();
      return;
    }
  }

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);

  // 1. Пользователи всех ролей + посторонний студент и второй преподаватель
  const [adminHash, teacherHash, studentHash] = await Promise.all([
    bcrypt.hash('AdminPass2026!', 10),
    bcrypt.hash('TeacherPass2026!', 10),
    bcrypt.hash('StudentPass2026!', 10),
  ]);

  const [_admin, teacher1, teacher2, student1, student2, student3, _outsider] =
    await UserModel.create([
      {
        displayName: 'Администратор Учебного Отдела',
        email: 'admin@studytrack.kz',
        passwordHash: adminHash,
        role: 'admin',
        active: true,
      },
      {
        displayName: 'Ерлан Касымов (Преподаватель)',
        email: 'teacher@studytrack.kz',
        passwordHash: teacherHash,
        role: 'teacher',
        active: true,
      },
      {
        displayName: 'Динара Омарова (Преподаватель БД)',
        email: 'dinara.teacher@studytrack.kz',
        passwordHash: teacherHash,
        role: 'teacher',
        active: true,
      },
      {
        displayName: 'Алия Сарсенова',
        email: 'aliya@studytrack.kz',
        passwordHash: studentHash,
        role: 'student',
        active: true,
      },
      {
        displayName: 'Тимур Бектуров',
        email: 'timur@studytrack.kz',
        passwordHash: studentHash,
        role: 'student',
        active: true,
      },
      {
        displayName: 'Мадина Нургалиева',
        email: 'madina@studytrack.kz',
        passwordHash: studentHash,
        role: 'student',
        active: true,
      },
      {
        displayName: 'Данияр Посторонний (не зачислен)',
        email: 'outsider@studytrack.kz',
        passwordHash: studentHash,
        role: 'student',
        active: true,
      },
    ]);

  // 2. Справочник категорий с parentId (двухуровневая иерархия)
  const rootCat = await CategoryModel.create({
    name: 'Программная инженерия',
    slug: 'software-engineering',
    parentId: null,
    archived: false,
    version: 1,
  });

  const [webCat, dbCat, archivedCat] = await CategoryModel.create([
    {
      name: 'Веб-разработка и Backend',
      slug: 'web-backend',
      parentId: rootCat._id,
      archived: false,
      version: 1,
    },
    {
      name: 'Базы данных и NoSQL',
      slug: 'databases-nosql',
      parentId: rootCat._id,
      archived: false,
      version: 1,
    },
    {
      name: 'Устаревшие технологии (архив)',
      slug: 'legacy-tech',
      parentId: rootCat._id,
      archived: true,
      version: 2,
    },
  ]);

  // 3. Курсы (times relative to launch)
  const [courseJs, courseArchitecture, courseOtherTeacher] =
    await CourseModel.create([
      {
        title: 'Веб-программирование на JS, NestJS и Next.js',
        description:
          'Основной курс: REST API, Mongoose, транзакции Replica Set, Socket.IO, GraphQL и потоковая выгрузка CSV.',
        code: 'JS-306',
        categoryId: webCat._id,
        teacherId: teacher1._id,
        status: 'active',
        startDate: todayStr,
        version: 1,
      },
      {
        title: 'Проектирование серверных приложений',
        description:
          'Второй курс преподавателя: кэширование, индексы MongoDB и микросервисные границы.',
        code: 'ARCH-402',
        categoryId: webCat._id,
        teacherId: teacher1._id,
        status: 'active',
        startDate: todayStr,
        version: 1,
      },
      {
        title: 'Администрирование документных СУБД',
        description: 'Курс другого преподавателя для проверки изоляции прав 404.',
        code: 'DB-210',
        categoryId: dbCat._id,
        teacherId: teacher2._id,
        status: 'active',
        startDate: todayStr,
        version: 1,
      },
    ]);

  // 4. Зачисления (включая отчисленного студента и курс другого преподавателя)
  await EnrollmentModel.create([
    {
      courseId: courseJs._id,
      studentId: student1._id,
      enrolledBy: teacher1._id,
      status: 'active',
      guardVersion: 5,
      submissionCount: 5,
      lastSubmittedAt: new Date(now.getTime() - 1 * DAY_MS),
    },
    {
      courseId: courseJs._id,
      studentId: student2._id,
      enrolledBy: teacher1._id,
      status: 'active',
      guardVersion: 4,
      submissionCount: 4,
      lastSubmittedAt: new Date(now.getTime() - 2 * DAY_MS),
    },
    {
      courseId: courseJs._id,
      studentId: student3._id,
      enrolledBy: teacher1._id,
      status: 'active',
      guardVersion: 3,
      submissionCount: 3,
      lastSubmittedAt: new Date(now.getTime() - 3 * DAY_MS),
    },
    {
      courseId: courseArchitecture._id,
      studentId: student1._id,
      enrolledBy: teacher1._id,
      status: 'active',
      guardVersion: 2,
      submissionCount: 2,
      lastSubmittedAt: new Date(now.getTime() - 2 * DAY_MS),
    },
    {
      courseId: courseArchitecture._id,
      studentId: student2._id,
      enrolledBy: teacher1._id,
      status: 'dropped',
      guardVersion: 1,
      submissionCount: 1,
      lastSubmittedAt: new Date(now.getTime() - 10 * DAY_MS),
    },
    {
      courseId: courseOtherTeacher._id,
      studentId: student3._id,
      enrolledBy: teacher2._id,
      status: 'active',
      guardVersion: 2,
      submissionCount: 2,
      lastSubmittedAt: new Date(now.getTime() - 1 * DAY_MS),
    },
  ]);

  // 5. Задания (актуальные сроки в будущем + прошедший срок с allowLate=true + закрытое задание)
  const [a1, a2, a3, a4, a5, a6] = await AssignmentModel.create([
    {
      courseId: courseJs._id,
      createdBy: teacher1._id,
      title: 'Задание 1: Модель коллекций Mongoose и индексы',
      description:
        'Разработайте схемы коллекций с валидацией, ссылками ObjectId, вложенным объектом параметров и минимум тремя индексами.',
      dueAt: new Date(now.getTime() + 14 * DAY_MS),
      maxScore: 100,
      status: 'published',
      params: {
        allowLate: true,
        maxAttempts: 5,
        minLength: 15,
        formatHint: 'Опишите коллекции, связи и условия уникальных индексов',
      },
      version: 1,
      guardVersion: 0,
    },
    {
      courseId: courseJs._id,
      createdBy: teacher1._id,
      title: 'Задание 2: Транзакционная сдача версии и REST API',
      description:
        'Реализуйте согласованную сдачу версии работы с guardVersion в транзакции Replica Set и единый формат ошибок.',
      dueAt: new Date(now.getTime() + 21 * DAY_MS),
      maxScore: 100,
      status: 'published',
      params: {
        allowLate: false,
        maxAttempts: 4,
        minLength: 20,
        formatHint: 'Приведите порядок операций в транзакции и обработку 409',
      },
      version: 1,
      guardVersion: 0,
    },
    {
      courseId: courseJs._id,
      createdBy: teacher1._id,
      title: 'Задание 3: Реальное время Socket.IO и CSV-поток',
      description:
        'Подключите уведомления submission.created / grade.changed и потоковую выгрузку CSV через pipeline.',
      dueAt: new Date(now.getTime() - 2 * DAY_MS), // Срок прошел, но allowLate=true для демонстрации просрочки!
      maxScore: 50,
      status: 'published',
      params: {
        allowLate: true,
        maxAttempts: 5,
        minLength: 15,
        formatHint: 'Разрешена сдача с явной пометкой просрочки (isLate=true)',
      },
      version: 1,
      guardVersion: 0,
    },
    {
      courseId: courseJs._id,
      createdBy: teacher1._id,
      title: 'Контрольный срез №0 (прием закрыт)',
      description: 'Входное тестирование по асинхронности JavaScript и Event Loop.',
      dueAt: new Date(now.getTime() - 7 * DAY_MS),
      maxScore: 30,
      status: 'closed',
      params: {
        allowLate: false,
        maxAttempts: 2,
        minLength: 10,
        formatHint: 'Краткий ответ по микрозадачам и потокам',
      },
      version: 2,
      guardVersion: 0,
    },
    {
      courseId: courseArchitecture._id,
      createdBy: teacher1._id,
      title: 'Практика: Ограниченный кеш и explain-планы',
      description:
        'Сравните COLLSCAN и IXSCAN на 1000+ записях и опишите стратегию инвалидации кеша.',
      dueAt: new Date(now.getTime() + 10 * DAY_MS),
      maxScore: 100,
      status: 'published',
      params: {
        allowLate: true,
        maxAttempts: 3,
        minLength: 15,
        formatHint: 'Запишите totalDocsExamined и nReturned',
      },
      version: 1,
      guardVersion: 0,
    },
    {
      courseId: courseOtherTeacher._id,
      createdBy: teacher2._id,
      title: 'Лабораторная БД: Репликация и журналирование',
      description: 'Задание в курсе второго преподавателя.',
      dueAt: new Date(now.getTime() + 12 * DAY_MS),
      maxScore: 100,
      status: 'published',
      params: {
        allowLate: false,
        maxAttempts: 3,
        minLength: 15,
        formatHint: 'Отчет по rs.status()',
      },
      version: 1,
      guardVersion: 0,
    },
  ]);

  // 6. Более 30 связанных операций (версии работ и история оценок разных состояний)
  interface SeedSubSpec {
    assignmentId: Types.ObjectId;
    courseId: Types.ObjectId;
    authorId: Types.ObjectId;
    teacherId: Types.ObjectId;
    maxScore: number;
    versionNumber: number;
    content: string;
    daysAgo: number;
    isLate: boolean;
    grades: Array<{ score: number; feedback: string; hoursAfter: number }>;
  }

  const specs: SeedSubSpec[] = [
    // Алия по Заданию 1: v1 оценена (75), v2 оценена дважды (84 -> 92), v3 отправлена и ждет проверки -> текущий результат = 92 (v2)!
    {
      assignmentId: a1._id,
      courseId: courseJs._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Версия 1: Базовые схемы пользователей и курсов на Mongoose.',
      daysAgo: 6,
      isLate: false,
      grades: [{ score: 75, feedback: 'Добавьте частичный индекс зачислений', hoursAfter: 3 }],
    },
    {
      assignmentId: a1._id,
      courseId: courseJs._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 2,
      content: 'Версия 2: Добавлены partialFilterExpression и составной индекс по списку.',
      daysAgo: 4,
      isLate: false,
      grades: [
        { score: 84, feedback: 'Хорошо, уточните ограничения длины строк', hoursAfter: 2 },
        { score: 92, feedback: 'После апелляции проверены DTO-ограничения | Причина пересмотра: Учтен полный набор валидаторов', hoursAfter: 5 },
      ],
    },
    {
      assignmentId: a1._id,
      courseId: courseJs._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 3,
      content: 'Версия 3: Дополнено описание UTC и вывода дат в Asia/Almaty (ожидает проверки).',
      daysAgo: 1,
      isLate: false,
      grades: [],
    },
    // Тимур по Заданию 1: v1 (68), v2 (88) -> текущий результат = 88
    {
      assignmentId: a1._id,
      courseId: courseJs._id,
      authorId: student2._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Тимур v1: Описание сущностей StudyTrack с ObjectId.',
      daysAgo: 5,
      isLate: false,
      grades: [{ score: 68, feedback: 'Нужен вложенный объект параметров задания', hoursAfter: 4 }],
    },
    {
      assignmentId: a1._id,
      courseId: courseJs._id,
      authorId: student2._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 2,
      content: 'Тимур v2: Выделен AssignmentParamsSchema (_id: false) и индексы.',
      daysAgo: 3,
      isLate: false,
      grades: [{ score: 88, feedback: 'Принято, структура согласована', hoursAfter: 2 }],
    },
    // Мадина по Заданию 1: v1 (95) -> текущий результат = 95
    {
      assignmentId: a1._id,
      courseId: courseJs._id,
      authorId: student3._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Мадина v1: Полная схема 7 коллекций, индексы и примеры документов.',
      daysAgo: 4,
      isLate: false,
      grades: [{ score: 95, feedback: 'Отличная работа с первого раза!', hoursAfter: 2 }],
    },
    // Задание 2: Алия v1 (90), Тимур v1 (не оценена), Мадина v1 (82)
    {
      assignmentId: a2._id,
      courseId: courseJs._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Алия Задание 2 v1: Транзакция с инкрементом guardVersion в сессии Replica Set.',
      daysAgo: 2,
      isLate: false,
      grades: [{ score: 90, feedback: 'Конкурентный тест проходит корректно', hoursAfter: 3 }],
    },
    {
      assignmentId: a2._id,
      courseId: courseJs._id,
      authorId: student2._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Тимур Задание 2 v1: Контроллер, сервис и единый фильтр ошибок ApiException.',
      daysAgo: 1,
      isLate: false,
      grades: [],
    },
    {
      assignmentId: a2._id,
      courseId: courseJs._id,
      authorId: student3._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Мадина Задание 2 v1: Реализованы коды 400, 401, 403, 404, 409 и 503.',
      daysAgo: 2,
      isLate: false,
      grades: [{ score: 82, feedback: 'Хорошо, добавьте пример в OpenAPI', hoursAfter: 4 }],
    },
    // Задание 3 (просроченное allowLate=true): Алия сдала вовремя (48/50), Тимур сдал с просрочкой isLate=true (40/50), Мадина сдала с просрочкой v1 и v2
    {
      assignmentId: a3._id,
      courseId: courseJs._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 50,
      versionNumber: 1,
      content: 'Алия Задание 3 v1: Socket.IO комнаты и CSV поток через pipeline.',
      daysAgo: 4,
      isLate: false,
      grades: [{ score: 48, feedback: 'Сдано до дедлайна, backpressure корректен', hoursAfter: 2 }],
    },
    {
      assignmentId: a3._id,
      courseId: courseJs._id,
      authorId: student2._id,
      teacherId: teacher1._id,
      maxScore: 50,
      versionNumber: 1,
      content: 'Тимур Задание 3 v1 (после срока): Добавлена защита CSV от формул =SUM().',
      daysAgo: 1,
      isLate: true,
      grades: [{ score: 40, feedback: 'Зачтено со штрафом за просрочку', hoursAfter: 2 }],
    },
    {
      assignmentId: a3._id,
      courseId: courseJs._id,
      authorId: student3._id,
      teacherId: teacher1._id,
      maxScore: 50,
      versionNumber: 1,
      content: 'Мадина Задание 3 v1 (просрочена): Базовый экспорт CSV.',
      daysAgo: 1,
      isLate: true,
      grades: [{ score: 35, feedback: 'Добавьте закрытие курсора при disconnect', hoursAfter: 1 }],
    },
    {
      assignmentId: a3._id,
      courseId: courseJs._id,
      authorId: student3._id,
      teacherId: teacher1._id,
      maxScore: 50,
      versionNumber: 2,
      content: 'Мадина Задание 3 v2 (просрочена): Добавлена обработка req.on("close").',
      daysAgo: 0,
      isLate: true,
      grades: [],
    },
    // Закрытое задание 4: прежние оцененные работы сохранены
    {
      assignmentId: a4._id,
      courseId: courseJs._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 30,
      versionNumber: 1,
      content: 'Ответ по очереди микрозадач Promise и фазам libuv.',
      daysAgo: 9,
      isLate: false,
      grades: [{ score: 29, feedback: 'Полный ответ', hoursAfter: 2 }],
    },
    {
      assignmentId: a4._id,
      courseId: courseJs._id,
      authorId: student2._id,
      teacherId: teacher1._id,
      maxScore: 30,
      versionNumber: 1,
      content: 'Разбор async/await и неблокирующего ввода-вывода.',
      daysAgo: 8,
      isLate: false,
      grades: [{ score: 25, feedback: 'Верно', hoursAfter: 2 }],
    },
    // Второй курс ARCH-402 и курс другого преподавателя DB-210
    {
      assignmentId: a5._id,
      courseId: courseArchitecture._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Алия ARCH v1: Замеры explain до и после составного индекса.',
      daysAgo: 3,
      isLate: false,
      grades: [{ score: 94, feedback: 'Отличный анализ плана запроса', hoursAfter: 3 }],
    },
    {
      assignmentId: a5._id,
      courseId: courseArchitecture._id,
      authorId: student1._id,
      teacherId: teacher1._id,
      maxScore: 100,
      versionNumber: 2,
      content: 'Алия ARCH v2: Добавлена таблица холодного и теплого кеша.',
      daysAgo: 1,
      isLate: false,
      grades: [{ score: 98, feedback: 'Полное соответствие контрольному расчету', hoursAfter: 1 }],
    },
    {
      assignmentId: a6._id,
      courseId: courseOtherTeacher._id,
      authorId: student3._id,
      teacherId: teacher2._id,
      maxScore: 100,
      versionNumber: 1,
      content: 'Мадина DB-210 v1: Настройка одноузлового Replica Set rs0.',
      daysAgo: 2,
      isLate: false,
      grades: [{ score: 91, feedback: 'Зачтено преподавателем Омаровой', hoursAfter: 2 }],
    },
  ];

  let createdSubCount = 0;
  let createdGradeCount = 0;

  for (const s of specs) {
    const submittedAt = new Date(now.getTime() - s.daysAgo * DAY_MS - 3600_000);
    const lastGrade = s.grades.length > 0 ? s.grades[s.grades.length - 1] : null;
    const lastGradedAt = lastGrade
      ? new Date(submittedAt.getTime() + lastGrade.hoursAfter * 3600_000)
      : null;

    const sub = await SubmissionModel.create({
      assignmentId: s.assignmentId,
      courseId: s.courseId,
      authorId: s.authorId,
      versionNumber: s.versionNumber,
      content: s.content,
      submittedAt,
      isLate: s.isLate,
      status: lastGrade ? 'graded' : 'submitted',
      currentScore: lastGrade ? lastGrade.score : null,
      feedback: lastGrade ? lastGrade.feedback : '',
      gradedAt: lastGradedAt,
      gradedBy: lastGrade ? s.teacherId : null,
      version: 1 + s.grades.length,
    });
    createdSubCount += 1;

    for (const g of s.grades) {
      await GradeModel.create({
        submissionId: sub._id,
        assignmentId: s.assignmentId,
        courseId: s.courseId,
        studentId: s.authorId,
        teacherId: s.teacherId,
        versionNumber: s.versionNumber,
        score: g.score,
        maxScore: s.maxScore,
        feedback: g.feedback,
        gradedAt: new Date(submittedAt.getTime() + g.hoursAfter * 3600_000),
      });
      createdGradeCount += 1;
    }
  }

  console.log(
    `[seed] Готово! Пользователей: 7, Категорий: 4 (вкл. архив: ${archivedCat.slug}), Курсов: 3, Зачислений: 6, Заданий: 6, Версий работ: ${createdSubCount}, Оценок: ${createdGradeCount} (всего > 40 связанных документов и операций).`,
  );
  console.log('Демовходы:');
  console.log('  Преподаватель: teacher@studytrack.kz / TeacherPass2026!');
  console.log('  Студент 1:     aliya@studytrack.kz   / StudentPass2026!');
  console.log('  Студент 2:     timur@studytrack.kz   / StudentPass2026!');
  console.log('  Посторонний:   outsider@studytrack.kz / StudentPass2026!');
  console.log('  Администратор: admin@studytrack.kz   / AdminPass2026!');

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('[seed] Ошибка:', err);
  process.exit(1);
});
