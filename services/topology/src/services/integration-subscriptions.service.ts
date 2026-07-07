import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type {
  IntegrationSubscriptionConfig,
  IntegrationSyncDomain,
  WatchlistSyncWebhookConfig,
} from '@veyviz/shared';
import { isIP } from 'node:net';
import type { Model } from 'mongoose';
import { IntegrationSubscriptionEntity } from '../models/integration-subscription.model';

const WATCHLIST_EVENTS = ['watchlist.person.upsert', 'watchlist.person.delete'] as const;
const TOPOLOGY_EVENTS = [
  'topology.site.upsert',
  'topology.site.delete',
  'topology.zone.upsert',
  'topology.zone.delete',
  'topology.camera.upsert',
  'topology.camera.delete',
] as const;
const FORENSICS_EVENTS = ['forensics.search.requested', 'forensics.job.cancelled'] as const;
const PLATFORM_DISPATCHER_SIGNING_SECRET_REF = 'env:DISPATCHER_SIGNING_SECRET';

@Injectable()
export class IntegrationSubscriptionsService {
  constructor(
    @InjectModel(IntegrationSubscriptionEntity.name)
    private readonly integrationSubscriptionModel: Model<IntegrationSubscriptionEntity>,
  ) {}

  async get(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
  ): Promise<{ data: IntegrationSubscriptionConfig | null }> {
    const subscription = await this.integrationSubscriptionModel
      .findOne({ tenantId, clientId, domain })
      .lean<IntegrationSubscriptionEntity | null>()
      .exec();
    return { data: subscription ? this.toPublicConfig(subscription) : null };
  }

  async getActive(
    tenantId: string,
    domain: IntegrationSyncDomain,
  ): Promise<{ data: IntegrationSubscriptionConfig | null }> {
    const subscription = await this.integrationSubscriptionModel
      .findOne({ tenantId, domain, enabled: true })
      .lean<IntegrationSubscriptionEntity | null>()
      .exec();
    return { data: subscription ? this.toPublicConfig(subscription) : null };
  }

  async getWatchlistConfig(
    tenantId: string,
    clientId: string,
  ): Promise<{ data: WatchlistSyncWebhookConfig | null }> {
    const response = await this.get(tenantId, clientId, 'watchlist');
    return { data: response.data ? this.toWatchlistConfig(response.data) : null };
  }

  async listClientIds(tenantId: string): Promise<string[]> {
    const clientIds = await this.integrationSubscriptionModel
      .distinct('clientId', { tenantId, domain: 'watchlist' })
      .exec();
    return Array.from(
      new Set(
        clientIds.map((value) => (typeof value === 'string' ? value.trim() : '')).filter(Boolean),
      ),
    );
  }

  async upsert(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
    input: Record<string, unknown>,
  ): Promise<{ data: IntegrationSubscriptionConfig }> {
    const existing = await this.integrationSubscriptionModel
      .findOne({ tenantId, clientId, domain })
      .lean<IntegrationSubscriptionEntity | null>()
      .exec();

    const enabled =
      typeof input.enabled === 'boolean' ? input.enabled : (existing?.enabled ?? true);
    const webhookUrl = this.resolveTargetUrl(input, existing?.webhookUrl);
    if (webhookUrl) {
      this.assertAllowedWebhookTarget(webhookUrl, domain);
    }

    const signingSecretRef = this.normalizeSigningSecretRef(
      domain,
      input,
      existing?.signingSecretRef,
    );
    if (enabled && !webhookUrl) {
      throw new BadRequestException('webhookUrl is required when enabling sync delivery');
    }
    if (enabled && !signingSecretRef) {
      throw new BadRequestException('signingSecretRef is required when enabling sync delivery');
    }
    if (enabled && domain === 'forensics') {
      await this.assertSingleActiveForensicsProcessor(tenantId, clientId);
    }

    const subscribedEvents = this.normalizeSubscribedEvents(
      domain,
      input.subscribedEvents,
      existing?.subscribedEvents,
    );
    const replayWindowSeconds =
      typeof input.replayWindowSeconds === 'number' && Number.isFinite(input.replayWindowSeconds)
        ? Math.max(30, Math.min(Math.trunc(input.replayWindowSeconds), 3600))
        : (existing?.replayWindowSeconds ?? 300);
    const updatedAt = new Date();

    const subscription = await this.integrationSubscriptionModel
      .findOneAndUpdate(
        { tenantId, clientId, domain },
        {
          $setOnInsert: {
            tenantId,
            clientId,
            domain,
            createdAt: updatedAt,
          },
          $set: {
            enabled,
            webhookUrl,
            signingSecretRef,
            subscribedEvents,
            replayWindowSeconds,
            updatedAt,
          },
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        },
      )
      .lean<IntegrationSubscriptionEntity>()
      .exec();

    return { data: this.toPublicConfig(subscription) };
  }

  async upsertWatchlistConfig(
    tenantId: string,
    clientId: string,
    input: Record<string, unknown>,
  ): Promise<{ data: WatchlistSyncWebhookConfig }> {
    const response = await this.upsert(tenantId, clientId, 'watchlist', input);
    return { data: this.toWatchlistConfig(response.data) };
  }

  private normalizeSubscribedEvents(
    domain: IntegrationSyncDomain,
    raw: unknown,
    fallback?: string[],
  ) {
    const allowlist: string[] =
      domain === 'watchlist'
        ? [...WATCHLIST_EVENTS]
        : domain === 'topology'
          ? [...TOPOLOGY_EVENTS]
          : [...FORENSICS_EVENTS];
    if (Array.isArray(raw)) {
      const requested = raw
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter(Boolean);
      const invalid = requested.filter((value) => !allowlist.includes(value));
      if (invalid.length) {
        throw new BadRequestException(
          `${domain} sync accepts only ${domain} events; invalid events: ${invalid.join(', ')}`,
        );
      }
      const normalized = Array.from(new Set(requested));
      if (normalized.length) {
        return normalized;
      }
    }
    if (Array.isArray(fallback) && fallback.length) {
      return fallback.filter((value) => allowlist.includes(value));
    }
    return allowlist;
  }

  private normalizeSigningSecretRef(
    domain: IntegrationSyncDomain,
    input: Record<string, unknown>,
    fallback?: string,
  ) {
    if (domain === 'watchlist' || domain === 'topology') {
      return PLATFORM_DISPATCHER_SIGNING_SECRET_REF;
    }
    const clearRequested = input.clearSigningSecret === true;
    if (clearRequested) {
      return undefined;
    }
    const directRef =
      typeof input.signingSecretRef === 'string' && input.signingSecretRef.trim()
        ? input.signingSecretRef.trim()
        : undefined;
    if (directRef) {
      return directRef;
    }
    const legacyValue =
      typeof input.signingSecret === 'string' && input.signingSecret.trim()
        ? input.signingSecret.trim()
        : undefined;
    if (!legacyValue) {
      return fallback;
    }
    if (/^[A-Z0-9_]+$/i.test(legacyValue) || legacyValue.startsWith('env:')) {
      return legacyValue;
    }
    throw new BadRequestException(
      'signingSecret must be provided as an environment or secret reference, not a plaintext value',
    );
  }

  private toPublicConfig(
    subscription: IntegrationSubscriptionEntity,
  ): IntegrationSubscriptionConfig {
    return {
      clientId: subscription.clientId,
      domain: subscription.domain,
      enabled: subscription.enabled,
      webhookUrl: subscription.webhookUrl,
      signingSecretRef: subscription.signingSecretRef,
      subscribedEvents: subscription.subscribedEvents,
      replayWindowSeconds: subscription.replayWindowSeconds,
      lastAckedCursor: subscription.lastAckedCursor,
      consecutiveFailures: subscription.consecutiveFailures,
      nextRetryAt: subscription.nextRetryAt?.toISOString(),
      lastDeliveredAt: subscription.lastDeliveredAt?.toISOString(),
      lastError: subscription.lastError,
      deadLetteredAt: subscription.deadLetteredAt?.toISOString(),
      updatedAt: subscription.updatedAt?.toISOString(),
      processorEndpointUrl:
        subscription.domain === 'forensics' ? subscription.webhookUrl : undefined,
    };
  }

  private resolveTargetUrl(input: Record<string, unknown>, fallback?: string): string | undefined {
    const raw =
      typeof input.processorEndpointUrl === 'string' && input.processorEndpointUrl.trim()
        ? input.processorEndpointUrl
        : typeof input.webhookUrl === 'string' && input.webhookUrl.trim()
          ? input.webhookUrl
          : undefined;
    return raw?.trim() || fallback;
  }

  private toWatchlistConfig(config: IntegrationSubscriptionConfig): WatchlistSyncWebhookConfig {
    return {
      clientId: config.clientId,
      enabled: config.enabled,
      webhookUrl: config.webhookUrl,
      signingSecretRef: config.signingSecretRef,
      subscribedEvents: config.subscribedEvents as WatchlistSyncWebhookConfig['subscribedEvents'],
      replayWindowSeconds: config.replayWindowSeconds,
      lastAckedCursor: config.lastAckedCursor,
      consecutiveFailures: config.consecutiveFailures,
      nextRetryAt: config.nextRetryAt,
      updatedAt: config.updatedAt,
      lastDeliveredAt: config.lastDeliveredAt,
    };
  }

  private assertAllowedWebhookTarget(targetUrl: string, domain: IntegrationSyncDomain) {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      throw new BadRequestException('webhookUrl must be a valid absolute URL');
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('sync webhooks must use HTTPS');
    }
    if (parsed.username || parsed.password) {
      throw new BadRequestException('sync webhook URL must not contain credentials');
    }

    const envKeys =
      domain === 'watchlist'
        ? ['INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS', 'WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS']
        : domain === 'topology'
          ? [
              'INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
              'TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
            ]
          : ['FORENSICS_ALLOWED_PROCESSOR_BASE_URLS'];
    const allowedBaseUrls = this.readAllowedWebhookBaseUrls(envKeys);
    if (!allowedBaseUrls.length) {
      throw new BadRequestException(
        'Webhook destination allowlist is not configured for sync delivery',
      );
    }
    const normalizedTarget = parsed.toString().replace(/\/+$/, '');
    const allowed = allowedBaseUrls.some(
      (base) => normalizedTarget === base || normalizedTarget.startsWith(`${base}/`),
    );
    if (!allowed) {
      throw new BadRequestException(
        `sync webhook target "${parsed.origin}" is not in the configured allowlist`,
      );
    }
  }

  private readAllowedWebhookBaseUrls(envKeys: string[]) {
    return envKeys.flatMap((key) =>
      (process.env[key] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .map((value) => this.normalizeAllowedWebhookBaseUrl(value, key)),
    );
  }

  private async assertSingleActiveForensicsProcessor(tenantId: string, clientId: string) {
    const existingActive = await this.integrationSubscriptionModel
      .findOne({
        tenantId,
        domain: 'forensics',
        enabled: true,
        clientId: { $ne: clientId },
      })
      .lean<IntegrationSubscriptionEntity | null>()
      .exec();
    if (existingActive) {
      throw new BadRequestException(
        'Only one enabled forensics processor service-client is supported per tenant',
      );
    }
  }

  private normalizeAllowedWebhookBaseUrl(value: string, envKey: string) {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new BadRequestException(`${envKey} contains an invalid webhook allowlist URL`);
    }
    const hostname = parsed.hostname.trim().toLowerCase();
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException(`${envKey} webhook allowlist entries must use HTTPS`);
    }
    if (parsed.username || parsed.password) {
      throw new BadRequestException(
        `${envKey} webhook allowlist entries must not contain credentials`,
      );
    }
    if (parsed.search || parsed.hash) {
      throw new BadRequestException(
        `${envKey} webhook allowlist entries must not contain query or fragment components`,
      );
    }
    if (
      !hostname ||
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      isIP(hostname)
    ) {
      throw new BadRequestException(
        `${envKey} webhook allowlist entries must use external DNS hostnames`,
      );
    }
    return parsed.toString().replace(/\/+$/, '');
  }
}
