import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const mongoUri =
  process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/studytrack?replicaSet=rs0';
process.env.MONGODB_URI = mongoUri;

const CategoryMongooseSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true },
    parentId: { type: mongoose.Schema.Types.ObjectId, default: null },
    archived: { type: Boolean, default: false },
    version: { type: Number, default: 1 },
  },
  { collection: 'categories', timestamps: true },
);

const CategoryModel =
  mongoose.models.Category || mongoose.model('Category', CategoryMongooseSchema);

async function main() {
  const prisma = new PrismaClient();
  await mongoose.connect(mongoUri);

  try {
    const [prismaRows, mongooseDocs] = await Promise.all([
      prisma.category.findMany({
        where: { archived: false },
        orderBy: { slug: 'asc' },
        take: 20,
      }),
      CategoryModel.find({ archived: false }).sort({ slug: 1 }).limit(20).lean(),
    ]);

    const normalizedPrisma = prismaRows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      parentId: r.parentId ?? null,
      version: r.version,
    }));

    const normalizedMongoose = mongooseDocs.map((d) => ({
      id: String(d._id),
      name: d.name,
      slug: d.slug,
      parentId: d.parentId ? String(d.parentId) : null,
      version: d.version,
    }));

    console.log('=== Чтение через Prisma (коллекция categories) ===');
    console.table(normalizedPrisma);

    console.log('=== Чтение через Mongoose (коллекция categories) ===');
    console.table(normalizedMongoose);

    const match = JSON.stringify(normalizedPrisma) === JSON.stringify(normalizedMongoose);
    console.log(`Совпадение результатов Prisma и Mongoose: ${match ? 'ДА' : 'НЕТ'}`);
    if (!match) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[prisma-read] Ошибка:', err);
  process.exit(1);
});
