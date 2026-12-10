import path from 'node:path';
import dotenv from 'dotenv';
import express, { Request, Response, NextFunction } from 'express';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

export interface SummaryFact {
  group: string;
  value: number;
}

export interface SummaryGroupResult {
  group: string;
  count: number;
  total: number;
  average: number;
}

const MAX_FACTS = 5000;

export function computeSummary(facts: SummaryFact[]): SummaryGroupResult[] {
  const buckets = new Map<string, { count: number; totalScaled: number }>();

  for (const fact of facts) {
    const scaled = Math.round(fact.value * 100);
    const current = buckets.get(fact.group) ?? { count: 0, totalScaled: 0 };
    current.count += 1;
    current.totalScaled += scaled;
    buckets.set(fact.group, current);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b, 'ru'))
    .map(([group, stats]) => {
      const total = Math.round(stats.totalScaled) / 100;
      const average =
        stats.count === 0 ? 0 : Math.round(stats.totalScaled / stats.count) / 100;
      return {
        group,
        count: stats.count,
        total,
        average,
      };
    });
}

export function createReportApp(expectedKey: string) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  // Reject direct browser CORS preflight / Origin calls: service is internal-only
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.headers.origin) {
      res.status(403).json({
        error: {
          code: 'BROWSER_CALL_FORBIDDEN',
          message: 'Сервис отчетов принимает только внутренние запросы основного API',
        },
      });
      return;
    }
    next();
  });

  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', service: 'report-service' });
  });

  app.post('/summary', (req: Request, res: Response) => {
    const providedKey = req.header('x-internal-key');
    if (!expectedKey || providedKey !== expectedKey) {
      res.status(401).json({
        error: {
          code: 'INVALID_INTERNAL_KEY',
          message: 'Недействительный внутренний ключ сервиса отчетов',
        },
      });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Ожидается JSON-объект с полем facts',
        },
      });
      return;
    }

    const unknownKeys = Object.keys(body).filter((k) => k !== 'facts');
    if (unknownKeys.length > 0) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Неизвестные поля в теле запроса',
          fields: { body: `Недопустимые поля: ${unknownKeys.join(', ')}` },
        },
      });
      return;
    }

    const { facts } = body as { facts?: unknown };
    if (!Array.isArray(facts)) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Поле facts должно быть массивом',
          fields: { facts: 'Ожидается массив обезличенных фактов' },
        },
      });
      return;
    }

    if (facts.length > MAX_FACTS) {
      res.status(400).json({
        error: {
          code: 'LIMIT_EXCEEDED',
          message: `Превышен предел фактов (максимум ${MAX_FACTS})`,
          fields: { facts: `Передано ${facts.length}, максимум ${MAX_FACTS}` },
        },
      });
      return;
    }

    const validatedFacts: SummaryFact[] = [];
    for (let i = 0; i < facts.length; i += 1) {
      const item = facts[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Элемент facts[${i}] должен быть объектом`,
          },
        });
        return;
      }

      const keys = Object.keys(item);
      if (keys.some((k) => k !== 'group' && k !== 'value')) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Элемент facts[${i}] содержит лишние поля`,
          },
        });
        return;
      }

      const { group, value } = item as { group?: unknown; value?: unknown };
      if (typeof group !== 'string' || group.trim().length === 0 || group.length > 160) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Некорректное поле group в facts[${i}]`,
          },
        });
        return;
      }

      if (typeof value !== 'number' || !Number.isFinite(value)) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: `Поле value в facts[${i}] должно быть конечным числом`,
          },
        });
        return;
      }

      validatedFacts.push({ group: group.trim(), value });
    }

    const items = computeSummary(validatedFacts);
    res.status(200).json({ items, totalFacts: validatedFacts.length });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[report-service] error:', err.message);
    res.status(400).json({
      error: {
        code: 'BAD_REQUEST',
        message: 'Некорректный JSON-запрос к сервису отчетов',
      },
    });
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.REPORT_SERVICE_PORT ?? 4001);
  const internalKey =
    process.env.REPORT_SERVICE_KEY ?? 'studytrack-internal-report-key-2026';
  const app = createReportApp(internalKey);
  const server = app.listen(port, '127.0.0.1', () => {
    console.log(`[report-service] listening on http://127.0.0.1:${port}`);
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
