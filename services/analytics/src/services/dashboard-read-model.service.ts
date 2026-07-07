import { Injectable } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, type Observable } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { InternalMessage } from '../domains/internal-auth';

export type DashboardAuthContext = {
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  permissionId: string;
  sourceIp?: string;
};

export type DashboardReadModelMessage = InternalMessage & {
  tenantId: string;
  authContext?: DashboardAuthContext;
};

@Injectable()
export class DashboardReadModelService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  getSnapshot(payload: DashboardReadModelMessage) {
    return firstValueFrom(this.topologyClient.send({ cmd: 'dashboard.snapshot' }, payload));
  }

  getHistory(payload: DashboardReadModelMessage) {
    return firstValueFrom(this.topologyClient.send({ cmd: 'dashboard.history' }, payload));
  }

  events(payload: DashboardReadModelMessage): Observable<unknown> {
    return this.topologyClient.send({ cmd: 'dashboard.events' }, payload);
  }
}
