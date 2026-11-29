import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { SERVICE_CLIENT_IDENTITY_COMMANDS } from '@veyviz/contracts';
import { z } from 'zod';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';

type IntegrationSubscriptionResponse = {
  data?: {
    enabled?: boolean;
    clientId?: string;
    domain?: string;
    processorEndpointUrl?: string;
    webhookUrl?: string;
    updatedAt?: string;
  };
};

const ProcessorDeliveryLeaseSchema = z.object({
  id: z.string().min(1).max(180),
  expiresAt: z.string().datetime({ offset: true }),
}).strict();

@Injectable()
export class ForensicsProcessorConfigService {
  private readonly logger = new Logger(ForensicsProcessorConfigService.name);
  constructor(private readonly dependencies: ForensicsDependencyClient) {}

  async requireAssignedEndpoint(tenantId: string, clientId: string, expectedVersion?: string) {
    const { data } = await this.dependencies.send<IntegrationSubscriptionResponse>(
      SERVICE_CLIENT_IDENTITY_COMMANDS.integrationSubscriptionGet,
      { tenantId, clientId, domain: 'forensics' },
    );
    const endpoint = normalizeOptionalUrl(data?.processorEndpointUrl ?? data?.webhookUrl);
    if (!data?.enabled || data.clientId !== clientId || data.domain !== 'forensics' ||
        !endpoint || !data.updatedAt || !Number.isFinite(Date.parse(data.updatedAt)) ||
        (expectedVersion !== undefined && data.updatedAt !== expectedVersion)) {
      throw new ConflictException('Forensics processor destination changed or is unavailable');
    }
    return { endpoint, version: data.updatedAt };
  }

  async acquireDeliveryLease(
    tenantId: string, clientId: string,
    body: { routeVersion: number; associationVersion: number; endpointVersion: string },
  ) {
    const response = await this.dependencies.send<{ data: unknown }>(
      'integration.subscriptions.forensics-delivery.acquire',
      { tenantId, clientId, body },
    );
    const parsed = ProcessorDeliveryLeaseSchema.safeParse(response?.data);
    if (!parsed.success) throw new ConflictException('Forensics processor delivery lease is unavailable');
    return { id: parsed.data.id, expiresAt: Date.parse(parsed.data.expiresAt) };
  }

  async releaseDeliveryLease(tenantId: string, clientId: string, leaseId: string) {
    const receipt = await this.dependencies.send<unknown>(
      'integration.subscriptions.forensics-delivery.release',
      { tenantId, clientId, body: { leaseId } },
    );
    if (!z.object({ released: z.literal(true) }).strict().safeParse(receipt).success)
      throw new ConflictException('Forensics processor delivery lease release was not acknowledged');
  }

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
