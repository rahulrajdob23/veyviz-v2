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

type ZonesCommandMessage = InternalMessage & {
  tenantId: string;
  id?: string;
  body?: Record<string, unknown>;
};

type ZonesQueryMessage = InternalMessage & {
  tenantId: string;
  authContext?: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
  };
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
    const payload: ZonesQueryMessage = this.withInternalToken({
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
    }) as ZonesQueryMessage;
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'zones.list' }, payload),
    );
  }

  async upsert(body: Record<string, unknown>, tenantId: string) {
    const payload: ZonesCommandMessage = this.withInternalToken({
      tenantId,
      body,
    }) as ZonesCommandMessage;
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'zones.upsert' }, payload),
    );
  }

  async remove(id: string, tenantId: string) {
    const payload: ZonesCommandMessage = this.withInternalToken({
      tenantId,
      id,
    }) as ZonesCommandMessage;
    return firstValueFrom(
      this.alertsClient.send({ cmd: 'zones.delete' }, payload),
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
