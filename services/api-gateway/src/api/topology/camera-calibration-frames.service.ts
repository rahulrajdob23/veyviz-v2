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
      this.topologyClient.send(
        { cmd: 'camera-calibration-frame.create' },
        this.withInternalToken({ tenantId, registryId, body, actorId }),
      ),
    );
  }

  get(tenantId: string, registryId: string, frameId?: string) {
    return firstValueFrom(
      this.topologyClient.send(
        { cmd: 'camera-calibration-frame.get' },
        this.withInternalToken({ tenantId, registryId, frameId }),
      ),
    );
  }

  image(tenantId: string, registryId: string, frameId?: string) {
    return firstValueFrom(
      this.topologyClient.send(
        { cmd: 'camera-calibration-frame.image' },
        this.withInternalToken({ tenantId, registryId, frameId }),
      ),
    );
  }

  private withInternalToken<T extends InternalPayload>(payload: T) {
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
}
