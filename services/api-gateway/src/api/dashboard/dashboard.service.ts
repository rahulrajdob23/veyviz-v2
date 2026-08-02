import { Injectable, MessageEvent } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { map } from 'rxjs/operators';
import type { RequestUser } from '../../auth/types';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import type { InternalAuthContext } from '../../common/request-principal';

type DashboardMessage = InternalMessage & {
  tenantId: string;
  authContext?: InternalAuthContext;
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

  async getSnapshot(tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principalIds = getPrincipalIds(user);
    const data = await firstValueFrom(
      this.dashboardClient.send<unknown>(
        { cmd: 'dashboard.snapshot' },
        withInternalToken({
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
    const principalIds = getPrincipalIds(user);
    const data = await firstValueFrom(
      this.dashboardClient.send<unknown>(
        { cmd: 'dashboard.history' },
        withInternalToken({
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
    const principalIds = getPrincipalIds(user);
    const payload: DashboardMessage = withInternalToken({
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
}
