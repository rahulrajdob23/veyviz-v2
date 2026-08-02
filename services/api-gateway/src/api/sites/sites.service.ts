import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import type { InternalAuthContext } from '../../common/request-principal';

type SitesCommandMessage = InternalMessage & {
  tenantId: string;
  id?: string;
  body?: Record<string, unknown>;
};

type SitesListMessage = InternalMessage & {
  tenantId: string;
  authContext?: InternalAuthContext;
};

@Injectable()
export class SitesService {
  private readonly alertsClient: ClientProxy;

  constructor() {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  async list(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = getPrincipalIds(user);
    const payload: SitesListMessage = withInternalToken({
      tenantId,
      authContext:
        principalIds.length > 0
          ? {
              principalType: user?.principalType ?? 'user',
              principalIds,
              permissionId: 'topology.sites.read',
              sourceIp: sourceIp?.trim() || undefined,
            }
          : undefined,
    }) as SitesListMessage;
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'sites.list' }, payload),
    );
  }

  async upsert(body: Record<string, unknown>, tenantId: string, id?: string) {
    const payload: SitesCommandMessage = withInternalToken({
      tenantId,
      id,
      body,
    }) as SitesCommandMessage;
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'sites.upsert' }, payload),
    );
  }

  async remove(id: string, tenantId: string) {
    const payload: SitesCommandMessage = withInternalToken({
      tenantId,
      id,
    }) as SitesCommandMessage;
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'sites.delete' }, payload),
    );
  }
}
