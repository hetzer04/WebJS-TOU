# Технический отчет и спецификации StudyTrack (ТЗ №06)

## 1. Архитектура и границы ответственности

Система разделена на три процесса и изолированный сценарий Prisma:

1. **`web/` (Next.js 14 App Router, TypeScript, CSS)** — браузерный интерфейс. Не обращается к MongoDB и `report-service` напрямую, не дублирует предметные правила и не содержит секретов в `NEXT_PUBLIC_*` (передается только публичный `NEXT_PUBLIC_API_URL`). Общие оболочки (`layout.tsx`, `page.tsx`, `not-found.tsx`, маршрутные обертки `[id]/page.tsx`) реализованы как Server Components; интерактивные формы, хранение JWT в памяти вкладки (60 минут) и подписки Socket.IO выделены в Client Components.
2. **`api/` (NestJS 10 + явный `ExpressAdapter`, TypeScript, Mongoose 8, GraphQL Apollo, Socket.IO)** — единый владелец бизнес-правил, авторизации и записи в постоянную БД MongoDB Replica Set (`rs0`). Разделен на `AuthModule`, `StudyModule` (контроллеры, DTO, сервисы и схемы), `RealtimeModule` и `StudyResolver` (`/graphql`).
3. **`report-service/` (Node.js + Express 4, TypeScript)** — отдельный внутренний сервис сводных расчетов (`GET /health`, `POST /summary`). Не имеет подключения к MongoDB, отклоняет браузерные вызовы с заголовком `Origin`, проверяет внутренний ключ `X-Internal-Key`, лимит до 5000 обезличенных фактов `{ group: string, value: number }` и конечность чисел. Основной API вызывает его с таймаутом `3000 мс`: при остановке сервиса `GET /api/v1/courses/:id/report` возвращает контролируемый `503 REPORT_SERVICE_UNAVAILABLE`, а остальные операции сайта работают штатно.
4. **`scripts/prisma-read/`** — изолированный пример чтения коллекции `categories` через Prisma Client 5 с сопоставлением результата чтения Mongoose.

Соответствие первоначального Express-маршрута с middleware архитектуре `Controller -> DTO -> Guard -> Service` приведено в [`api/src/examples/express-legacy.ts`](../api/src/examples/express-legacy.ts).

---

## 2. Модель данных MongoDB, связи и примеры документов

### Обоснование выбора ссылок `ObjectId` и встраивания

- **Вложенный объект Mongoose (`AssignmentParams` с `_id: false`)** встроен прямо в документ `assignments` (`params: { allowLate, maxAttempts, minLength, formatHint }`), так как эти параметры имеют фиксированный малый размер, всегда читаются вместе с карточкой задания и не растут со временем.
- **Отдельные коллекции со ссылками `ObjectId`** выбраны для `users`, `categories` (`parentId`), `courses`, `enrollments`, `submissions` и `grades`. Версии работ (`submissions`) и история оценок (`grades`) **не встраиваются бесконечным массивом** в документ задания или курса: это защищает от превышения предела документа 16 МБ, устраняет конкурентную перезапись одного крупного документа разными студентами и позволяет эффективно индексировать выборки и потоковую выгрузку курсором.
- При удалении/выводе из обращения категории применяется **архивирование (`archived: true`)** с предварительной проверкой отсутствия активных подкатегорий и активных курсов (`409 CATEGORY_IN_USE`), благодаря чему история прошлых курсов сохраняется.
- Все метки времени (`createdAt`, `updatedAt`, `dueAt`, `submittedAt`, `gradedAt`) хранятся в **UTC (`Date`)** и форматируются на клиенте в часовом поясе **`Asia/Almaty` (`UTC+5`)**. Дата старта курса без времени (`startDate`) хранится строкой `YYYY-MM-DD`. Количество попыток, номера версий и баллы — целые неотрицательные числа; в `report-service` агрегация сумм и средних ведется в масштабированных сотых долях (`Math.round(value * 100)`), исключая накопление двоичной погрешности IEEE 754.

### Сводная схема коллекций

| Коллекция | Поля, типы и ограничения | Связи `ObjectId` и вложенность |
|---|---|---|
| `users` | `displayName` (String 2..80), `email` (String 5..120, lowercase, unique), `passwordHash` (String, `select: false`), `role` (`student\|teacher\|admin`), `active` (Boolean), `createdAt/updatedAt` (Date) | — |
| `categories` | `name` (String 3..120), `slug` (String 2..80, unique), `parentId` (ObjectId\|null), `archived` (Boolean), `version` (Int >= 1) | `parentId -> categories._id` |
| `courses` | `title` (String 3..120), `description` (String <= 4000), `code` (String 3..24, uppercase, unique), `status` (`active\|archived`), `startDate` (`YYYY-MM-DD`), `version` (Int >= 1) | `categoryId -> categories._id`, `teacherId -> users._id` |
| `enrollments` | `status` (`active\|dropped`), `guardVersion` (Int >= 0), `submissionCount` (Int >= 0), `lastSubmittedAt` (Date\|null) | `courseId -> courses._id`, `studentId -> users._id`, `enrolledBy -> users._id` |
| `assignments` | `title` (String 3..120), `description` (String 1..4000), `dueAt` (Date UTC), `maxScore` (Int 1..1000), `status` (`published\|closed`), `version` (Int >= 1), `guardVersion` (Int >= 0) | `courseId -> courses._id`, `createdBy -> users._id`, вложенный `params: AssignmentParams` |
| `submissions` | `versionNumber` (Int >= 1), `content` (String 1..10000), `submittedAt` (Date UTC), `isLate` (Boolean), `status` (`submitted\|graded`), `currentScore` (Int 0..1000\|null), `feedback` (String <= 2000), `gradedAt` (Date\|null), `version` (Int >= 1) | `assignmentId -> assignments._id`, `courseId -> courses._id`, `authorId -> users._id`, `gradedBy -> users._id` |
| `grades` | `versionNumber` (Int >= 1), `score` (Int 0..1000), `maxScore` (Int 1..1000), `feedback` (String <= 2000), `gradedAt` (Date UTC) | `submissionId -> submissions._id`, `assignmentId -> assignments._id`, `courseId -> courses._id`, `studentId -> users._id`, `teacherId -> users._id` |

### Примеры реальных документов основных коллекций (по 2 документа)

```json
// 1. Коллекция users
[
  {
    "_id": "675000000000000000000001",
    "displayName": "Ерлан Касымов (Преподаватель)",
    "email": "teacher@studytrack.kz",
    "role": "teacher",
    "active": true,
    "createdAt": "2026-12-03T03:00:00.000Z",
    "updatedAt": "2026-12-03T03:00:00.000Z"
  },
  {
    "_id": "675000000000000000000002",
    "displayName": "Алия Сарсенова",
    "email": "aliya@studytrack.kz",
    "role": "student",
    "active": true,
    "createdAt": "2026-12-03T03:00:00.000Z",
    "updatedAt": "2026-12-03T03:00:00.000Z"
  }
]

// 2. Коллекция categories (parentId связывает подкатегорию с корневой категорией)
[
  {
    "_id": "675000000000000000000010",
    "name": "Программная инженерия",
    "slug": "software-engineering",
    "parentId": null,
    "archived": false,
    "version": 1
  },
  {
    "_id": "675000000000000000000011",
    "name": "Веб-разработка и Backend",
    "slug": "web-backend",
    "parentId": "675000000000000000000010",
    "archived": false,
    "version": 1
  }
]

// 3. Коллекция courses (teacherId -> users._id, categoryId -> categories._id)
[
  {
    "_id": "675000000000000000000020",
    "title": "Веб-программирование на JS, NestJS и Next.js",
    "description": "Основной курс дисциплины",
    "code": "JS-306",
    "categoryId": "675000000000000000000011",
    "teacherId": "675000000000000000000001",
    "status": "active",
    "startDate": "2026-12-03",
    "version": 1
  },
  {
    "_id": "675000000000000000000021",
    "title": "Проектирование серверных приложений",
    "description": "Индексы, кеширование и микросервисы",
    "code": "ARCH-402",
    "categoryId": "675000000000000000000011",
    "teacherId": "675000000000000000000001",
    "status": "active",
    "startDate": "2026-12-03",
    "version": 1
  }
]

// 4. Коллекция enrollments (courseId -> courses._id, studentId -> users._id)
[
  {
    "_id": "675000000000000000000030",
    "courseId": "675000000000000000000020",
    "studentId": "675000000000000000000002",
    "enrolledBy": "675000000000000000000001",
    "status": "active",
    "guardVersion": 3,
    "submissionCount": 3,
    "lastSubmittedAt": "2026-12-02T03:00:00.000Z"
  },
  {
    "_id": "675000000000000000000031",
    "courseId": "675000000000000000000021",
    "studentId": "675000000000000000000003",
    "enrolledBy": "675000000000000000000001",
    "status": "dropped",
    "guardVersion": 1,
    "submissionCount": 1,
    "lastSubmittedAt": "2026-11-23T03:00:00.000Z"
  }
]

// 5. Коллекция assignments (вложенный объект params без собственного _id)
[
  {
    "_id": "675000000000000000000040",
    "courseId": "675000000000000000000020",
    "createdBy": "675000000000000000000001",
    "title": "Задание 1: Модель коллекций Mongoose и индексы",
    "description": "Разработайте схемы коллекций и минимум три индекса.",
    "dueAt": "2026-12-17T03:00:00.000Z",
    "maxScore": 100,
    "status": "published",
    "params": {
      "allowLate": true,
      "maxAttempts": 5,
      "minLength": 15,
      "formatHint": "Опишите коллекции, связи и условия индексов"
    },
    "version": 1,
    "guardVersion": 0
  },
  {
    "_id": "675000000000000000000041",
    "courseId": "675000000000000000000020",
    "createdBy": "675000000000000000000001",
    "title": "Контрольный срез №0 (прием закрыт)",
    "description": "Входное тестирование по Event Loop.",
    "dueAt": "2026-11-26T03:00:00.000Z",
    "maxScore": 30,
    "status": "closed",
    "params": {
      "allowLate": false,
      "maxAttempts": 2,
      "minLength": 10,
      "formatHint": "Краткий ответ"
    },
    "version": 2,
    "guardVersion": 0
  }
]

// 6. Коллекция submissions (уникальна тройка assignmentId + authorId + versionNumber)
[
  {
    "_id": "675000000000000000000050",
    "assignmentId": "675000000000000000000040",
    "courseId": "675000000000000000000020",
    "authorId": "675000000000000000000002",
    "versionNumber": 2,
    "content": "Версия 2: Добавлены partialFilterExpression и составной индекс.",
    "submittedAt": "2026-11-29T02:00:00.000Z",
    "isLate": false,
    "status": "graded",
    "currentScore": 92,
    "feedback": "После апелляции проверены DTO-ограничения",
    "gradedAt": "2026-11-29T07:00:00.000Z",
    "gradedBy": "675000000000000000000001",
    "version": 3
  },
  {
    "_id": "675000000000000000000051",
    "assignmentId": "675000000000000000000040",
    "courseId": "675000000000000000000020",
    "authorId": "675000000000000000000002",
    "versionNumber": 3,
    "content": "Версия 3: Дополнено описание вывода дат в Asia/Almaty.",
    "submittedAt": "2026-12-02T02:00:00.000Z",
    "isLate": false,
    "status": "submitted",
    "currentScore": null,
    "feedback": "",
    "gradedAt": null,
    "gradedBy": null,
    "version": 1
  }
]

// 7. Коллекция grades (сохраняет всю историю оценок конкретной версии submissionId)
[
  {
    "_id": "675000000000000000000060",
    "submissionId": "675000000000000000000050",
    "assignmentId": "675000000000000000000040",
    "courseId": "675000000000000000000020",
    "studentId": "675000000000000000000002",
    "teacherId": "675000000000000000000001",
    "versionNumber": 2,
    "score": 84,
    "maxScore": 100,
    "feedback": "Хорошо, уточните ограничения длины строк",
    "gradedAt": "2026-11-29T04:00:00.000Z"
  },
  {
    "_id": "675000000000000000000061",
    "submissionId": "675000000000000000000050",
    "assignmentId": "675000000000000000000040",
    "courseId": "675000000000000000000020",
    "studentId": "675000000000000000000002",
    "teacherId": "675000000000000000000001",
    "versionNumber": 2,
    "score": 92,
    "maxScore": 100,
    "feedback": "После апелляции проверены DTO-ограничения | Причина пересмотра: Учтен полный набор валидаторов",
    "gradedAt": "2026-11-29T07:00:00.000Z"
  }
]
```

---

## 3. Индексы MongoDB и замеры `explain('executionStats')`

### Обоснованные индексы

1. **`idx_users_email_unique`**: `{ email: 1 }, { unique: true }` — гарантирует уникальность нормализованного email при конкурентной регистрации; дубликат `11000` переводится фильтром ошибок в `409 DUPLICATE_ENTRY` / `EMAIL_ALREADY_EXISTS`.
2. **`idx_submissions_pair_version_unique`**: `{ assignmentId: 1, authorId: 1, versionNumber: 1 }, { unique: true }` — ключевая предметная уникальность номера версии внутри пары `(студент, задание)`.
3. **`idx_enrollments_active_unique`**: `{ courseId: 1, studentId: 1 }, { unique: true, partialFilterExpression: { status: 'active' } }` — частичный уникальный индекс. Запрещает два одновременно действующих (`active`) зачисления одного студента на курс, но позволяет сохранить в истории прежние записи со статусом `dropped` и при необходимости зачислить студента повторно.
4. **`idx_submissions_course_late_submitted`**: `{ courseId: 1, isLate: 1, submittedAt: -1 }` — составной индекс для фильтрации работ курса по признаку просрочки с обратной сортировкой по времени сдачи без стадии `SORT` в оперативной памяти.

### Сравнение `explain('executionStats')` на наборе 1200 документов (`npm run explain`)

Запрос: `find({ courseId: targetCourseId, isLate: true }).sort({ submittedAt: -1 }).limit(20)` (в коллекции 1200 документов, из них 240 относятся к целевому курсу и 80 имеют `isLate: true`).

| Этап | Winning Plan | `totalDocsExamined` | `totalKeysExamined` | `nReturned` |
|---|---|---|---|---|
| **ДО индекса** | `LIMIT -> SORT -> COLLSCAN` | **1200** | **0** | **20** |
| **ПОСЛЕ индекса** `idx_submissions_course_late_submitted` | `LIMIT -> FETCH -> IXSCAN` | **20** | **20** | **20** |

После создания составного индекса MongoDB сканирует ровно 20 ключей в уже отсортированном порядке (`submittedAt: -1`) и читает ровно 20 документов вместо полного чтения всех 1200 документов коллекции и сортировки в памяти.

---

## 4. Таблица команд, переходов состояний и согласованность транзакций

| Маршрут (`/api/v1`) | Роль | Допустимое исходное состояние | Изменяемые документы | Успех / Отказы переходов |
|---|---|---|---|---|
| `POST /courses` | `teacher`, `admin` | Категория `archived=false` | Вставка `courses` (`status='active', version=1`) | `201` / `400`, `403`, `409` (дубликат `code`) |
| `PATCH /courses/:id` | Владелец `teacher`, `admin` | Совпадение `course.version` | `courses` (`version + 1`), очистка кеша | `200` / `404` (чужой), `409 VERSION_CONFLICT` |
| `POST /courses/:id/enrollments` | Владелец `teacher`, `admin` | Курс `active`, нет активного зачисления | Вставка `enrollments` (`status='active'`), сброс кеша | `201` / `409 ALREADY_ENROLLED` |
| `DELETE /courses/:id/enrollments/:eid` | Владелец `teacher`, `admin` | Зачисление в статусе `active` | `enrollments` (`active -> dropped`), отзыв Socket-комнаты | `200` / повтор -> `409 INVALID_STATE_TRANSITION` |
| `POST /courses/:id/assignments` | Владелец `teacher`, `admin` | Курс `active` | Вставка `assignments` (`status='published'`), сброс кеша | `201` / `409 COURSE_ARCHIVED` |
| `PATCH /assignments/:id` | Владелец `teacher`, `admin` | `status !== dto.status` и `version` актуален | `assignments` (`published <-> closed`, `version + 1`) | `200` / повтор того же статуса -> `409 INVALID_STATE_TRANSITION` |
| `POST /assignments/:id/submissions` | Зачисленный `student` | Зачисление `active`, задание `published`, `nextVersion <= maxAttempts`, срок соблюден либо `allowLate=true` | **Транзакция**: `enrollments` (`guardVersion + 1`, `submissionCount + 1`) + вставка `submissions` | `201` + событие `submission.created` / `409 ASSIGNMENT_CLOSED`, `409 MAX_ATTEMPTS_EXCEEDED`, `409 ASSIGNMENT_DEADLINE_PASSED` |
| `POST /submissions/:id/grade` | Владелец курса `teacher`, `admin` | `0 <= score <= maxScore`; при пересмотре — указана `reason` | **Транзакция**: `submissions` (`status='graded'`, `currentScore`, `gradedAt`, `version + 1`) + вставка `grades` | `200` + событие `grade.changed` / `400`, `404`, `409 VERSION_CONFLICT` |

### Согласованность при конкурентной сдаче версий

Одного чтения `find` перед `insert` недостаточно при одновременных запросах одного студента. В `SubmissionsService.createSubmission` внутри сессии Replica Set (`snapshot` readConcern, `majority` writeConcern) **первым действием** выполняется атомарный `findOneAndUpdate` общего документа `Enrollment` (`$inc: { guardVersion: 1 }`). При одновременной отправке нескольких команд вторая транзакция получает `WriteConflict (code 112)` в WiredTiger, откатывается помощником `runInTransaction` и ограниченно повторяется с перечитыванием уже сохраненного `versionNumber` и проверкой `maxAttempts`. Это подтверждено интеграционным тестом №10 (3 одновременных запроса при `maxAttempts = 2` дают строго коды `[201, 201, 409]` и ровно 2 документа версий `1` и `2` в БД).

---

## 5. Реальное время, асинхронность, потоки и кеширование

- **Socket.IO события**:
  - `submission.created` — отправляется после коммита транзакции только в приватные комнаты `user:<studentId>` и `user:<teacherId>`.
  - `grade.changed` — отправляется только владельцу работы `user:<studentId>` и преподавателю `user:<teacherId>`.
  - При `course:subscribe` сервер повторно проверяет JWT, `user.active` и владение/активное зачисление. При отчислении вызывается `revokeCourseMembership`, исключающий сокеты студента из комнаты курса. На клиенте отображается индикатор соединения, а при событии `reconnected` выполняется повторное чтение актуального состояния через REST API.
- **Где последовательность `await` обязательна, а где допустим `Promise.all`**:
  - Последовательный `await` обязателен там, где следующий шаг зависит от проверки предыдущего: проверка прав доступа к курсу -> инкремент `guardVersion` в сессии -> чтение актуального номера версии -> вставка новой версии -> отправка Socket-события только после `commitTransaction()`.
  - `Promise.all` применяется только к независимым ограниченным запросам чтения (например, параллельное чтение страницы документов и `countDocuments`, либо пакетное обогащение категорий и преподавателей для<=100 строк страницы).
- **Потоковая выгрузка CSV (`GET /api/v1/reports/export.csv`)**:
  - Авторизация, доступ к курсу и проверка периода `<= 90 дней` выполняются до отправки HTTP-заголовков.
  - Чтение идет через `submissionModel.find(filter).lean().cursor({ batchSize: 100 })`, обернутый в асинхронный генератор и переданный в `pipeline(Readable, Transform, res)` из `node:stream/promises`, обеспечивающий корректный backpressure без создания полной строки CSV в памяти.
  - Значения, начинающиеся с `=`, `+`, `-`, `@`, `\t`, `\r`, префиксуются апострофом `'`, предотвращая CSV Formula Injection. При закрытии соединения клиентом (`req.on('close')`) курсор немедленно закрывается.
- **Ограниченный кеш (`BoundedCacheService`)**:
  - Хранит не более **100 ключей** в памяти процесса `api`.
  - Ключ: `course:detail:<courseId>`, TTL: **60 секунд**. Кешируется только общее описание курса после проверки прав доступа; оценки и персональные результаты студентов никогда не кешируются общим ключом.
  - Очистка: немедленный `cache.del('course:detail:' + courseId)` при изменении курса (`PATCH /courses/:id`), зачислении/отчислении студента и добавлении задания, а также `delByPrefix('course:detail:')` при изменении категории.

---

## 6. GraphQL, Prisma и расчет отчетов

### GraphQL (`/graphql`)
Реализованы две обязательные Query с переиспользованием `JwtAuthGuard`, `CoursesService` и `SubmissionsService`:
1. `myCourses(page: Int = 1, limit: Int = 20): GqlCoursePage!`
2. `assignment(id: ID!, submissionsLimit: Int = 20): GqlAssignmentDetail!`

Защита запросов: размер тела `/graphql` ограничен `4096` символами, глубина AST — максимум `5` уровнями (`createMaxDepthValidationRule(5)`), выборки ограничены `limit <= 50`. В отличие от фиксированного JSON-ответа REST, клиент на странице `/profile` запрашивает через GraphQL только нужные для таблицы поля (`id, code, title, categoryName, teacherName`), не передавая лишние описания и метаданные. Поле `courseEnrollments` демонстрирует ролевой отказ `FORBIDDEN_ROLE` при запросе от роли `student`.

### Сопоставление Prisma и Mongoose (`scripts/prisma-read`)
В [`scripts/prisma-read/prisma/schema.prisma`](../scripts/prisma-read/prisma/schema.prisma) коллекция `categories` отображена через `@id @default(auto()) @map("_id") @db.ObjectId`, `parentId String? @db.ObjectId` и `@@map("categories")`. Скрипт читает коллекцию обоими инструментами и подтверждает 100% совпадение записей. Основная запись проекта оставлена в Mongoose, чтобы сохранить единый слой валидации схем, вложенных документов и сессионных транзакций без дублирования двух ORM в runtime.

### Ручной контрольный расчет отчетов и выбор инструментов
Для курса `JS-306` по «Заданию 1» в seed зачислены 3 активных студента:
- **Алия**: v1 = 75, v2 = 84 -> пересмотрена на **92**, v3 = не оценена -> текущий результат (последняя оцененная версия v2) = **92**.
- **Тимур**: v1 = 68, v2 = **88** -> текущий результат = **88**.
- **Мадина**: v1 = **95** -> текущий результат = **95**.
- **Ручной итог**: сдали 3 из 3 студентов -> сдаваемость = `100%`, всего версий = `6`, просроченных = `0`, сумма текущих баллов = `92 + 88 + 95 = 275`, средний балл = `275 / 3 = 91.67`.
- **Выбор реализации**: сдаваемость и подсчет уникальных сдавших/просрочек выполняются средствами **MongoDB Aggregation** непосредственно в СУБД, а агрегация обезличенных фактов `{ group, value }` (до 5000 точек) делегирована микросервису **`report-service`** на Express. Сервер и таблица отчета в браузере возвращают те же числа (`275` и `91.67`).

---

## 7. Проверки качества и чек-лист приемки

Автоматический набор (`npm test`) включает **15 проверок** (6 unit-тестов предметных правил и 9 интеграционных тестов):
- **Unit-тесты (`test/domain.unit.spec.ts`)** проверяют чистые функции расчетов без БД (выбор последней оцененной версии, граничная миллисекунда дедлайна, диапазон баллов и лимит 72 байта UTF-8 для bcrypt, экранирование CSV-формул, окно отчета 90 дней и вытеснение LRU-кеша на 100 ключах). Сами по себе unit-тесты не доказывают работу HTTP-пайплайна и транзакций БД.
- **Интеграционные тесты (`test/api.integration.spec.ts`)** запускаются **без заглушек БД и без моков сервисов** на реальном тестовом одноузловом MongoDB Replica Set (`MongoMemoryReplSet` с движком `wiredTiger`) и реальном HTTP-процессе `report-service`. Они доказывают сквозную работу контроллеров, DTO, прав доступа (`401/403/404`), транзакционной гонки `Promise.all`, кеша, потокового CSV, GraphQL, Socket.IO reconnect и управляемого отказа `503` при остановке `report-service`.

### Чек-лист приемки

- [x] Основной процесс (курс -> зачисление -> задание -> сдача версии -> оценка -> личный результат и отчет) проходит через браузер Next.js и сохраняется в постоянной MongoDB.
- [x] Чужой приватный объект отдает `404` без утечки текста; запрещенная по роли команда — `403`; без входа — `401`.
- [x] Неизвестные поля `body`/`query` и невалидные форматы отклоняются с `400` и картой `error.fields`.
- [x] Одновременная отправка версий сериализуется в транзакции через `Enrollment.guardVersion` без дублирования номеров и превышения `maxAttempts`.
- [x] События `submission.created` и `grade.changed` доставляются во второе окно только автору и преподавателю курса; при `reconnect` перечитывается снимок API.
- [x] Кеш описания курса (60 сек, до 100 ключей) сбрасывается при изменении; CSV выгружается потоком с защитой от формул; при остановке `report-service` отчет отдает `503`, а основной сайт продолжает работать.
