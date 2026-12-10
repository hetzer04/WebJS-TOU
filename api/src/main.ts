import 'reflect-metadata';
import path from 'node:path';
import dotenv from 'dotenv';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  ExpressAdapter,
  NestExpressApplication,
} from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import express, { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/api-error';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

export function configureApp(app: INestApplication): void {
  app.use(express.json({ limit: '512kb' }));

  // Ограничение размера GraphQL-запроса (раздел 10.2 ТЗ)
  app.use('/graphql', (req: Request, res: Response, next: NextFunction) => {
    const queryStr = typeof req.body?.query === 'string' ? req.body.query : '';
    if (queryStr.length > 4096) {
      res.status(400).json({
        errors: [
          {
            message: 'Размер GraphQL-запроса превышает допустимый лимит (4096 символов)',
            extensions: { code: 'GRAPHQL_QUERY_TOO_LARGE', httpStatus: 400 },
          },
        ],
      });
      return;
    }
    next();
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const allowedOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim());

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  });

  app.enableShutdownHooks();
}

export function buildOpenApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('StudyTrack REST API')
    .setDescription(
      'Учет учебных заданий и результатов (ТЗ №06). Единый контракт ошибок { error: { code, message, fields } }.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}

async function bootstrap() {
  // Явный выбор Express-адаптера согласно разделам 2 и 3.1 ТЗ
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule,
    new ExpressAdapter(),
  );
  app.disable('x-powered-by');

  configureApp(app);

  const document = buildOpenApiDocument(app);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`[studytrack-api] listening on http://localhost:${port}`);
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('[studytrack-api] bootstrap failed:', err);
    process.exit(1);
  });
}
