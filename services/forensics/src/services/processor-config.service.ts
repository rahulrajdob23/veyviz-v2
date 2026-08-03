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

  /**
   * `undefined` means "this tenant has no processor subscription", and the adapter
   * reads that as permission to fall back to the shared default processor. A failed
   * lookup is NOT that answer: swallowing it sent the tenant's forensic search - a
   * face image and its match request - to whichever processor the deployment happens
   * to default to. The lookup failure is therefore raised, and the dispatch worker's
   * existing retry/dead-letter path holds the task until the owner answers.
   */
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
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to resolve tenant forensics processor config for ${normalizedTenantId}: ${reason}`,
      );
      throw new Error(`forensics processor subscription lookup failed: ${reason}`);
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
