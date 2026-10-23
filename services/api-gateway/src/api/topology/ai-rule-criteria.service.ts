import { BadRequestException, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';
import { AlertTypesService } from '../../services/alert-types.service';
import { selectAlertType } from './drawing-revisions.service';

@Injectable()
export class AiRuleCriteriaService {
  private readonly topologyClient: ClientProxy;

  constructor(private readonly alertTypes: AlertTypesService) {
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
    const key = body?.alertTypeKey;
    if (key !== undefined && (typeof key !== 'string' || !key.trim())) {
      throw new BadRequestException('alertTypeKey must be a non-empty string');
    }
    const alertType =
      typeof key === 'string'
        ? selectAlertType(await this.alertTypes.list(tenantId), key.trim())
        : undefined;
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'ai-rule-criteria.activate' },
        withInternalToken({ tenantId, registryId, body, actorId, alertType }),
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
