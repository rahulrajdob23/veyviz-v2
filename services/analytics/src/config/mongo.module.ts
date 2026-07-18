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
          serviceName: 'Analytics',
          envPrefix: 'ANALYTICS',
          defaultDatabase: 'veyviz_prod_analytics',
          env: process.env,
          getConfig: (key) => configService.get<string>(key),
          readFile: (filePath) => readFileSync(filePath, 'utf8'),
        }),
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
