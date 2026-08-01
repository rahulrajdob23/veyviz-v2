import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveServiceMongoAuthority } from '@veyviz/shared/dist/config/service-mongo';
import { readFileSync } from 'node:fs';
import {
  RedisPublisherAccessEntity,
  RedisPublisherAccessSchema,
} from '../models/redis-publisher-access.model';

export const REDIS_PUBLISHER_LIFECYCLE_DB = 'veyviz_redis_publisher_lifecycle';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () =>
        resolveServiceMongoAuthority({
          serviceName: 'Redis Publisher Lifecycle',
          envPrefix: 'REDIS_PUBLISHER_LIFECYCLE',
          defaultDatabase: REDIS_PUBLISHER_LIFECYCLE_DB,
          env: process.env,
          readFile: (filePath) => readFileSync(filePath, 'utf8'),
        }),
    }),
    MongooseModule.forFeature([
      { name: RedisPublisherAccessEntity.name, schema: RedisPublisherAccessSchema },
    ]),
  ],
  exports: [MongooseModule],
})
export class RedisPublisherMongoModule {}
