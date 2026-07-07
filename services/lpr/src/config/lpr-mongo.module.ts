import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { readFileSync } from 'node:fs';

const DEFAULT_LPR_MONGO_URI = 'mongodb://mongo:27017/veyviz_lpr';
const DEFAULT_LPR_MONGO_DB = 'veyviz_lpr';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const uri =
          readFirstSecretEnv(
            [
              configService.get<string>('LPR_MONGO_URI_FILE'),
              process.env.LPR_MONGO_URI_FILE,
              configService.get<string>('MONGO_URI_FILE'),
              process.env.MONGO_URI_FILE,
            ],
            [
              configService.get<string>('LPR_MONGO_URI'),
              process.env.LPR_MONGO_URI,
              configService.get<string>('MONGO_URI'),
              process.env.MONGO_URI,
            ],
          ) || DEFAULT_LPR_MONGO_URI;

        const dbName =
          configService.get<string>('LPR_MONGO_DB') ??
          process.env.LPR_MONGO_DB ??
          configService.get<string>('MONGO_DB') ??
          process.env.MONGO_DB ??
          DEFAULT_LPR_MONGO_DB;

        return {
          uri,
          dbName,
        };
      },
    }),
  ],
  exports: [MongooseModule],
})
export class LprMongoModule {}

function readFirstSecretEnv(
  fileCandidates: Array<string | undefined>,
  valueCandidates: Array<string | undefined>,
) {
  for (const filePath of fileCandidates) {
    const normalized = filePath?.trim();
    if (!normalized) continue;
    const value = readFileSync(normalized, 'utf8').trim();
    if (value) return value;
  }
  for (const value of valueCandidates) {
    const normalized = value?.trim();
    if (normalized) return normalized;
  }
  return undefined;
}
