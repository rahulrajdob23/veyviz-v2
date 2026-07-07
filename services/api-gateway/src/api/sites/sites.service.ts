import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';

type InternalMessage = {
  internalToken?: string;
};

type SitesCommandMessage = InternalMessage & {
  tenantId: string;
  id?: string;
  body?: Record<string, unknown>;
};

type SitesListMessage = InternalMessage & {
  tenantId: string;
  authContext?: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
  };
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

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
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

  async list(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = this.getPrincipalIds(user);
    const payload: SitesListMessage = this.withInternalToken({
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
      this.alertsClient.send({ cmd: 'sites.list' }, payload),
    );
  }

  async upsert(body: Record<string, unknown>, tenantId: string, id?: string) {
    const payload: SitesCommandMessage = this.withInternalToken({
      tenantId,
      id,
      body,
    }) as SitesCommandMessage;
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'sites.upsert' }, payload),
    );
  }

  async remove(id: string, tenantId: string) {
    const payload: SitesCommandMessage = this.withInternalToken({
      tenantId,
      id,
    }) as SitesCommandMessage;
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'sites.delete' }, payload),
    );
  }

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }
}
