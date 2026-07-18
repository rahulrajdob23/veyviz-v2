import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { resolveSecretEnvValue } from '@veyviz/shared';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';

type RevocationCheckResponse = { revoked?: unknown };

@Injectable()
export class IamRevocationClient implements OnModuleDestroy {
  private readonly client: ClientProxy = createInternalTcpClient({
    hostEnvKeys: ['IAM_SERVICE_HOST', 'IAM_HOST'],
    portEnvKeys: ['IAM_SERVICE_PORT', 'IAM_PORT'],
    defaultHost: 'iam-service',
    defaultPort: 7013,
    tlsServername: 'iam-service',
    tlsEnabledEnvKeys: ['IAM_SERVICE_TLS_ENABLED'],
  });

  async onModuleDestroy() {
    await this.client.close();
  }

  async isSessionHashRevoked(tenantId: string, sessionIdHash: string) {
    const internalToken = resolveSecretEnvValue({
      fileKeys: ['IAM_INTERNAL_SERVICE_TOKEN_FILE'],
      valueKeys: ['IAM_INTERNAL_SERVICE_TOKEN'],
      readFile: (filePath) => readFileSync(filePath, 'utf8'),
    });
    if (!internalToken?.trim()) {
      throw new Error('IAM revocation authorization is not configured');
    }
    const response = (await firstValueFrom(
      this.client
        .send(
          { cmd: 'iam.revocations.check' },
          {
            tenantId: required(tenantId, 'tenantId'),
            body: { sidHash: requireSessionHash(sessionIdHash) },
            internalToken: internalToken.trim(),
          },
        )
        .pipe(timeout(this.timeoutMs())),
    )) as RevocationCheckResponse;
    if (typeof response?.revoked !== 'boolean') {
      throw new Error('IAM revocation response is invalid');
    }
    return response.revoked;
  }

  private timeoutMs() {
    const parsed = Number(process.env.MOBILE_PUSH_IAM_TIMEOUT_MS ?? 2_000);
    return Number.isFinite(parsed) && parsed >= 250 && parsed <= 5_000
      ? Math.floor(parsed)
      : 2_000;
  }
}

function required(value: unknown, field: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) throw new Error(`${field} is required`);
  return normalized;
}

function requireSessionHash(value: unknown) {
  const normalized = required(value, 'sessionIdHash');
  if (!/^sha256:[a-f0-9]{64}$/.test(normalized)) {
    throw new Error('sessionIdHash is invalid');
  }
  return normalized;
}
