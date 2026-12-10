# StudyTrack — Учет учебных заданий и результатов (ТЗ №06)

Полнофункциональное веб-приложение для ведения учебных курсов, зачисления студентов, публикации заданий, версионной сдачи студенческих работ, оценивания с сохранением истории и формирования сводных отчетов.

## 1. Архитектура и структура каталогов

```text
.
├── web/                  # Next.js 14 (App Router, TypeScript, CSS) — браузерный клиент
├── api/                  # NestJS 10 + ExpressAdapter + Mongoose 8 + GraphQL + Socket.IO
├── report-service/       # Вспомогательный Express-микросервис расчета сводок (/health, /summary)
├── scripts/
│   ├── start-local-rs.mjs # Запуск локального постоянного одноузлового MongoDB Replica Set (rs0)
│   └── prisma-read/      # Изолированный пример чтения коллекции categories через Prisma и Mongoose
├── docs/
│   ├── ARCHITECTURE_AND_SPECS.md # Схемы коллекций, индексы, explain, переходы, кеш, отчет
│   ├── openapi.json              # Спецификация OpenAPI 3.0 для REST API
│   └── requests.http             # Исполняемые HTTP и GraphQL примеры
└── .env.example          # Шаблон переменных окружения (без секретов в клиентской сборке)
```

### Зафиксированные совместимые версии
- **Node.js**: `>= 20.x` (проверено на `v24.21.0`, `npm 11.x`)
- **TypeScript**: `5.7.x`
- **Основной API (`api`)**: `@nestjs/* 10.4.x`, `@nestjs/apollo 12.2.x`, `express 4.21.x`, `mongoose 8.9.x`, `socket.io 4.8.x`
- **Сервис отчетов (`report-service`)**: `express 4.21.x`
- **Клиент (`web`)**: `next 14.2.x`, `react 18.3.x`, `socket.io-client 4.8.x`
- **Prisma (`scripts/prisma-read`)**: `prisma 5.22.x`, `@prisma/client 5.22.x`

---

## 2. Переменные окружения (`.env`)

Скопируйте `.env.example` в `.env` в корне проекта:

| Переменная | Назначение | Пример |
|---|---|---|
| `MONGODB_URI` | Строка подключения к MongoDB **Replica Set** (нужна для транзакций) | `mongodb://127.0.0.1:27017/studytrack?replicaSet=rs0` |
| `API_PORT` | Порт основного сервера NestJS | `4000` |
| `CORS_ORIGIN` | Разрешенный адрес браузерного клиента | `http://localhost:3000` |
| `JWT_SECRET` | Секрет подписи JWT (только на сервере `api`) | `replace-with-strong-secret-at-least-32-chars` |
| `REPORT_SERVICE_PORT` | Порт сервиса отчетов | `4001` |
| `REPORT_SERVICE_URL` | Внутренний адрес сервиса отчетов для `api` | `http://127.0.0.1:4001` |
| `REPORT_SERVICE_KEY` | Внутренний ключ межсервисной авторизации (`X-Internal-Key`) | `studytrack-internal-report-key-2026` |
| `REPORT_SERVICE_TIMEOUT_MS` | Лимит ожидания ответа `report-service` (мс) | `3000` |
| `NEXT_PUBLIC_API_URL` | Единственная публичная переменная клиента Next.js | `http://localhost:4000` |

---

## 3. Команды установки, проверки, сборки и запуска

### Установка зависимостей
```bash
npm run install:all
```

### Запуск одноузлового MongoDB Replica Set (`rs0`)
Для многодокументных транзакций MongoDB требуется Replica Set (обычный standalone не поддерживает транзакции).
- **Вариант А (встроенный локальный Replica Set с постоянным хранением в `.data/mongo-rs`)**:
  ```bash
  npm run db:rs
  ```
- **Вариант Б (установленный локально `mongod`)**:
  ```bash
  mongod --replSet rs0 --port 27017 --dbpath ./.data/mongo-native
  mongosh --eval "rs.initiate({_id:'rs0', members:[{_id:0, host:'127.0.0.1:27017'}]})"
  ```

### Заполнение демонстрационными данными (`seed`)
Не очищает рабочую БД по умолчанию (для полного пересоздания передайте `-- --reset`):
```bash
npm run seed
```

### Проверки качества (типы, линтер, unit + интеграционные тесты с отдельной тестовой БД)
```bash
npm run typecheck
npm run lint
npm test
```

### Дополнительные обязательные проверки (explain на 1200 записях и чтение Prisma)
```bash
npm run explain
npm run prisma:read
```

### Production-сборка и запуск собранной версии
```bash
npm run build
```
Затем в трех терминалах (при запущенном Replica Set):
```bash
npm run start:report   # http://127.0.0.1:4001 (внутренний сервис отчетов)
npm run start:api      # http://localhost:4000 (REST /api/v1, Swagger /api/docs, GraphQL /graphql, Socket.IO)
npm run start:web      # http://localhost:3000 (production-клиент Next.js)
```

---

## 4. Таблица демонстрационных входов (`seed`)

| Роль | Email | Пароль | Назначение в демонстрации |
|---|---|---|---|
| **Преподаватель 1** | `teacher@studytrack.kz` | `TeacherPass2026!` | Владелец курсов `JS-306` и `ARCH-402`, оценивание и отчеты |
| **Преподаватель 2** | `dinara.teacher@studytrack.kz` | `TeacherPass2026!` | Владелец курса `DB-210` (проверка изоляции `404` чужих курсов) |
| **Студент 1** | `aliya@studytrack.kz` | `StudentPass2026!` | Зачислена на `JS-306` и `ARCH-402`, несколько версий и пересмотр оценки |
| **Студент 2** | `timur@studytrack.kz` | `StudentPass2026!` | Зачислен на `JS-306`, пример просроченной сдачи `isLate=true` |
| **Посторонний студент** | `outsider@studytrack.kz` | `StudentPass2026!` | Не зачислен ни на один курс (проверка отказа `404` и запрета Socket-комнат) |
| **Администратор** | `admin@studytrack.kz` | `AdminPass2026!` | Административный обзор и управление справочником категорий |

---

## 5. Пограничные значения (единые на клиенте и сервере)

- Длина пароля: **от 10 символов** и **не более 72 байт UTF-8** (предел `bcrypt`). Срок жизни JWT в памяти клиента — **60 минут**.
- Название категории / курса / задания: **3–120 символов**; описание курса / задания: **до 4000 символов**; текст версии работы: **от `params.minLength` (1..2000) до 10 000 символов**.
- Диапазон максимального балла задания: **1..1000**; оценка версии: целое число **0..`maxScore`**; лимит попыток студента: **1..20**.
- Пагинация списков: по умолчанию `page=1, limit=20`, максимум `limit=100` (в GraphQL максимум `50`, глубина запроса `<= 5`, длина текста запроса `<= 4096` симв.).
- Максимальный период отбора в отчетах и CSV-выгрузке: **90 дней**; лимит фактов для `report-service`: **5000 элементов**, таймаут ожидания: **3000 мс**.

---

## 6. Распределение работы двух студентов по вертикальным сценариям

| Вертикальный сценарий / экран | Ответственный | Основные файлы | Проверки (тесты) | Участие второго участника |
|---|---|---|---|---|
| Вход/регистрация, каталог курсов, категории с `parent_id`, зачисления, кеш карточки курса и GraphQL `myCourses` | **Коробкин А.А.** | `api/src/auth/*`, `api/src/study/courses.*`, `api/src/common/cache.service.ts`, `web/src/app/{login,register,courses,profile}/*` | Unit №3, №6; Integration №7, №9, №11, №13 | Code review схем прав доступа, совместное согласование формата `ApiException` |
| Задания с вложенным `params`, транзакционная сдача версий (`guardVersion`), оценивание с историей `grades`, Socket.IO, `report-service` и поток CSV | **Самйолов А.А.** | `api/src/study/{submissions,reports}.*`, `api/src/realtime/*`, `report-service/src/index.ts`, `web/src/components/{AssignmentDetailView,CourseReportView}.tsx`, `web/src/app/results/*` | Unit №1, №2, №4, №5; Integration №8, №10, №12, №14, №15 | Совместная проверка граничных дат `Asia/Almaty`, тестирование конкурентной отправки и `503` отказа |

### Применение средств разработки и проверка результата
При подготовке шаблонов кода и тестовых сценариев использовался ИИ-ассистент; вся предметная модель, транзакционный порядок обновления `guardVersion`, граничные условия дат/байтов `bcrypt`, планы `explain('executionStats')`, сборка production-артефактов и прогон 15 автоматических тестов на реальном MongoDB Replica Set перепроверены и верифицированы локально.
