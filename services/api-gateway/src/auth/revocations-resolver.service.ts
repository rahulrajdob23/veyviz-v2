import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';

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
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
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

    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for revocation checks.',
      );
    }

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
        this.topologyClient.send({ cmd: 'iam.revocations.check' }, payload),
      )) as { revoked?: unknown };
    } catch (error) {
      if (!isTransientTopologyTransportError(error)) {
        throw error;
      }
      return (await firstValueFrom(
        this.topologyClient.send({ cmd: 'iam.revocations.check' }, payload),
      )) as { revoked?: unknown };
    }
  }
}

function isTransientTopologyTransportError(error: unknown): boolean {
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
