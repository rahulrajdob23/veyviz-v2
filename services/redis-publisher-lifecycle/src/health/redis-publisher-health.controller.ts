import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { HEALTH_LIVE_COMMAND, HEALTH_READY_COMMAND, HEALTH_DEEP_COMMAND } from '@veyviz/contracts';

@Controller()
export class RedisPublisherHealthController {
  constructor(@InjectConnection() private readonly connection: Pick<Connection, 'readyState'>) {}

  @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
  live() {
    return this.response('live', true);
  }

  @MessagePattern({ cmd: HEALTH_READY_COMMAND })
  ready() {
    return this.response('ready', this.connection.readyState === 1);
  }

  @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
  deep() {
    return this.response('deep', this.connection.readyState === 1);
  }

  private response(kind: 'live' | 'ready' | 'deep', healthy: boolean) {
    return {
      schemaVersion: 'v1',
      serviceId: 'redis-publisher-lifecycle',
      kind,
      status: healthy ? 'pass' : 'fail',
      checkedAt: new Date().toISOString(),
      durationMs: 0,
      tenantSafety: {
        probeMode: kind === 'live' ? 'none' : 'metadata-only',
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
        crossTenantVisibilityClaimed: false,
      },
      externalContractSafety: {
        externalContractsChanged: false,
        serviceClientSecretsExposed: false,
        redisCredentialsExposed: false,
        mtlsMaterialExposed: false,
        internalTokensExposed: false,
      },
      checks: [
        {
          name: 'redis-publisher-lifecycle.mongo',
          status: healthy ? 'pass' : 'fail',
          criticality: 'required',
          reasonCode: healthy ? 'mongo-connected' : 'mongo-not-connected',
          metadata: { dependency: 'service-owned-mongo', mode: 'metadata-only' },
        },
      ],
    };
  }
}
