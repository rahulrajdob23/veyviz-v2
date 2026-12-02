import { BadRequestException, Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken } from '../auth/internal-auth';
import { RedisPublisherAccessService } from '../services/redis-publisher-access.service';
import {RedisMeasurementRouteRequestV1Schema} from '@veyviz/contracts/dist/redis-measurement-route-v1';
import {REDIS_ALERT_PUBLISHER_MAPPING_RESOLVE,RedisAlertPublisherMappingRequestV1Schema} from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';

type RedisPublisherMessage = {
  tenantId?: string;
  actorId?: string;
  publisherId?: string;
  body?: Record<string, unknown>;
  internalToken?: string;
  humanBearer?: string;
  humanBodyHash?: string;
};

@Controller()
export class RedisPublisherAccessDomainController {
  constructor(private readonly redisPublishers: RedisPublisherAccessService) {}

  @MessagePattern({cmd:REDIS_ALERT_PUBLISHER_MAPPING_RESOLVE})
  alertMapping(@Payload() raw:unknown){
    const request=RedisAlertPublisherMappingRequestV1Schema.parse(raw);requireInternalServiceToken(request,'redis alert publisher mapping');
    const {internalToken:_token,...scope}=request;return this.redisPublishers.resolveAlertMapping(scope);
  }

  @MessagePattern({cmd:'redis-publisher-access.alert-mapping.attach.v1'})
  attachAlertMapping(@Payload() payload:RedisPublisherMessage){
    requireInternalServiceToken(payload,'redis publisher lifecycle service');
    return this.redisPublishers.attachAlertAssociation(this.requireTenant(payload),this.requirePublisherId(payload),payload.body,payload.actorId,payload.humanBearer,payload.humanBodyHash);
  }

  @MessagePattern({cmd:'redis-publisher-access.measurement-route.resolve.v1'})
  measurementRoute(@Payload() raw:unknown){
    const request=RedisMeasurementRouteRequestV1Schema.parse(raw);requireInternalServiceToken(request,'redis measurement route');
    const {internalToken:_token,...scope}=request;return this.redisPublishers.resolveMeasurementRoute(scope);
  }

  @MessagePattern({ cmd: 'redis-publisher-access.list' })
  list(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.list(this.requireTenant(payload));
  }

  @MessagePattern({ cmd: 'redis-publisher-access.create' })
  create(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    if(payload.body?.alertServiceClientId!==undefined)return this.redisPublishers.create(
      this.requireTenant(payload),payload.body,payload.actorId,payload.humanBearer,payload.humanBodyHash);
    return this.redisPublishers.create(
      this.requireTenant(payload),
      payload.body ?? {},
      payload.actorId,
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.get' })
  get(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.get(this.requireTenant(payload), this.requirePublisherId(payload));
  }

  @MessagePattern({ cmd: 'redis-publisher-access.rotate-password' })
  rotatePassword(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.rotatePassword(
      this.requireTenant(payload),
      this.requirePublisherId(payload),
      payload.actorId,
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.revoke' })
  revoke(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.revoke(
      this.requireTenant(payload),
      this.requirePublisherId(payload),
      payload.actorId,
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.reactivate' })
  reactivate(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.reactivate(
      this.requireTenant(payload),
      this.requirePublisherId(payload),
      payload.actorId,
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.renew-expiry.v1' })
  renewExpiry(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.renewExpiry(
      this.requireTenant(payload), this.requirePublisherId(payload), payload.body,
      payload.actorId, payload.humanBearer, payload.humanBodyHash,
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.delete' })
  delete(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.delete(
      this.requireTenant(payload),
      this.requirePublisherId(payload),
      payload.actorId,
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.handoff' })
  handoff(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.getHandoffMetadata(
      this.requireTenant(payload),
      this.requirePublisherId(payload),
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.runtime-status' })
  runtimeStatus(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.getRuntimeStatus(this.requireTenant(payload), payload.publisherId);
  }

  @MessagePattern({ cmd: 'redis-publisher-access.canary' })
  canary(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.runCanary(
      this.requireTenant(payload),
      this.requirePublisherId(payload),
      payload.body ?? {},
    );
  }

  @MessagePattern({ cmd: 'redis-publisher-access.acl-fragment' })
  aclFragment(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.buildAclUsers(this.requireTenant(payload));
  }

  @MessagePattern({ cmd: 'redis-publisher-access.runtime-registry' })
  runtimeRegistry(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.buildRuntimeRegistry();
  }

  @MessagePattern({ cmd: 'redis-publisher-access.ca-certificate' })
  caCertificate(@Payload() payload: RedisPublisherMessage) {
    requireInternalServiceToken(payload, 'redis publisher lifecycle service');
    return this.redisPublishers.getCaCertificate(this.requireTenant(payload));
  }

  private requireTenant(payload: RedisPublisherMessage) {
    const tenantId = payload.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private requirePublisherId(payload: RedisPublisherMessage) {
    const publisherId = payload.publisherId?.trim();
    if (!publisherId) {
      throw new BadRequestException('publisherId is required');
    }
    return publisherId;
  }
}
