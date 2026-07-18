import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { existsSync, readFileSync } from 'node:fs';

type CameraCandidate = { cameraId: string; siteId?: string; zoneId?: string };

@Injectable()
export class IamAuthorizationClient implements OnModuleDestroy {
  private client?: ClientProxy;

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
