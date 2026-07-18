import { Injectable } from '@nestjs/common';
import { MobileOwnerClients } from '../internal-tcp-client';

@Injectable()
export class IamRevocationClient {
  constructor(private readonly clients: MobileOwnerClients) {}

  async authorizeAlertPush(input: {
    tenantId: string;
    principalId: string;
    sessionIdHash: string;
    cameraId: string;
  }): Promise<{ revoked: boolean; allowed: boolean }> {
    const revoked = await this.isSessionHashRevoked(input.tenantId, input.sessionIdHash);
    if (revoked) return { revoked: true, allowed: false };
    const response = await this.clients.send<{ data?: unknown }>(
      'iam' as never,
      'iam.permissions.resolve',
      {
        tenantId: requireIdentifier(input.tenantId, 'tenantId'),
        body: {
          principalId: requireIdentifier(input.principalId, 'principalId'),
          principalType: 'user',
          context: { cameraId: requireIdentifier(input.cameraId, 'cameraId') },
        },
      },
    );
    if (!Array.isArray(response?.data) || response.data.some((value) => typeof value !== 'string')) {
      throw new Error('IAM permission response is invalid');
    }
    const permissions = new Set(
      response.data.map((value) => String(value).trim().toLowerCase()).filter(Boolean),
    );
    return {
      revoked: false,
      allowed:
        permissions.has('*') ||
        permissions.has('alerts.alerts.read'),
    };
  }

  async isSessionHashRevoked(tenantId: string, sessionIdHash: string) {
    const response = await this.clients.send<{ revoked?: unknown }>(
      'iam' as never,
      'iam.revocations.check',
      { tenantId, body: { sidHash: requireSessionHash(sessionIdHash) } },
    );
    if (typeof response?.revoked !== 'boolean') {
      throw new Error('IAM revocation response is invalid');
    }
    return response.revoked;
  }
}

function requireIdentifier(value: unknown, field: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized.length > 256) throw new Error(`${field} is invalid`);
  return normalized;
}

function requireSessionHash(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!/^sha256:[a-f0-9]{64}$/.test(normalized)) {
    throw new Error('sessionIdHash is invalid');
  }
  return normalized;
}
