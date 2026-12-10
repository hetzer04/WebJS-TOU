import fs from 'node:fs';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import {
  ExpressAdapter,
  NestExpressApplication,
} from '@nestjs/platform-express';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AppModule } from '../app.module';
import { buildOpenApiDocument, configureApp } from '../main';

async function main() {
  let replSet: MongoMemoryReplSet | null = null;
  if (!process.env.MONGODB_URI) {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    process.env.MONGODB_URI = replSet.getUri('studytrack_openapi');
  }

  try {
    const app = await NestFactory.create<NestExpressApplication>(
      AppModule,
      new ExpressAdapter(),
      { logger: false },
    );
    configureApp(app);
    const doc = buildOpenApiDocument(app);

    const outPath = path.resolve(__dirname, '../../../docs/openapi.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(doc, null, 2), 'utf8');
    console.log(`[openapi] Saved OpenAPI specification to ${outPath}`);
    await app.close();
  } finally {
    if (replSet) {
      await replSet.stop();
    }
  }
}

main().catch((err) => {
  console.error('[openapi] failed:', err);
  process.exit(1);
});
