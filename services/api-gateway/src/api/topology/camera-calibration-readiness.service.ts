import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';

@Injectable()
export class CameraCalibrationReadinessService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  ingest(tenantId: string, body: Record<string, unknown>) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'camera-calibration-readiness.ingest' },
        withInternalToken({ tenantId, body }),
      ),
    );
  }

  get(tenantId: string, registryId: string) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'camera-calibration-readiness.get' },
        withInternalToken({ tenantId, registryId }),
      ),
    );
  }
}
