import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import type { InternalAuthContext } from '../../common/request-principal';

type ZonesCommandMessage = InternalMessage & {
  tenantId: string;
  id?: string;
  body?: Record<string, unknown>;
  actorId?:string;
  authContext?: InternalAuthContext;
};

type ZonesQueryMessage = InternalMessage & {
  tenantId: string;
  authContext?: InternalAuthContext;
};

@Injectable()
export class ZonesService {
  private readonly alertsClient: ClientProxy;

  constructor() {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  async list(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = getPrincipalIds(user);
    const payload: ZonesQueryMessage = withInternalToken({
      tenantId,
      authContext:
        principalIds.length > 0
          ? {
              principalType: user?.principalType ?? 'user',
              principalIds,
              permissionId: 'topology.zones.read',
              sourceIp: sourceIp?.trim() || undefined,
            }
          : undefined,
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'zones.list' }, payload),
    );
  }

  async upsert(body: Record<string, unknown>, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = getPrincipalIds(user);
    const payload: ZonesCommandMessage = withInternalToken({
      tenantId,
      body,
      actorId:user?.sub,
      authContext: principalIds.length ? {
        principalType: user?.principalType ?? 'user',
        principalIds,
        permissionId: 'topology.zones.write',
        sourceIp: sourceIp?.trim() || undefined,
      } : undefined,
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'zones.upsert' }, payload),
    );
  }

  async remove(id: string, tenantId: string, user?:RequestUser,sourceIp?:string) {
    const principalIds=getPrincipalIds(user);
    const payload: ZonesCommandMessage = withInternalToken({
      tenantId,
      id,
      actorId:user?.sub,
      authContext:user&&principalIds.length?{principalType:user.principalType??'user',principalIds,permissionId:'topology.zones.delete',sourceIp:sourceIp?.trim()||undefined}:undefined,
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'zones.delete' }, payload),
    );
  }
}
