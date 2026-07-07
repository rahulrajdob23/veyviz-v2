import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';

type InternalPayload = {
  tenantId: string;
  internalToken?: string;
  [key: string]: unknown;
};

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
      this.topologyClient.send(
        { cmd: 'ai-rule-criteria.list' },
        this.withInternalToken({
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
      this.topologyClient.send(
        { cmd: 'ai-rule-criteria.activate' },
        this.withInternalToken({ tenantId, registryId, body, actorId }),
      ),
    );
  }

  async activeForCalibration(
    tenantId: string,
    registryId: string,
    calibrationVersion: number,
  ) {
    return firstValueFrom(
      this.topologyClient.send(
        { cmd: 'ai-rule-criteria.active-for-calibration' },
        this.withInternalToken({ tenantId, registryId, calibrationVersion }),
      ),
    );
  }

  private withInternalToken<T extends InternalPayload>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }
}
