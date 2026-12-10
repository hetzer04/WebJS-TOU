import path from 'node:path';
import { performance } from 'node:perf_hooks';
import dotenv from 'dotenv';
import mongoose, { Types } from 'mongoose';
import { BoundedCacheService } from '../common/cache.service';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

/**
 * Раздел 11.3 и 11.4 ТЗ:
 * 1) На отдельном наборе >= 1000 связанных фактов сравнить запрос MongoDB до и после индекса через explain('executionStats').
 * 2) Измерить холодный/теплый кеш и сброс кеша при изменении курса.
 */
async function main() {
  const baseUri =
    process.env.MONGODB_URI ??
    'mongodb://127.0.0.1:27017/studytrack?replicaSet=rs0';

  const conn = await mongoose.createConnection(baseUri).asPromise();
  const benchColl = conn.collection('bench_submissions_explain');

  try {
    await benchColl.drop().catch(() => undefined);

    const targetCourseId = new Types.ObjectId();
    const otherCourseIds = [
      new Types.ObjectId(),
      new Types.ObjectId(),
      new Types.ObjectId(),
      new Types.ObjectId(),
    ];
    const now = Date.now();

    const docs = [];
    for (let i = 0; i < 1200; i += 1) {
      const isTargetCourse = i % 5 === 0; // 240 записей целевого курса
      const isLate = i % 3 === 0; // ~80 просроченных записей целевого курса
      docs.push({
        assignmentId: new Types.ObjectId(),
        courseId: isTargetCourse
          ? targetCourseId
          : otherCourseIds[i % otherCourseIds.length],
        authorId: new Types.ObjectId(),
        versionNumber: (i % 4) + 1,
        content: `Тестовая работа №${i} для проверки плана выполнения MongoDB explain`,
        submittedAt: new Date(now - i * 60_000),
        isLate,
        status: i % 2 === 0 ? 'graded' : 'submitted',
        currentScore: i % 2 === 0 ? 85 : null,
      });
    }

    await benchColl.insertMany(docs);

    const filter = {
      courseId: targetCourseId,
      isLate: true,
    };

    // 1. Запрос ДО создания составного индекса (COLLSCAN)
    const beforeExplain = await benchColl
      .find(filter)
      .sort({ submittedAt: -1 })
      .limit(20)
      .explain('executionStats');

    // 2. Создание составного индекса { courseId: 1, isLate: 1, submittedAt: -1 }
    await benchColl.createIndex(
      { courseId: 1, isLate: 1, submittedAt: -1 },
      { name: 'idx_submissions_course_late_submitted' },
    );

    // 3. Тот же запрос ПОСЛЕ создания составного индекса (IXSCAN без дополнительного SORT в памяти)
    const afterExplain = await benchColl
      .find(filter)
      .sort({ submittedAt: -1 })
      .limit(20)
      .explain('executionStats');

    console.log('=== MongoDB explain(executionStats) на 1200 документах ===');
    console.table([
      {
        stage: 'ДО индекса (COLLSCAN)',
        winningStage: beforeExplain.queryPlanner?.winningPlan?.stage,
        inputStage:
          beforeExplain.queryPlanner?.winningPlan?.inputStage?.stage ?? '-',
        totalDocsExamined: beforeExplain.executionStats?.totalDocsExamined,
        totalKeysExamined: beforeExplain.executionStats?.totalKeysExamined,
        nReturned: beforeExplain.executionStats?.nReturned,
        executionTimeMillis: beforeExplain.executionStats?.executionTimeMillis,
      },
      {
        stage: 'ПОСЛЕ индекса (IXSCAN)',
        winningStage: afterExplain.queryPlanner?.winningPlan?.stage,
        inputStage:
          afterExplain.queryPlanner?.winningPlan?.inputStage?.stage ?? '-',
        totalDocsExamined: afterExplain.executionStats?.totalDocsExamined,
        totalKeysExamined: afterExplain.executionStats?.totalKeysExamined,
        nReturned: afterExplain.executionStats?.nReturned,
        executionTimeMillis: afterExplain.executionStats?.executionTimeMillis,
      },
    ]);

    // 4. Замер холодного и теплого кеша + инвалидация
    const cache = new BoundedCacheService();
    const key = `course:detail:${String(targetCourseId)}`;

    const readCourseWithCache = async () => {
      const t0 = performance.now();
      const cached = cache.get<{ title: string; version: number }>(key);
      if (cached) {
        return {
          hit: true,
          ms: Number((performance.now() - t0).toFixed(3)),
          data: cached,
        };
      }
      // Чтение из MongoDB при холодном кеше
      const count = await benchColl.countDocuments({ courseId: targetCourseId });
      const fresh = { title: `Курс (${count} работ)`, version: 1 };
      cache.set(key, fresh, 60_000);
      return {
        hit: false,
        ms: Number((performance.now() - t0).toFixed(3)),
        data: fresh,
      };
    };

    const cold1 = await readCourseWithCache();
    const warm1 = await readCourseWithCache();
    const warm2 = await readCourseWithCache();

    // Изменение ресурса -> очистка ключа кеша -> чтение актуального состояния
    await benchColl.insertOne({
      assignmentId: new Types.ObjectId(),
      courseId: targetCourseId,
      authorId: new Types.ObjectId(),
      versionNumber: 1,
      content: 'Новая работа после обновления',
      submittedAt: new Date(),
      isLate: false,
      status: 'submitted',
      currentScore: null,
    });
    cache.del(key);
    const afterInvalidation = await readCourseWithCache();

    console.log('\n=== Замер холодного/теплого кеша и очистки при изменении ===');
    console.table([
      { step: '1. Холодное чтение (MongoDB)', ...cold1.data, cacheHit: cold1.hit, durationMs: cold1.ms },
      { step: '2. Теплое чтение #1 (RAM)', ...warm1.data, cacheHit: warm1.hit, durationMs: warm1.ms },
      { step: '3. Теплое чтение #2 (RAM)', ...warm2.data, cacheHit: warm2.hit, durationMs: warm2.ms },
      { step: '4. После изменения и cache.del()', ...afterInvalidation.data, cacheHit: afterInvalidation.hit, durationMs: afterInvalidation.ms },
    ]);
  } finally {
    await benchColl.drop().catch(() => undefined);
    await conn.close();
  }
}

main().catch((err) => {
  console.error('[explain] Ошибка:', err);
  process.exit(1);
});
