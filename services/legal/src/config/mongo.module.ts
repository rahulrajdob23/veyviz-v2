import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { readFileSync } from 'node:fs';

const DEFAULT_LEGAL_MONGO_DB = 'veyviz_legal';
const DEFAULT_LEGAL_MONGO_URI = `mongodb://mongo:27017/${DEFAULT_LEGAL_MONGO_DB}`;

function clean(value: string | undefined | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function readFirstSecret(fileKeys: string[], valueKeys: string[]) {
  for (const key of fileKeys) {
    const filePath = clean(process.env[key]);
    if (!filePath) continue;
    const value = clean(readFileSync(filePath, 'utf8'));
    if (value) return value;
  }
  for (const key of valueKeys) {
    const value = clean(process.env[key]);
    if (value) return value;
  }
  return undefined;
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () => ({
        uri:
          readFirstSecret(
            ['LEGAL_MONGO_URI_FILE', 'MONGO_URI_FILE'],
            ['LEGAL_MONGO_URI', 'MONGO_URI'],
          ) ?? DEFAULT_LEGAL_MONGO_URI,
        dbName:
          clean(process.env.LEGAL_MONGO_DB) ??
          clean(process.env.MONGO_DB) ??
          DEFAULT_LEGAL_MONGO_DB,
      }),
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
