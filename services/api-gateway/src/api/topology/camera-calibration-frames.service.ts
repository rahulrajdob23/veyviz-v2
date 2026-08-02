import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';

@Injectable()
export class CameraCalibrationFramesService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  create(
    tenantId: string,
    registryId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'camera-calibration-frame.create' },
        withInternalToken({ tenantId, registryId, body, actorId }),
      ),
    );
  }

  get(tenantId: string, registryId: string, frameId?: string) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'camera-calibration-frame.get' },
        withInternalToken({ tenantId, registryId, frameId }),
      ),
    );
  }

  image(tenantId: string, registryId: string, frameId?: string) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'camera-calibration-frame.image' },
        withInternalToken({ tenantId, registryId, frameId }),
      ),
    );
  }
}
