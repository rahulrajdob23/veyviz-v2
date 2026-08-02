import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { withInternalToken } from '../../common/internal-payload';
import type { InternalMessage } from '../../common/internal-payload';

type PolygonListMessage = InternalMessage & {
  tenantId: string;
  cameraId: string;
};

type PolygonUpsertMessage = InternalMessage & {
  tenantId: string;
  cameraId: string;
  payload: Record<string, unknown>;
};

type PolygonDeleteMessage = InternalMessage & {
  tenantId: string;
  cameraId: string;
  id?: string;
};

type PolygonReplaceMessage = InternalMessage & {
  tenantId: string;
  cameraId: string;
  rois: unknown[];
};

@Injectable()
export class PolygonsService {
  private readonly alertsClient: ClientProxy;

  constructor() {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  list(tenantId: string, cameraId: string) {
    const payload: PolygonListMessage = withInternalToken({
      tenantId,
      cameraId,
    });
    return this.alertsClient.send<unknown>({ cmd: 'polygons.list' }, payload);
  }

  replace(tenantId: string, cameraId: string, rois: unknown[]) {
    const payload: PolygonReplaceMessage = withInternalToken({
      tenantId,
      cameraId,
      rois,
    });
    return this.alertsClient.send<unknown>(
      { cmd: 'polygons.replace' },
      payload,
    );
  }

  saveOne(tenantId: string, cameraId: string, body: Record<string, unknown>) {
    const payload: PolygonUpsertMessage = withInternalToken({
      tenantId,
      cameraId,
      payload: body,
    });
    return this.alertsClient.send<unknown>({ cmd: 'polygons.upsert' }, payload);
  }

  remove(tenantId: string, cameraId: string, id?: string) {
    const payload: PolygonDeleteMessage = withInternalToken({
      tenantId,
      cameraId,
      id,
    });
    return this.alertsClient.send<unknown>({ cmd: 'polygons.delete' }, payload);
  }
}
