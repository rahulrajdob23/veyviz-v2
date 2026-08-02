import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { requireOwnerInternalToken } from '../common/owner-internal-token';

type RevocationCheckMessage = {
  tenantId: string;
  body: {
    sid?: string;
    jti?: string;
  };
  internalToken?: string;
};

@Injectable()
export class RevocationsResolverService {
  private readonly iamClient: ClientProxy;

  constructor() {
    this.iamClient = createInternalTcpClient({
      hostEnvKeys: ['IAM_SERVICE_HOST', 'IAM_HOST'],
      portEnvKeys: ['IAM_SERVICE_PORT', 'IAM_PORT'],
      defaultHost: 'iam-service',
      defaultPort: 7013,
    });
  }

  async isRevoked(
    tenantId: string,
    sid?: string,
    jti?: string,
  ): Promise<boolean> {
    const sidValue = sid?.trim();
    const jtiValue = jti?.trim();
    if (!tenantId?.trim() || (!sidValue && !jtiValue)) {
      return false;
    }

    const token = requireOwnerInternalToken(
      'IAM',
      'IAM_INTERNAL_SERVICE_TOKEN',
      'IAM_INTERNAL_SERVICE_TOKEN_FILE',
    );

    const payload: RevocationCheckMessage = {
      tenantId,
      body: {
        sid: sidValue,
        jti: jtiValue,
      },
      internalToken: token,
    };

    const response = await this.sendRevocationCheck(payload);

    return Boolean(response?.revoked);
  }

  private async sendRevocationCheck(
    payload: RevocationCheckMessage,
  ): Promise<{ revoked?: unknown }> {
    try {
      return (await firstValueFrom(
        this.iamClient.send<unknown>({ cmd: 'iam.revocations.check' }, payload),
      )) as { revoked?: unknown };
    } catch (error) {
      if (!isTransientIamTransportError(error)) {
        throw error;
      }
      return (await firstValueFrom(
        this.iamClient.send<unknown>({ cmd: 'iam.revocations.check' }, payload),
      )) as { revoked?: unknown };
    }
  }
}

function isTransientIamTransportError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ETIMEDOUT') {
    return true;
  }
  const message =
    error instanceof Error
      ? error.message
      : String((error as { message?: unknown }).message ?? '');
  return /\b(?:ECONNRESET|EPIPE|ETIMEDOUT)\b/i.test(message);
}
