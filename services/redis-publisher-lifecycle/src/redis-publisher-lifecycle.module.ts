import { Module } from '@nestjs/common';
import { RedisPublisherAccessDomainController } from './domain/redis-publisher-access.controller';
import { RedisPublisherHealthController } from './health/redis-publisher-health.controller';
import { RedisPublisherMongoModule } from './config/redis-publisher-mongo.module';
import { RedisPublisherAccessService } from './services/redis-publisher-access.service';
import { PolicyAuditClient } from './services/policy-audit.client';
import {MeasurementServiceClient} from './services/measurement-service-client';

@Module({
  imports: [RedisPublisherMongoModule],
  controllers: [RedisPublisherAccessDomainController, RedisPublisherHealthController],
  providers: [RedisPublisherAccessService, PolicyAuditClient,MeasurementServiceClient],
})
export class RedisPublisherLifecycleModule {}
