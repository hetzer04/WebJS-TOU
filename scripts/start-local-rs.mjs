import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const dbPath = path.join(rootDir, '.data', 'mongo-rs');
fs.mkdirSync(dbPath, { recursive: true });

const mmsPath = pathToFileURL(
  path.join(rootDir, 'api', 'node_modules', 'mongodb-memory-server', 'index.js'),
).href;
const { MongoMemoryReplSet } = await import(mmsPath);

const port = Number(process.env.MONGO_PORT ?? 27017);

const replSet = await MongoMemoryReplSet.create({
  replSet: {
    name: 'rs0',
    count: 1,
    storageEngine: 'wiredTiger',
  },
  instanceOpts: [
    {
      port,
      ip: '127.0.0.1',
      dbPath,
      storageEngine: 'wiredTiger',
    },
  ],
});

console.log(
  `[mongo-rs0] Persistent 1-node WiredTiger Replica Set running at ${replSet.getUri('studytrack')}`,
);
console.log(`[mongo-rs0] Data directory: ${dbPath}`);

const shutdown = async () => {
  console.log('\n[mongo-rs0] Stopping replica set...');
  await replSet.stop({ doCleanup: false });
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
