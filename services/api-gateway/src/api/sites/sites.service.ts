import { ForbiddenException, Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import type { InternalAuthContext } from '../../common/request-principal';
import type { SiteOperatorFactConfigurationInput } from '@veyviz/contracts/dist/operator-facts';
import type { FloorIdentityCreateBody } from '@veyviz/contracts/dist/floor-identity-v1';

type SitesCommandMessage = InternalMessage & {
  tenantId: string;
  id?: string;
  siteId?: string;
  body?: Record<string, unknown>;
  authContext?: InternalAuthContext;
  actor?: {
    id: string;
    tenantId: string;
    principalType: 'user' | 'client' | 'device';
  };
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
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'sites.list' }, payload),
    );
  }

  async upsert(
    body: Record<string, unknown>,
    tenantId: string,
    id?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const actor = user?.sub?.trim()
      ? {
          id: user.sub.trim(),
          tenantId: user.tenantId,
          principalType: user.principalType ?? ('user' as const),
        }
      : undefined;
    if (
      body.reportingTime !== undefined &&
      (!actor || actor.tenantId !== tenantId || actor.principalType !== 'user')
    ) {
      throw new ForbiddenException(
        'Reporting time requires an authenticated user in this tenant',
      );
    }
    const payload: SitesCommandMessage = withInternalToken({
      tenantId,
      id,
      body,
      actor,
      ...(body.reportingTime !== undefined
        ? {
            authContext: {
              principalType: 'user' as const,
              principalIds: getPrincipalIds(user),
              permissionId: 'topology.sites.write',
              sourceIp: sourceIp?.trim() || undefined,
            },
          }
        : {}),
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'sites.upsert' }, payload),
    );
  }

  private operatorFactEnvelope(
    siteId: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    deniedMessage = 'People-counting setup requires an authenticated administrator in this tenant',
    permissionId: 'topology.sites.read' | 'topology.sites.write' = 'topology.sites.write',
  ) {
    const actor = user?.sub?.trim()
      ? {
          id: user.sub.trim(),
          tenantId: user.tenantId,
          principalType: user.principalType ?? ('user' as const),
        }
      : undefined;
    const principalIds = getPrincipalIds(user);
    if (
      !siteId.trim() ||
      !actor ||
      actor.tenantId !== tenantId ||
      actor.principalType !== 'user' ||
      !principalIds.includes(actor.id)
    ) {
      throw new ForbiddenException(
        deniedMessage,
      );
    }
    return withInternalToken({
      tenantId,
      siteId,
      actor: { ...actor, principalType: 'user' as const },
      authContext: {
        principalType: 'user' as const,
        principalIds,
        permissionId,
        sourceIp: sourceIp?.trim() || undefined,
      },
    });
  }

  async readFloors(siteId: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = this.operatorFactEnvelope(siteId, tenantId, user, sourceIp, 'Floor access requires an authenticated user in this tenant', 'topology.sites.read');
    return firstValueFrom(this.alertsClient.send<unknown>({ cmd: 'topology.floors.read.v1' }, payload));
  }

  async createFloor(siteId: string, body: FloorIdentityCreateBody, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = { ...this.operatorFactEnvelope(siteId, tenantId, user, sourceIp, 'Floor configuration requires an authenticated administrator in this tenant'), body };
    return firstValueFrom(this.alertsClient.send<unknown>({ cmd: 'topology.floors.create.v1' }, payload));
  }

  async getOperatorFacts(
    siteId: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const payload = this.operatorFactEnvelope(siteId, tenantId, user, sourceIp);
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: 'topology.operator_facts.configuration.admin.get' },
        payload,
      ),
    );
  }

  async saveOperatorFacts(
    siteId: string,
    body: SiteOperatorFactConfigurationInput,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const payload = {
      ...this.operatorFactEnvelope(siteId, tenantId, user, sourceIp),
      body,
    };
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: 'topology.operator_facts.configuration.admin.save' },
        payload,
      ),
    );
  }

  async remove(id: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    if (!user?.sub?.trim() || user.tenantId !== tenantId || (user.principalType ?? 'user') !== 'user')
      throw new ForbiddenException('Site archive requires an authenticated user in this tenant');
    const payload: SitesCommandMessage = withInternalToken({
      tenantId,
      id,
      actor: { id: user.sub.trim(), tenantId, principalType: 'user' },
      authContext: { principalType: 'user', principalIds: getPrincipalIds(user), permissionId: 'topology.sites.delete', sourceIp: sourceIp?.trim() || undefined },
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>({ cmd: 'sites.delete' }, payload),
    );
  }
}
