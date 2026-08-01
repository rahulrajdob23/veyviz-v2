import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all ~30 modules — about 9 MB resident per pod that this service never uses.
import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';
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
