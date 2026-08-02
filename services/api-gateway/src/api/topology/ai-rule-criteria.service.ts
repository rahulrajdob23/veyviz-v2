import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';

@Injectable()
export class AiRuleCriteriaService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async list(
    tenantId: string,
    registryId: string,
    calibrationVersion?: number,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'ai-rule-criteria.list' },
        withInternalToken({
          tenantId,
          registryId,
          calibrationVersion,
        }),
      ),
    );
  }

  async activate(
    tenantId: string,
    registryId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'ai-rule-criteria.activate' },
        withInternalToken({ tenantId, registryId, body, actorId }),
      ),
    );
  }

  async activeForCalibration(
    tenantId: string,
    registryId: string,
    calibrationVersion: number,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'ai-rule-criteria.active-for-calibration' },
        withInternalToken({ tenantId, registryId, calibrationVersion }),
      ),
    );
  }
}
