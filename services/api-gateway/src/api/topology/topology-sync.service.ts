import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';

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

  getSnapshot(tenantId: string, includeMeasurementConfig?: boolean) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'topology.sync.snapshot' },
        withInternalToken({ tenantId, ...(includeMeasurementConfig ? {includeMeasurementConfig:true} : {}) }),
      ),
    );
  }

  listChanges(
    tenantId: string,
    after?: string,
    limit?: number,
    entityTypes?: string[],
    includeMeasurementConfig?: boolean,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'topology.sync.changes' },
        withInternalToken({ tenantId, after, limit, entityTypes, ...(includeMeasurementConfig ? {includeMeasurementConfig:true} : {}) }),
      ),
    );
  }
}
