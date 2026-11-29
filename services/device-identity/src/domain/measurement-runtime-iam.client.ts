import { Injectable } from '@nestjs/common';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { internalClientTlsOptions } from './internal-client-tls';

const permission = 'topology.ai_rule_measurements.ingest';

export function measurementIamAllows(permissions: unknown, cameras: unknown, registryId: string): boolean {
  const data = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? (value as { data?: unknown }).data : undefined;
  const permissionData = data(permissions), cameraData = data(cameras);
  return Array.isArray(permissionData) && permissionData.every(item => typeof item === 'string') &&
    permissionData.includes(permission) && Array.isArray(cameraData) &&
    cameraData.every(item => typeof item === 'string') && cameraData.includes(registryId);
}

@Injectable()
export class MeasurementRuntimeIamClient {
  async assertCamera(tenantId: string, clientId: string, registryId: string): Promise<void> {
    if (!await this.allowsCamera(tenantId, clientId, registryId)) throw new Error('measurement_iam_denied');
  }

  async allowsCamera(tenantId: string, clientId: string, registryId: string): Promise<boolean> {
    if (!tenantId || !clientId || !registryId || process.env.IAM_SERVICE_TLS_ENABLED?.trim().toLowerCase() !== 'true')
      throw new Error('measurement_iam_unavailable');
    const file = process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = file ? readFileSync(file, 'utf8').trim() : process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim();
    const host = process.env.IAM_SERVICE_HOST?.trim() || 'iam-service';
    const port = Number(process.env.IAM_SERVICE_PORT ?? '7013');
    if (!internalToken || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('measurement_iam_unavailable');
    const client = ClientProxyFactory.create({ transport: Transport.TCP, options: {
      host, port, tlsOptions: internalClientTlsOptions(host, 'IAM_SERVICE_TLS_ENABLED'),
    } });
    try {
      const [permissions, cameras] = await Promise.all([
        firstValueFrom(client.send({ cmd: 'iam.permissions.resolve' }, { tenantId, internalToken,
          body: { principalType: 'client', principalId: clientId, context: { cameraId: registryId } } }).pipe(timeout(5000))),
        firstValueFrom(client.send({ cmd: 'iam.allowed_cameras.resolve' }, { tenantId, internalToken,
          body: { principalType: 'client', principalIds: [clientId], permissionId: permission } }).pipe(timeout(5000))),
      ]);
      const valid = [permissions, cameras].every(value => value && typeof value === 'object' &&
        Array.isArray((value as { data?: unknown }).data) &&
        ((value as { data: unknown[] }).data).every(item => typeof item === 'string'));
      if (!valid) throw new Error('measurement_iam_unavailable');
      return measurementIamAllows(permissions, cameras, registryId);
    } finally {
      await client.close();
    }
  }
}
