import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { resolveServiceMongoAuthority } from '@veyviz/shared';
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
