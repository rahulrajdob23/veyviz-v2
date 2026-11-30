import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { TOPOLOGY_IAM_REFERENCE_COMMAND, type IamPrincipalType } from '@veyviz/contracts';
import { firstValueFrom } from 'rxjs';

import { requireSharedInternalToken } from './internal-token';
import type { PermissionResolveContext } from '../domain/iam.service';

export type IamCameraReference = {
  id?: string;
  cameraId?: string;
  siteId?: string;
  zoneId?: string;
};

@Injectable()
export class TopologyCameraReferencesClient implements OnModuleDestroy {
  private client?: ClientProxy;

  async resolveContext(
    tenantId: string,
    principalType: IamPrincipalType,
    context: PermissionResolveContext,
    requestId?: string,
  ) {
    const response = await firstValueFrom(this.getClient().send(
      { cmd: TOPOLOGY_IAM_REFERENCE_COMMAND },
      { tenantId, principalType, ...(requestId ? { requestId } : {}), context: { siteId: context.siteId, zoneId: context.zoneId, cameraId: context.cameraId,
          ...(context.cameraRegistration ? { cameraRegistration: context.cameraRegistration } : {}),
          ...(context.zoneCreation ? { zoneCreation: context.zoneCreation } : {}),
          ...(context.siteUpsert === true ? { siteUpsert: true } : {}) },
        internalToken: requireSharedInternalToken('topology reference calls') },
    )) as { data: { siteId: string; zoneId?: string; cameraIds: string[]; siteUpsert?: true } | null };
    if (!response?.data) return [];
    const { siteId, zoneId, cameraIds, siteUpsert } = response.data;
    return (cameraIds.length ? cameraIds : [undefined]).map((cameraId) => ({
      siteId, zoneId, cameraId, sourceIp: context.sourceIp,
      ...(siteUpsert === true ? { siteUpsert: true as const } : {}),
    }));
  }

  async list(tenantId: string): Promise<IamCameraReference[]> {
    const response = (await firstValueFrom(
      this.getClient().send(
        { cmd: TOPOLOGY_IAM_REFERENCE_COMMAND },
        { tenantId, internalToken: requireSharedInternalToken('topology reference calls') },
      ),
    )) as { data?: unknown };
    return Array.isArray(response?.data) ? (response.data as IamCameraReference[]) : [];
  }

  toPermissionCameras(references: IamCameraReference[], principalType: IamPrincipalType) {
    return references.flatMap((camera) => {
      const ids = [camera.id, principalType === 'client' ? undefined : camera.cameraId]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value));
      return [...new Set(ids)].map((cameraId) => ({
        cameraId,
        siteId: camera.siteId?.trim() || undefined,
        zoneId: camera.zoneId?.trim() || undefined,
      }));
    });
  }

  async onModuleDestroy() {
    await this.client?.close();
  }

  private getClient() {
    this.client ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: process.env.TOPOLOGY_SERVICE_HOST?.trim() || 'topology-service',
        port: Number(process.env.TOPOLOGY_SERVICE_PORT?.trim() || 7001),
      },
    });
    return this.client;
  }
}
