import { Injectable, MessageEvent } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { map } from 'rxjs/operators';
import type { RequestUser } from '../../auth/types';

type InternalMessage = {
  internalToken?: string;
};

type DashboardMessage = InternalMessage & {
  tenantId: string;
  authContext?: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
  };
};

@Injectable()
export class DashboardService {
  private readonly dashboardClient: ClientProxy;

  constructor() {
    this.dashboardClient = createInternalTcpClient({
      hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
      portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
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

  async getSnapshot(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = this.getPrincipalIds(user);
    const data = await firstValueFrom(
      this.dashboardClient.send(
        { cmd: 'dashboard.snapshot' },
        this.withInternalToken({
          tenantId,
          authContext:
            principalIds.length > 0
              ? {
                  principalType: user?.principalType ?? 'user',
                  principalIds,
                  permissionId: 'dashboard.snapshots.read',
                  sourceIp: sourceIp?.trim() || undefined,
                }
              : undefined,
        }),
      ),
    );
    return { data };
  }

  async getHistory(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = this.getPrincipalIds(user);
    const data = await firstValueFrom(
      this.dashboardClient.send(
        { cmd: 'dashboard.history' },
        this.withInternalToken({
          tenantId,
          authContext:
            principalIds.length > 0
              ? {
                  principalType: user?.principalType ?? 'user',
                  principalIds,
                  permissionId: 'dashboard.history.read',
                  sourceIp: sourceIp?.trim() || undefined,
                }
              : undefined,
        }),
      ),
    );
    return { data };
  }

  snapshotStream(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = this.getPrincipalIds(user);
    const payload: DashboardMessage = this.withInternalToken({
      tenantId,
      authContext:
        principalIds.length > 0
          ? {
              principalType: user?.principalType ?? 'user',
              principalIds,
              permissionId: 'dashboard.events.read',
              sourceIp: sourceIp?.trim() || undefined,
            }
          : undefined,
    });
    return this.dashboardClient
      .send({ cmd: 'dashboard.events' }, payload)
      .pipe(map((snapshot) => ({ data: snapshot }) as MessageEvent));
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
