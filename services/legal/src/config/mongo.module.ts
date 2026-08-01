import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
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
