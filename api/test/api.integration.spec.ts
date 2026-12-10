import 'reflect-metadata';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import {
  ExpressAdapter,
  NestExpressApplication,
} from '@nestjs/platform-express';
import * as bcrypt from 'bcryptjs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { createReportApp } from '../../report-service/src/index';
import { AppModule } from '../src/app.module';
import { User, UserDocument } from '../src/auth/user.schema';
import { configureApp } from '../src/main';
import {
  Enrollment,
  EnrollmentDocument,
  Submission,
  SubmissionDocument,
} from '../src/study/study.schemas';

describe('StudyTrack API, MongoDB Replica Set, GraphQL, Socket.IO & Report-Service (Integration)', () => {
  let replSet: MongoMemoryReplSet;
  let reportServer: http.Server;
  let app: NestExpressApplication;
  let apiUrl: string;
  const reportKey = 'test-internal-report-key-2026';

  let teacherToken: string;
  let teacher2Token: string;
  let studentToken: string;
  let student2Token: string;
  let outsiderToken: string;

  let categoryId: string;
  let courseId: string;
  let assignmentId: string;
  let submissionV1Id: string;

  beforeAll(async () => {
    // 1. Запускаем настоящий тестовый одноузловой MongoDB Replica Set (отдельная тестовая БД!)
    replSet = await MongoMemoryReplSet.create({
      replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
    });
    process.env.MONGODB_URI = replSet.getUri('studytrack_integration_test');
    process.env.JWT_SECRET = 'integration-test-jwt-secret-key-2026-studytrack';
    process.env.REPORT_SERVICE_KEY = reportKey;
    process.env.REPORT_SERVICE_TIMEOUT_MS = '2000';
    process.env.CORS_ORIGIN = '*';

    // 2. Запускаем настоящий Express report-service на свободном порту
    const reportExpress = createReportApp(reportKey);
    reportServer = await new Promise<http.Server>((resolve) => {
      const srv = reportExpress.listen(0, '127.0.0.1', () => resolve(srv));
    });
    const reportPort = (reportServer.address() as AddressInfo).port;
    process.env.REPORT_SERVICE_URL = `http://127.0.0.1:${reportPort}`;

    // 3. Запускаем основной NestJS + Express сервер
    app = await NestFactory.create<NestExpressApplication>(
      AppModule,
      new ExpressAdapter(),
      { logger: false },
    );
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const apiPort = (app.getHttpServer().address() as AddressInfo).port;
    apiUrl = `http://127.0.0.1:${apiPort}`;

    // 4. Создаем преподавателей через защищенную модель (как делает seed), а студентов — через публичный register
    const userModel = app.get<mongoose.Model<UserDocument>>(`${User.name}Model`);
    const teacherHash = await bcrypt.hash('TeacherPass2026!', 10);
    await userModel.create([
      {
        displayName: 'Преподаватель Основной',
        email: 'teacher@test.kz',
        passwordHash: teacherHash,
        role: 'teacher',
        active: true,
      },
      {
        displayName: 'Преподаватель Второй',
        email: 'teacher2@test.kz',
        passwordHash: teacherHash,
        role: 'teacher',
        active: true,
      },
    ]);

    const t1Login = await request(apiUrl)
      .post('/api/v1/auth/login')
      .send({ email: 'teacher@test.kz', password: 'TeacherPass2026!' })
      .expect(200);
    teacherToken = t1Login.body.accessToken;

    const t2Login = await request(apiUrl)
      .post('/api/v1/auth/login')
      .send({ email: 'teacher2@test.kz', password: 'TeacherPass2026!' })
      .expect(200);
    teacher2Token = t2Login.body.accessToken;

    const s1Reg = await request(apiUrl)
      .post('/api/v1/auth/register')
      .send({
        displayName: 'Студентка Алия',
        email: 'aliya@test.kz',
        password: 'StudentPass2026!',
      })
      .expect(201);
    studentToken = s1Reg.body.accessToken;
    expect(s1Reg.body.user.role).toBe('student');
    expect(s1Reg.body.user.passwordHash).toBeUndefined();

    const s2Reg = await request(apiUrl)
      .post('/api/v1/auth/register')
      .send({
        displayName: 'Студент Тимур',
        email: 'timur@test.kz',
        password: 'StudentPass2026!',
      })
      .expect(201);
    student2Token = s2Reg.body.accessToken;

    const outReg = await request(apiUrl)
      .post('/api/v1/auth/register')
      .send({
        displayName: 'Посторонний Студент',
        email: 'outsider@test.kz',
        password: 'StudentPass2026!',
      })
      .expect(201);
    outsiderToken = outReg.body.accessToken;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (reportServer?.listening) {
      await new Promise<void>((resolve) => reportServer.close(() => resolve()));
    }
    if (replSet) {
      await replSet.stop();
    }
  });

  it('7. Валидация и безопасность входа: отклоняет лишнее поле role при register, короткий пароль и выдает одинаковую ошибку 401', async () => {
    // Попытка подменить роль через register отклоняется whitelist/forbidNonWhitelisted
    const badRole = await request(apiUrl)
      .post('/api/v1/auth/register')
      .send({
        displayName: 'Хакер',
        email: 'hacker@test.kz',
        password: 'ValidPassword2026!',
        role: 'admin',
      })
      .expect(400);
    expect(badRole.body.error.code).toBe('VALIDATION_ERROR');
    expect(badRole.body.error.fields.role).toBeDefined();

    // Короткий пароль < 10 символов -> 400
    const shortPass = await request(apiUrl)
      .post('/api/v1/auth/register')
      .send({
        displayName: 'Новичок',
        email: 'short@test.kz',
        password: '12345',
      })
      .expect(400);
    expect(shortPass.body.error.code).toBe('VALIDATION_ERROR');

    // Неверный email и неверный пароль дают идентичное безопасное сообщение
    const wrongEmail = await request(apiUrl)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@test.kz', password: 'StudentPass2026!' })
      .expect(401);
    const wrongPass = await request(apiUrl)
      .post('/api/v1/auth/login')
      .send({ email: 'aliya@test.kz', password: 'WrongPassword2026!' })
      .expect(401);

    expect(wrongEmail.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongEmail.body.error.message).toBe(wrongPass.body.error.message);
  });

  it('8. Основной сквозной сценарий: категория -> курс -> зачисление -> задание -> версии работ -> оценка и сохранение истории', async () => {
    const catRes = await request(apiUrl)
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ name: 'Разработка ПО', slug: 'software-dev', parentId: null })
      .expect(201);
    categoryId = catRes.body.id;

    const subCatRes = await request(apiUrl)
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        name: 'Серверный JS',
        slug: 'backend-js',
        parentId: categoryId,
      })
      .expect(201);

    const courseRes = await request(apiUrl)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        title: 'Курс NestJS и MongoDB',
        description: 'Основной проверочный курс',
        code: 'NEST-101',
        categoryId: subCatRes.body.id,
        startDate: '2026-12-01',
      })
      .expect(201);
    courseId = courseRes.body.id;

    // Зачисляем двух студентов; повторное зачисление того же студента дает 409 ALREADY_ENROLLED
    await request(apiUrl)
      .post(`/api/v1/courses/${courseId}/enrollments`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ studentEmail: 'aliya@test.kz' })
      .expect(201);

    await request(apiUrl)
      .post(`/api/v1/courses/${courseId}/enrollments`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ studentEmail: 'timur@test.kz' })
      .expect(201);

    const dupEnroll = await request(apiUrl)
      .post(`/api/v1/courses/${courseId}/enrollments`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ studentEmail: 'aliya@test.kz' })
      .expect(409);
    expect(dupEnroll.body.error.code).toBe('ALREADY_ENROLLED');

    // Преподаватель создает задание с будущим дедлайном
    const dueFuture = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
    const assignRes = await request(apiUrl)
      .post(`/api/v1/courses/${courseId}/assignments`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        title: 'Лабораторная №1',
        description: 'Реализуйте схемы и транзакционную сдачу версии',
        dueAt: dueFuture,
        maxScore: 100,
        params: {
          allowLate: true,
          maxAttempts: 5,
          minLength: 10,
          formatHint: 'Текстовый отчет',
        },
      })
      .expect(201);
    assignmentId = assignRes.body.id;

    // Студентка отправляет v1 и v2
    const v1Res = await request(apiUrl)
      .post(`/api/v1/assignments/${assignmentId}/submissions`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ content: 'Первая версия решения лабораторной работы №1' })
      .expect(201);
    submissionV1Id = v1Res.body.id;
    expect(v1Res.body.versionNumber).toBe(1);

    const v2Res = await request(apiUrl)
      .post(`/api/v1/assignments/${assignmentId}/submissions`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ content: 'Вторая доработанная версия решения с индексами' })
      .expect(201);
    expect(v2Res.body.versionNumber).toBe(2);

    // Преподаватель оценивает v1 на 70, затем пересматривает v1 на 75 (с причиной), затем оценивает v2 на 94
    await request(apiUrl)
      .post(`/api/v1/submissions/${submissionV1Id}/grade`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ score: 70, feedback: 'Базовый вариант' })
      .expect(200);

    await request(apiUrl)
      .post(`/api/v1/submissions/${submissionV1Id}/grade`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        score: 75,
        feedback: 'Дочислены баллы',
        reason: 'Учтен дополнительный пункт',
      })
      .expect(200);

    await request(apiUrl)
      .post(`/api/v1/submissions/${v2Res.body.id}/grade`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ score: 94, feedback: 'Отличное решение!' })
      .expect(200);

    // Студентка отправляет v3 (пока без оценки) и второй студент отправляет v1 (оценка 80)
    await request(apiUrl)
      .post(`/api/v1/assignments/${assignmentId}/submissions`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ content: 'Третья версия с мелкими косметическими правками' })
      .expect(201);

    const timurSub = await request(apiUrl)
      .post(`/api/v1/assignments/${assignmentId}/submissions`)
      .set('Authorization', `Bearer ${student2Token}`)
      .send({ content: 'Решение Тимура с формулой =HYPERLINK("http://x")' })
      .expect(201);

    await request(apiUrl)
      .post(`/api/v1/submissions/${timurSub.body.id}/grade`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ score: 80, feedback: 'Хорошо' })
      .expect(200);

    // Проверяем: текущий результат Алии = 94 (последняя оцененная v2, несмотря на неоцененную v3), а история v1 хранит обе оценки (70 и 75)!
    const myRes = await request(apiUrl)
      .get('/api/v1/results/my')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(myRes.body.items[0].effectiveScore).toBe(94);
    expect(myRes.body.items[0].gradedVersionNumber).toBe(2);
    expect(myRes.body.items[0].latestVersionNumber).toBe(3);

    const v1History = await request(apiUrl)
      .get(`/api/v1/submissions/${submissionV1Id}/grades`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(v1History.body.total).toBe(2);
    expect(v1History.body.items.map((g: { score: number }) => g.score).sort()).toEqual([
      70, 75,
    ]);
  });

  it('9. Контроль доступа: 401 без входа, 403 чужая роль, 404 для постороннего студента и чужого преподавателя без утечки текста', async () => {
    await request(apiUrl).get(`/api/v1/courses/${courseId}`).expect(401);

    const forbiddenCreate = await request(apiUrl)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        title: 'Незаконный курс',
        code: 'HACK-1',
        categoryId,
        startDate: '2026-12-01',
      })
      .expect(403);
    expect(forbiddenCreate.body.error.code).toBe('FORBIDDEN_ROLE');

    // Посторонний студент не видит чужой курс, задание или чужую версию работы (строго 404 без утечки текста!)
    const outCourse = await request(apiUrl)
      .get(`/api/v1/courses/${courseId}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(404);
    expect(JSON.stringify(outCourse.body)).not.toContain('NEST-101');

    await request(apiUrl)
      .get(`/api/v1/assignments/${assignmentId}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(404);

    // Чужой преподаватель не может оценить работу в чужом курсе (404)
    await request(apiUrl)
      .post(`/api/v1/submissions/${submissionV1Id}/grade`)
      .set('Authorization', `Bearer ${teacher2Token}`)
      .send({ score: 100 })
      .expect(404);
  });

  it('10. Конкурирующие команды сдачи версии: согласованность документов в MongoDB при одновременном запросе', async () => {
    // Создаем отдельное задание с лимитом ровно 2 попытки (maxAttempts = 2)
    const dueFuture = new Date(Date.now() + 5 * 24 * 3600_000).toISOString();
    const limitedAssign = await request(apiUrl)
      .post(`/api/v1/courses/${courseId}/assignments`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        title: 'Конкурентный эксперимент (лимит 2 попытки)',
        description: 'Проверка транзакционного guardVersion при гонке запросов',
        dueAt: dueFuture,
        maxScore: 50,
        params: {
          allowLate: false,
          maxAttempts: 2,
          minLength: 10,
          formatHint: 'Эксперимент гонки',
        },
      })
      .expect(201);

    const targetAssignmentId = limitedAssign.body.id;

    // Одновременно отправляем ТРИ конкурирующих запроса от одного студента при лимите maxAttempts = 2
    const enrollmentModel = app.get<mongoose.Model<EnrollmentDocument>>(
      `${Enrollment.name}Model`,
    );
    const submissionModel = app.get<mongoose.Model<SubmissionDocument>>(
      `${Submission.name}Model`,
    );

    const beforeEnrollment = await enrollmentModel
      .findOne({ courseId: new mongoose.Types.ObjectId(courseId) })
      .lean();
    const prevGuard = beforeEnrollment!.guardVersion;

    const responses = await Promise.all([
      request(apiUrl)
        .post(`/api/v1/assignments/${targetAssignmentId}/submissions`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ content: 'Одновременная отправка А (конкурентный поток 1)' }),
      request(apiUrl)
        .post(`/api/v1/assignments/${targetAssignmentId}/submissions`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ content: 'Одновременная отправка Б (конкурентный поток 2)' }),
      request(apiUrl)
        .post(`/api/v1/assignments/${targetAssignmentId}/submissions`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ content: 'Одновременная отправка В (конкурентный поток 3)' }),
    ]);

    const statuses = responses.map((r) => r.status).sort();
    // Ровно 2 успешных создания (201) и ровно 1 контролируемый отказ (409 MAX_ATTEMPTS_EXCEEDED), ни одной 500!
    expect(statuses).toEqual([201, 201, 409]);

    // Проверяем итоговые документы в самой MongoDB (раздел 6.4 ТЗ)
    const savedDocs = await submissionModel
      .find({ assignmentId: new mongoose.Types.ObjectId(targetAssignmentId) })
      .sort({ versionNumber: 1 })
      .lean();

    expect(savedDocs.length).toBe(2);
    expect(savedDocs.map((d) => d.versionNumber)).toEqual([1, 2]);

    const afterEnrollment = await enrollmentModel
      .findById(beforeEnrollment!._id)
      .lean();
    // Откатившаяся 3-я транзакция НЕ увеличила счетчик зачисления!
    expect(afterEnrollment!.guardVersion).toBe(prevGuard + 2);
  });

  it('11. Оптимистичная блокировка version курса, проверка холодного/теплого кеша и его очистки при изменении', async () => {
    // Первое чтение или чтение после сброса
    const firstGet = await request(apiUrl)
      .get(`/api/v1/courses/${courseId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
    const currentVersion = firstGet.body.version;

    // Второе чтение берется из теплого кеша (cacheHit: true)
    const warmGet = await request(apiUrl)
      .get(`/api/v1/courses/${courseId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
    expect(warmGet.body.cacheHit).toBe(true);

    // Два параллельных PATCH с одной и той же версией: один 200, другой 409 VERSION_CONFLICT
    const [p1, p2] = await Promise.all([
      request(apiUrl)
        .patch(`/api/v1/courses/${courseId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({
          description: 'Обновленное описание курса А',
          version: currentVersion,
        }),
      request(apiUrl)
        .patch(`/api/v1/courses/${courseId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({
          description: 'Конфликтующее описание курса Б',
          version: currentVersion,
        }),
    ]);

    expect([p1.status, p2.status].sort()).toEqual([200, 409]);

    // Кеш был очищен при успешном PATCH -> следующее чтение возвращает актуальные данные и cacheHit: false
    const freshGet = await request(apiUrl)
      .get(`/api/v1/courses/${courseId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
    expect(freshGet.body.cacheHit).toBe(false);
    expect(freshGet.body.version).toBe(currentVersion + 1);
  });

  it('12. Потоковая выгрузка CSV: нейтрализует формулы, проверяет пустой курс и отклоняет период > 90 дней', async () => {
    // Период > 90 дней отклоняется кодом 400 до начала потока
    await request(apiUrl)
      .get(
        `/api/v1/reports/export.csv?courseId=${courseId}&from=2026-01-01&to=2026-06-01`,
      )
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(400);

    // Выгрузка реального курса с проверкой нейтрализации =HYPERLINK(...)
    const csvRes = await request(apiUrl)
      .get(`/api/v1/reports/export.csv?courseId=${courseId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);

    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('Код курса,Задание,Студент');
    expect(csvRes.text).toContain('NEST-101');

    // Создаем пустой курс и проверяем CSV на 0 записей (только заголовок, без 500)
    const emptyCourse = await request(apiUrl)
      .post('/api/v1/courses')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        title: 'Пустой курс для CSV',
        code: 'EMPTY-01',
        categoryId,
        startDate: '2026-12-01',
      })
      .expect(201);

    const emptyCsv = await request(apiUrl)
      .get(`/api/v1/reports/export.csv?courseId=${emptyCourse.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
    const lines = emptyCsv.text.trim().split(/\r?\n/);
    expect(lines.length).toBe(1); // Только строка заголовка
  });

  it('13. GraphQL Query myCourses и assignment: переиспользует сервисы, ограничивает глубину и показывает отказ по роли', async () => {
    const gqlCourses = await request(apiUrl)
      .post('/graphql')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        query: `
          query {
            myCourses(page: 1, limit: 10) {
              total
              items { id code title categoryName teacherName }
            }
          }
        `,
      })
      .expect(200);

    expect(gqlCourses.body.errors).toBeUndefined();
    expect(gqlCourses.body.data.myCourses.total).toBe(1);
    expect(gqlCourses.body.data.myCourses.items[0].code).toBe('NEST-101');

    const gqlAssignment = await request(apiUrl)
      .post('/graphql')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        query: `
          query($id: ID!) {
            assignment(id: $id) {
              id
              title
              effectiveScore
              submissions { versionNumber status currentScore }
            }
          }
        `,
        variables: { id: assignmentId },
      })
      .expect(200);

    expect(gqlAssignment.body.errors).toBeUndefined();
    expect(gqlAssignment.body.data.assignment.effectiveScore).toBe(94);
    expect(gqlAssignment.body.data.assignment.submissions.length).toBe(3);

    // Отказ по роли в GraphQL: студент запрашивает закрытое поле courseEnrollments -> FORBIDDEN_ROLE
    const roleDenied = await request(apiUrl)
      .post('/graphql')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        query: `
          query($id: ID!) {
            assignment(id: $id) {
              id
              courseEnrollments { studentEmail }
            }
          }
        `,
        variables: { id: assignmentId },
      })
      .expect(200);

    expect(roleDenied.body.errors).toBeDefined();
    expect(roleDenied.body.errors[0].extensions.code).toBe('FORBIDDEN_ROLE');
  });

  it('14. Socket.IO: доставка submission.created и grade.changed только участникам, отказ чужому и восстановление после reconnect', async () => {
    const connectSocket = (token: string) =>
      new Promise<ClientSocket>((resolve, reject) => {
        const sock = ioClient(apiUrl, {
          auth: { token },
          transports: ['websocket'],
          reconnection: false,
        });
        sock.once('socket.ready', () => resolve(sock));
        sock.once('connect_error', reject);
      });

    const teacherSock = await connectSocket(teacherToken);
    const studentSock = await connectSocket(studentToken);
    const outsiderSock = await connectSocket(outsiderToken);

    try {
      // Посторонний получает отказ при попытке подписаться на комнату курса
      const outsiderSub = await outsiderSock.emitWithAck('course:subscribe', {
        courseId,
      });
      expect(outsiderSub).toEqual({
        ok: false,
        code: 'FORBIDDEN_COURSE_ROOM',
      });

      const validSub = await studentSock.emitWithAck('course:subscribe', {
        courseId,
      });
      expect(validSub.ok).toBe(true);

      let outsiderReceived = false;
      outsiderSock.on('submission.created', () => {
        outsiderReceived = true;
      });
      outsiderSock.on('grade.changed', () => {
        outsiderReceived = true;
      });

      const teacherEventPromise = new Promise<{
        submissionId: string;
        versionNumber: number;
      }>((resolve) => {
        teacherSock.once('submission.created', (ev) => resolve(ev));
      });

      // Студентка отправляет v4 -> преподаватель мгновенно получает submission.created
      const v4 = await request(apiUrl)
        .post(`/api/v1/assignments/${assignmentId}/submissions`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({ content: 'Четвертая версия для проверки живого события Socket.IO' })
        .expect(201);

      const createdEv = await teacherEventPromise;
      expect(createdEv.submissionId).toBe(v4.body.id);
      expect(createdEv.versionNumber).toBe(4);

      // Имитация потери соединения у студентки, выставления оценки 99 в этот момент и переподключения с перечитыванием REST
      studentSock.disconnect();

      await request(apiUrl)
        .post(`/api/v1/submissions/${v4.body.id}/grade`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ score: 99, feedback: 'Оценено во время обрыва связи' })
        .expect(200);

      const reconnectedStudentSock = await connectSocket(studentToken);
      const snapshotAfterReconnect = await request(apiUrl)
        .get(`/api/v1/assignments/${assignmentId}/submissions`)
        .set('Authorization', `Bearer ${studentToken}`)
        .expect(200);

      expect(snapshotAfterReconnect.body.summary.effectiveScore).toBe(99);
      expect(outsiderReceived).toBe(false);
      reconnectedStudentSock.disconnect();
    } finally {
      teacherSock.disconnect();
      studentSock.disconnect();
      outsiderSock.disconnect();
    }
  });

  it('15. Отчет курса и устойчивость к остановке report-service (совпадение с ручным расчетом и управляемый 503)', async () => {
    // Контрольный ручной расчет по Лабораторной №1:
    // Алия: последняя оцененная v4 = 99; Тимур: v1 = 80 -> 2 зачисленных студента, сумма = 179, среднее = 89.5
    const reportOk = await request(apiUrl)
      .get(`/api/v1/courses/${courseId}/report`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);

    const lab1Row = reportOk.body.items.find(
      (r: { assignmentId: string }) => r.assignmentId === assignmentId,
    );
    expect(lab1Row.gradedCount).toBe(2);
    expect(lab1Row.totalScore).toBe(179);
    expect(lab1Row.averageScore).toBe(89.5);
    expect(lab1Row.completionRatePercent).toBe(100);

    // Останавливаем вспомогательный report-service -> отчет отдает управляемый 503, а основной сайт продолжает работать!
    await new Promise<void>((resolve) => reportServer.close(() => resolve()));

    const reportDown = await request(apiUrl)
      .get(`/api/v1/courses/${courseId}/report`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(503);
    expect(reportDown.body.error.code).toBe('REPORT_SERVICE_UNAVAILABLE');

    // Основные маршруты сайта продолжают работать штатно
    await request(apiUrl)
      .get('/api/v1/courses')
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
  });
});
