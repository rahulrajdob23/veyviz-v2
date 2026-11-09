import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { existsSync, readFileSync } from 'node:fs';

type CameraCandidate = { cameraId: string; siteId?: string; zoneId?: string };

@Injectable()
export class IamAuthorizationClient implements OnModuleDestroy {
  private client?: ClientProxy;

  async hasSiteWritePermission(input: {
    tenantId: string;
    siteId: string;
    siteUpsert?: true;
    principalIds: string[];
    sourceIp?: string;
    requestId?: string;
  }): Promise<boolean> {
    return this.hasSitePermission({ ...input, principalType: 'user' }, 'topology.sites.write');
  }

  async hasSiteReadPermission(input: {
    tenantId: string;
    siteId: string;
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    sourceIp?: string;
    requestId?: string;
  }): Promise<boolean> {
    return this.hasSitePermission(input, 'topology.sites.read');
  }

  async hasSiteArchivePermission(input: { tenantId: string; siteId: string; principalIds: string[]; sourceIp?: string; requestId?: string }): Promise<boolean> {
    return this.hasSitePermission({ ...input, principalType: 'user' }, 'topology.sites.delete');
  }

  async hasAgentWritePermission(input: {tenantId:string;siteId:string;principalIds:string[];sourceIp?:string;requestId?:string}):Promise<boolean> {
    return this.hasSitePermission({...input,principalType:'user'},'topology.agents.write');
  }

  async hasAgentDeletePermission(input: {tenantId:string;siteId:string;principalIds:string[];sourceIp?:string;requestId?:string}):Promise<boolean> {
    return this.hasSitePermission({...input,principalType:'user'},'topology.agents.delete');
  }

  async hasZoneWritePermission(input: { tenantId: string; siteId: string; principalIds: string[]; sourceIp?: string; requestId?: string }): Promise<boolean> {
    return this.hasSitePermission({ ...input, principalType: 'user' }, 'topology.zones.write');
  }

  async hasZoneDeletePermission(input: {tenantId:string;siteId:string;principalIds:string[];sourceIp?:string;requestId?:string}):Promise<boolean> {
    return this.hasSitePermission({...input,principalType:'user'},'topology.zones.delete');
  }

  private async hasSitePermission(
    input: {
      tenantId: string;
      siteId: string;
      siteUpsert?: true;
      principalType: 'user' | 'client' | 'device';
      principalIds: string[];
      sourceIp?: string;
      requestId?: string;
    },
    permissionId: 'topology.sites.read' | 'topology.sites.write' | 'topology.sites.delete' | 'topology.zones.write' | 'topology.zones.delete' | 'topology.agents.write' | 'topology.agents.delete',
  ): Promise<boolean> {
    const responses = await Promise.all(
      [...new Set(input.principalIds)].map(async (principalId) => {
        const response: unknown = await firstValueFrom(
          this.getClient()
            .send(
              { cmd: 'iam.permissions.resolve' },
              {
                tenantId: input.tenantId,
                requestId: input.requestId,
                internalToken: requireInternalToken(),
                body: {
                  principalType: input.principalType,
                  principalId,
                  context: {
                    siteId: input.siteId,
                    sourceIp: input.sourceIp,
                    ...(permissionId === 'topology.sites.write' && input.siteUpsert === true
                      ? { siteUpsert: true }
                      : {}),
                  },
                },
              },
            )
            .pipe(timeout(2000)),
        );
        const data = (response as { data?: unknown } | null)?.data;
        if (!Array.isArray(data) || data.some((permission) => typeof permission !== 'string')) {
          throw new Error('Invalid IAM permission response');
        }
        return data.includes(permissionId);
      }),
    );
    return responses.some(Boolean);
  }

  async hasCameraWritePermission(input: {
    tenantId: string; siteId: string; zoneId?: string; cameraId?: string;
    principalIds: string[]; sourceIp?: string; requestId?: string;
  }): Promise<boolean> {
    return this.hasCameraPermission(input,'camera.registry.write');
  }

  async hasCameraDeletePermission(input: {tenantId:string;siteId:string;zoneId?:string;cameraId?:string;principalIds:string[];sourceIp?:string;requestId?:string}):Promise<boolean> {
    return this.hasCameraPermission(input,'camera.registry.delete');
  }

  async hasPolicyConfigurePermission(input: {tenantId:string;siteId:string;zoneId?:string;cameraId?:string;principalIds:string[];sourceIp?:string;requestId?:string}):Promise<boolean> {
    return this.hasCameraPermission(input,'alerts.response_policies.configure');
  }

  private async hasCameraPermission(input: {tenantId:string;siteId:string;zoneId?:string;cameraId?:string;principalIds:string[];sourceIp?:string;requestId?:string},permissionId:'camera.registry.write'|'camera.registry.delete'|'alerts.response_policies.configure'):Promise<boolean> {
    const responses = await Promise.all([...new Set(input.principalIds)].map(async (principalId) => {
      const response: unknown = await firstValueFrom(this.getClient().send(
        { cmd: 'iam.permissions.resolve' }, {
          tenantId: input.tenantId, requestId: input.requestId, internalToken: requireInternalToken(),
          body: { principalType: 'user', principalId, context: {
            siteId: input.siteId, ...(input.zoneId ? { zoneId: input.zoneId } : {}),
            ...(input.cameraId ? { cameraId: input.cameraId } : {}), sourceIp: input.sourceIp,
          } },
        },
      ).pipe(timeout(2000)));
      const data = (response as { data?: unknown } | null)?.data;
      if (!Array.isArray(data) || data.some((permission) => typeof permission !== 'string'))
        throw new Error('Invalid IAM permission response');
      return data.includes(permissionId);
    }));
    return responses.some(Boolean);
  }

  async resolveAllowedCameraIdsForPermission(input: {
    tenantId: string;
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    cameras: CameraCandidate[];
    sourceIp?: string;
    requestId?: string;
  }): Promise<Set<string>> {
    const response = (await firstValueFrom(
      this.getClient().send(
        { cmd: 'iam.allowed_cameras.resolve' },
        {
          tenantId: input.tenantId,
          requestId: input.requestId,
          internalToken: requireInternalToken(),
          body: {
            principalType: input.principalType,
            principalIds: input.principalIds,
            permissionId: input.permissionId,
            cameras: input.cameras,
            sourceIp: input.sourceIp,
          },
        },
      ),
    )) as { data?: unknown };
    return new Set(
      Array.isArray(response?.data)
        ? response.data.filter((value): value is string => typeof value === 'string')
        : [],
    );
  }

  async onModuleDestroy() {
    await this.client?.close();
  }

  private getClient() {
    this.client ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: process.env.IAM_SERVICE_HOST?.trim() || 'iam-service',
        port: Number(process.env.IAM_SERVICE_PORT?.trim() || 7013),
      },
    });
    return this.client;
  }
}

function requireInternalToken() {
  const file = process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = file
    ? existsSync(file)
      ? readFileSync(file, 'utf8').trim()
      : ''
    : process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim();
  if (!token)
    throw new Error('IAM_INTERNAL_SERVICE_TOKEN is required for IAM authorization calls.');
  return token;
}
