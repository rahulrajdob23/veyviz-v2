import { Injectable, Logger } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';

type IntegrationSubscriptionResponse = {
  data?: {
    enabled?: boolean;
    processorEndpointUrl?: string;
    webhookUrl?: string;
  };
};

@Injectable()
export class ForensicsProcessorConfigService {
  private readonly logger = new Logger(ForensicsProcessorConfigService.name);
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async resolveProcessorEndpointUrl(tenantId: string): Promise<string | undefined> {
    const normalizedTenantId = tenantId.trim();
    if (!normalizedTenantId) {
      return undefined;
    }

    const internalToken = readInternalServiceToken();
    if (!internalToken) {
      this.logger.warn(
        'INTERNAL_SERVICE_TOKEN is not configured; falling back to env forensics processor base URL.',
      );
      return undefined;
    }

    try {
      const response = (await firstValueFrom(
        this.topologyClient.send(
          { cmd: 'integration.subscription.active' },
          {
            tenantId: normalizedTenantId,
            domain: 'forensics',
            internalToken,
          },
        ),
      )) as IntegrationSubscriptionResponse;

      const data = response?.data;
      if (!data?.enabled) {
        return undefined;
      }

      return normalizeOptionalUrl(data.processorEndpointUrl ?? data.webhookUrl);
    } catch (error) {
      this.logger.warn(
        `Failed to resolve tenant forensics processor config for ${normalizedTenantId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }
}

function normalizeOptionalUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function readInternalServiceToken(): string | undefined {
  return (
    process.env.INTERNAL_SERVICE_TOKEN?.trim() ||
    readSecretFile(process.env.INTERNAL_SERVICE_TOKEN_FILE)
  );
}

function readSecretFile(path: string | undefined): string | undefined {
  const trimmedPath = path?.trim();
  if (!trimmedPath || !existsSync(trimmedPath)) {
    return undefined;
  }
  return readFileSync(trimmedPath, 'utf8').trim();
}
