import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';

type InternalMessage = {
  internalToken?: string;
};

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

  list(tenantId: string, cameraId: string) {
    const payload: PolygonListMessage = this.withInternalToken({
      tenantId,
      cameraId,
    });
    return this.alertsClient.send({ cmd: 'polygons.list' }, payload);
  }

  replace(tenantId: string, cameraId: string, rois: unknown[]) {
    const payload: PolygonReplaceMessage = this.withInternalToken({
      tenantId,
      cameraId,
      rois,
    });
    return this.alertsClient.send({ cmd: 'polygons.replace' }, payload);
  }

  saveOne(tenantId: string, cameraId: string, body: Record<string, unknown>) {
    const payload: PolygonUpsertMessage = this.withInternalToken({
      tenantId,
      cameraId,
      payload: body,
    });
    return this.alertsClient.send({ cmd: 'polygons.upsert' }, payload);
  }

  remove(tenantId: string, cameraId: string, id?: string) {
    const payload: PolygonDeleteMessage = this.withInternalToken({
      tenantId,
      cameraId,
      id,
    });
    return this.alertsClient.send({ cmd: 'polygons.delete' }, payload);
  }
}
