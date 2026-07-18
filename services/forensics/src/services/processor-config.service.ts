import { Injectable, Logger } from '@nestjs/common';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';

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
  constructor(private readonly dependencies: ForensicsDependencyClient) {}

  async resolveProcessorEndpointUrl(tenantId: string): Promise<string | undefined> {
    const normalizedTenantId = tenantId.trim();
    if (!normalizedTenantId) {
      return undefined;
    }

    try {
      const response = await this.dependencies.send<IntegrationSubscriptionResponse>(
        'integration.subscription.active',
        { tenantId: normalizedTenantId, domain: 'forensics' },
      );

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
