import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
  Optional,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, TimeoutError } from 'rxjs';
import { createHash } from 'node:crypto';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import {
  recordApiGatewayDownstreamCommandFailure,
  recordProviderCanaryFailure,
} from '../../common/production-observability';
import type { InternalMessage } from '../../common/internal-payload';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import { RedisAlertPublisherAuthorizationIntentV1Schema, RedisAlertPublisherAuthorizationResultV1Schema, RedisAlertPublisherAttachV1Schema, REDIS_ALERT_PUBLISHER_AUTHORIZATION_PERMISSION, type RedisPublisherRenewExpiryV1 } from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';
import { RedisAlertPublisherCreateBodyV1Schema } from '@veyviz/shared/dist/domain/redis-publisher-input';

type RedisPublisherCommandMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  publisherId?: string;
  body?: Record<string, unknown>;
};

const RENEW_EXPIRY_TIMEOUT_MS = 10_000;

@Injectable()
export class RedisPublishersService implements OnModuleDestroy {
  private readonly lifecycleClient: ClientProxy;

  constructor(@Optional() private readonly permissions?:PermissionsResolverService) {
    this.lifecycleClient = createInternalTcpClient({
      hostEnvKeys: [
        'REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST',
        'REDIS_PUBLISHER_LIFECYCLE_HOST',
      ],
      portEnvKeys: [
        'REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT',
        'REDIS_PUBLISHER_LIFECYCLE_PORT',
      ],
      defaultHost: 'redis-publisher-lifecycle-service',
      defaultPort: 7013,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.lifecycleClient.close();
  }

  list(tenantId: string) {
    return this.sendLifecycle(
      'redis-publisher-access.list',
      this.withInternalToken({ tenantId }) as RedisPublisherCommandMessage,
    );
  }

  async mappingAuthorization(raw:unknown,tenantId:string,user?:RequestUser){
    const intent=RedisAlertPublisherAuthorizationIntentV1Schema.parse(raw);
    if(!user?.sub?.trim()||user.principalType!=='user'||user.tenantId!==tenantId||intent.tenantId!==tenantId||!this.permissions)
      throw new UnauthorizedException('Human authorization unavailable');
    if (intent.operation === 'renew-expiry' && !user.roles?.includes('admin')) {
      throw new ForbiddenException('Human authorization unavailable');
    }
    const permissions=await this.permissions.resolvePermissions(tenantId,'user',user.sub);
    if(!Array.isArray(permissions)||!permissions.every(x=>typeof x==='string')||!permissions.includes(REDIS_ALERT_PUBLISHER_AUTHORIZATION_PERMISSION))
      throw new ForbiddenException('Human authorization unavailable');
    return RedisAlertPublisherAuthorizationResultV1Schema.parse({version:1,intent,principalType:'user',actorId:user.sub,
      permission:REDIS_ALERT_PUBLISHER_AUTHORIZATION_PERMISSION,authorizedAt:new Date().toISOString(),disposition:'mapping_only',runtimeAvailable:false});
  }

  create(tenantId: string, body: Record<string, unknown>, actorId?: string, bearer?:string) {
    if(body.alertServiceClientId!==undefined)return this.sendMappedLifecycle('redis-publisher-access.create', {tenantId,actorId,body:RedisAlertPublisherCreateBodyV1Schema.parse(body)},bearer);
    return this.sendLifecycle(
      'redis-publisher-access.create',
      this.withInternalToken({
        tenantId,
        actorId,
        body,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  attachAlertMapping(tenantId:string,publisherId:string,body:Record<string,unknown>,actorId:string,bearer:string){
    return this.sendMappedLifecycle('redis-publisher-access.alert-mapping.attach.v1',{tenantId,publisherId,actorId,body:RedisAlertPublisherAttachV1Schema.parse(body)},bearer);
  }

  private async sendMappedLifecycle<T>(cmd:string,payload:RedisPublisherCommandMessage,bearer?:string):Promise<T>{
    if(!bearer)throw new UnauthorizedException('Human authorization unavailable');
    const client=this.createHumanLifecycleClient();
    const humanBodyHash=createHash('sha256').update(JSON.stringify(payload.body)).digest('hex');
    try{return await firstValueFrom(client.send<T>({cmd},this.withInternalToken({...payload,humanBearer:bearer,humanBodyHash})));}
    catch{throw new ServiceUnavailableException('Human authorization unavailable');}
    finally{await client.close();}
  }

  private createHumanLifecycleClient() {
    return createInternalTcpClient({
      hostEnvKeys: ['REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST', 'REDIS_PUBLISHER_LIFECYCLE_HOST'],
      portEnvKeys: ['REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT', 'REDIS_PUBLISHER_LIFECYCLE_PORT'],
      defaultHost: 'redis-publisher-lifecycle-service', defaultPort: 7013, tlsRequired: true,
    });
  }

  get(tenantId: string, publisherId: string) {
    return this.sendLifecycle(
      'redis-publisher-access.get',
      this.withInternalToken({
        tenantId,
        publisherId,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  rotatePassword(tenantId: string, publisherId: string, actorId?: string) {
    return this.sendLifecycle(
      'redis-publisher-access.rotate-password',
      this.withInternalToken({
        tenantId,
        publisherId,
        actorId,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  revoke(tenantId: string, publisherId: string, actorId?: string) {
    return this.sendLifecycle(
      'redis-publisher-access.revoke',
      this.withInternalToken({
        tenantId,
        publisherId,
        actorId,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  reactivate(tenantId: string, publisherId: string, actorId?: string) {
    return this.sendLifecycle(
      'redis-publisher-access.reactivate',
      this.withInternalToken({
        tenantId,
        publisherId,
        actorId,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  async renewExpiry(
    tenantId: string, publisherId: string, body: RedisPublisherRenewExpiryV1,
    actorId: string, bearer: string,
  ) {
    const payload = this.withInternalToken({
      tenantId, publisherId, actorId, body, humanBearer: bearer,
      humanBodyHash: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
    });
    const client = this.createHumanLifecycleClient();
    try {
      return await firstValueFrom(client.send({ cmd: 'redis-publisher-access.renew-expiry.v1' }, payload)
        .pipe(timeout({ first: RENEW_EXPIRY_TIMEOUT_MS })));
    } catch (error) {
      if (error instanceof TimeoutError) {
        throw new ServiceUnavailableException('Redis publisher renewal timed out');
      }
      if (this.extractRpcStatusCode(error) === 503) {
        throw new ServiceUnavailableException(this.extractRpcErrorMessage(error) ?? 'Redis publisher renewal unavailable');
      }
      this.mapRpcError(error);
    } finally {
      await client.close();
    }
  }

  delete(tenantId: string, publisherId: string, actorId?: string) {
    return this.sendLifecycle(
      'redis-publisher-access.delete',
      this.withInternalToken({
        tenantId,
        publisherId,
        actorId,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  handoff(tenantId: string, publisherId: string) {
    return this.sendLifecycle(
      'redis-publisher-access.handoff',
      this.withInternalToken({
        tenantId,
        publisherId,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  runtimeStatus(tenantId: string, publisherId?: string) {
    return this.sendLifecycle(
      'redis-publisher-access.runtime-status',
      this.withInternalToken({
        tenantId,
        publisherId,
      }) satisfies RedisPublisherCommandMessage,
    );
  }

  canary(
    tenantId: string,
    publisherId: string,
    body: Record<string, unknown> = {},
  ) {
    return this.sendLifecycle(
      'redis-publisher-access.canary',
      this.withInternalToken({
        tenantId,
        publisherId,
        body,
      }) satisfies RedisPublisherCommandMessage,
    ).catch((error) => {
      recordProviderCanaryFailure({
        provider: 'redis_publisher',
        surface: 'redis-publisher-access.canary',
        error,
      });
      throw error;
    });
  }

  aclFragment(tenantId: string) {
    return this.sendLifecycle(
      'redis-publisher-access.acl-fragment',
      this.withInternalToken({ tenantId }) as RedisPublisherCommandMessage,
    );
  }

  caCertificate(tenantId: string) {
    return this.sendLifecycle(
      'redis-publisher-access.ca-certificate',
      this.withInternalToken({ tenantId }) as RedisPublisherCommandMessage,
    );
  }

  private withInternalToken<T extends Record<string, unknown>>(
    payload: T,
  ): T & { internalToken: string } {
    const token = requireOwnerInternalToken(
      'Redis Publisher Lifecycle',
      'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN',
      'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN_FILE',
    );
    return {
      ...payload,
      internalToken: token,
    };
  }

  private async sendLifecycle<TResponse>(
    cmd: string,
    payload: RedisPublisherCommandMessage,
  ): Promise<TResponse> {
    try {
      return await firstValueFrom(
        this.lifecycleClient.send<TResponse>({ cmd }, payload),
      );
    } catch (error) {
      recordApiGatewayDownstreamCommandFailure({
        service: 'redis-publisher-lifecycle',
        command: cmd,
        error,
      });
      this.mapRpcError(error);
    }
  }

  private extractRpcErrorMessage(error: unknown): string | undefined {
    if (typeof error === 'string' && error.trim()) {
      return error.trim();
    }
    if (!error || typeof error !== 'object') return undefined;
    const directMessage = (error as { message?: unknown }).message;
    if (typeof directMessage === 'string' && directMessage.trim()) {
      return directMessage.trim();
    }
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const message = (response as { message?: unknown }).message;
      if (typeof message === 'string' && message.trim()) {
        return message.trim();
      }
    }
    return undefined;
  }

  private extractRpcStatusCode(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === 'number') return statusCode;
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const responseStatus = (response as { statusCode?: unknown }).statusCode;
      if (typeof responseStatus === 'number') return responseStatus;
    }
    return undefined;
  }

  private mapRpcError(error: unknown): never {
    const statusCode = this.extractRpcStatusCode(error);
    const message = this.extractRpcErrorMessage(error);
    if (statusCode === 400) {
      throw new BadRequestException(message ?? 'invalid request');
    }
    if (statusCode === 401) {
      throw new UnauthorizedException(message ?? 'unauthorized');
    }
    if (statusCode === 403) {
      throw new ForbiddenException(message ?? 'forbidden');
    }
    if (statusCode === 404) {
      throw new NotFoundException(message ?? 'not found');
    }
    if (statusCode === 409) {
      throw new ConflictException(message ?? 'conflict');
    }
    if (message && /already exists|duplicate/i.test(message)) {
      throw new ConflictException(message);
    }
    if (
      message &&
      /connection closed|connection refused|socket hang up|econnreset/i.test(
        message,
      )
    ) {
      throw new ServiceUnavailableException(
        'Redis publisher lifecycle service is temporarily unavailable',
      );
    }
    if (message && /invalid|required|unsupported|not found/i.test(message)) {
      throw new BadRequestException(message);
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(message ?? 'internal service call failed');
  }
}
