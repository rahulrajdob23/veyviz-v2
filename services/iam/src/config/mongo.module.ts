import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { resolveServiceMongoAuthority } from '@veyviz/shared';
import { readFileSync } from 'node:fs';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        resolveServiceMongoAuthority({
          serviceName: 'IAM',
          envPrefix: 'IAM',
          defaultDatabase: 'veyviz_iam',
          env: process.env,
          getConfig: (key) => configService.get<string>(key),
          readFile: (path) => readFileSync(path, 'utf8'),
        }),
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
