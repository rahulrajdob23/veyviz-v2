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
export class TopologySyncService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  getSnapshot(tenantId: string) {
    return firstValueFrom(
      this.topologyClient.send(
        { cmd: 'topology.sync.snapshot' },
        this.withInternalToken({ tenantId }),
      ),
    );
  }

  listChanges(
    tenantId: string,
    after?: string,
    limit?: number,
    entityTypes?: string[],
  ) {
    return firstValueFrom(
      this.topologyClient.send(
        { cmd: 'topology.sync.changes' },
        this.withInternalToken({ tenantId, after, limit, entityTypes }),
      ),
    );
  }

  private withInternalToken<T extends InternalPayload>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required for internal service calls.');
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }
}
