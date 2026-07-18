import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { resolveServiceMongoAuthority } from '@veyviz/shared';
import { readFileSync } from 'node:fs';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () =>
        resolveServiceMongoAuthority({
          serviceName: 'Legal',
          envPrefix: 'LEGAL',
          defaultDatabase: 'veyviz_legal',
          env: process.env,
          readFile: (filePath) => readFileSync(filePath, 'utf8'),
        }),
    }),
  ],
  exports: [MongooseModule],
})
export class MongoModule {}
