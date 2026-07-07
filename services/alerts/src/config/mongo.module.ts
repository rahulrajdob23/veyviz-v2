import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { resolveSecretEnvValue } from '@veyviz/shared';
import { readFileSync } from 'node:fs';

const DEFAULT_URI = 'mongodb://mongo:27017/veyviz';

export function resolveAlertsMongoDatabase(configService: ConfigService) {
  return (
    configService.get<string>('MONGO_DB') ??
    process.env.MONGO_DB ??
    configService.get<string>('MONGO_DATABASE') ??
    process.env.MONGO_DATABASE ??
    'veyviz'
  );
}

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const uri =
          resolveSecretEnvValue({
            env: {
              ...process.env,
              MONGO_URI:
                configService.get<string>('MONGO_URI') ?? process.env.MONGO_URI,
              MONGO_URI_FILE:
                configService.get<string>('MONGO_URI_FILE') ??
                process.env.MONGO_URI_FILE,
            },
            fileKeys: ['MONGO_URI_FILE'],
            valueKeys: ['MONGO_URI'],
            readFile: (filePath) => readFileSync(filePath, 'utf8'),
          }) || DEFAULT_URI;
        const dbName = resolveAlertsMongoDatabase(configService);

        return {
          uri,
          dbName,
        };
      },
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
