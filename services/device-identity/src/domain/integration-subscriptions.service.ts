import { BadRequestException, Injectable } from '@nestjs/common';
import { isIP } from 'node:net';
import type { JsonRecord } from '../persistence/device-identity.store';
import { IntegrationSubscriptionStore } from '../persistence/integration-subscription.store';

export type IntegrationSyncDomain = 'watchlist' | 'topology' | 'forensics';

const WATCHLIST_EVENTS = ['watchlist.person.upsert', 'watchlist.person.delete'] as const;
const TOPOLOGY_EVENTS = [
  'topology.site.upsert',
  'topology.site.delete',
  'topology.zone.upsert',
  'topology.zone.delete',
  'topology.camera.upsert',
  'topology.camera.delete',
] as const;
// Kept deliberately: these validate the live external forensics-processor config API
// (`services/api-gateway/src/dto/service-client.dto.ts` ForensicsProcessorEventSchema).
// They have no integration-dispatcher producer by design — forensics-service delivers them.
const FORENSICS_EVENTS = ['forensics.search.requested', 'forensics.job.cancelled'] as const;
const PLATFORM_DISPATCHER_SIGNING_SECRET_REF = 'env:DISPATCHER_SIGNING_SECRET';

/**
 * Domains the integration-dispatcher may deliver. Pinned server-side because the dispatcher's
 * `processSubscription` routes every non-topology domain into its watchlist branch, so a
 * forensics row handed to it would be misdelivered as watchlist webhooks.
 */
const DISPATCHABLE_DOMAINS: readonly IntegrationSyncDomain[] = ['watchlist', 'topology'];

const DELIVERY_STATE_FIELDS = [
  'lastAckedCursor',
  'lastDeliveredAt',
  'lastError',
  'deadLetteredAt',
  'consecutiveFailures',
  'nextRetryAt',
] as const;

@Injectable()
export class IntegrationSubscriptionsService {
  constructor(private readonly store: IntegrationSubscriptionStore) {}

  async get(tenantId: string, clientId: string, domain: IntegrationSyncDomain) {
    const subscription = await this.store.get(tenantId, clientId, domain);
    return { data: subscription ? this.toPublicConfig(subscription) : null };
  }

  async isWatchlistSyncEnabled(tenantId: string, clientId: string) {
    const response = await this.get(tenantId, clientId, 'watchlist');
    return response.data?.enabled === true;
  }

  async getActive(tenantId: string, domain: IntegrationSyncDomain) {
    const subscription = await this.store.getActive(tenantId, domain);
    return { data: subscription ? this.toPublicConfig(subscription) : null };
  }

  /**
   * Cross-tenant config feed for the integration dispatcher. `domains` is intersected with
   * {@link DISPATCHABLE_DOMAINS} server-side, so an unexpected domain can never be dispatched.
   *
   * `updatedAt` on each row is the dead-letter reset signal: the dispatcher clears its
   * failure/dead-letter state whenever a row's `updatedAt` is newer than the `deadLetteredAt`
   * it stored. Changing the shape or the meaning of `updatedAt` breaks that recovery contract.
   */
  async listEnabledForDispatch(domains?: unknown) {
    const requested = this.strings(domains);
    const pinned = requested.length
      ? DISPATCHABLE_DOMAINS.filter((domain) => requested.includes(domain))
      : [...DISPATCHABLE_DOMAINS];
    if (!pinned.length) return { data: [] };
    const rows = await this.store.listEnabled([...pinned]);
    return {
      data: rows
        .map(({ tenantId, document }) => ({ tenantId, ...this.toDispatchRow(document) }))
        .filter((row) => pinned.includes(row.domain)),
    };
  }

  /**
   * Delivery-state write-back from the dispatcher. Only the fields in
   * {@link DELIVERY_STATE_FIELDS} are merged; `enabled`, `webhookUrl` and every other config
   * field are owned by the admin API and are never touched here. `null` clears a field.
   */
  async reportDeliveryState(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
    state: JsonRecord,
  ) {
    if (!DISPATCHABLE_DOMAINS.includes(domain)) {
      throw new BadRequestException('delivery state is only reported for watchlist/topology sync');
    }
    const patch: JsonRecord = {};
    for (const field of DELIVERY_STATE_FIELDS) {
      if (!(field in state)) continue;
      const value = state[field];
      patch[field] =
        value === null
          ? null
          : field === 'consecutiveFailures'
            ? this.number(value, 0)
            : (this.dateString(value)?.slice(0, 500) ?? null);
    }
    const saved = await this.store.updateDeliveryState(tenantId, clientId, domain, patch);
    return { data: saved ? this.toPublicConfig(saved) : null };
  }

  async upsert(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
    input: JsonRecord,
  ) {
    const existing = await this.store.get(tenantId, clientId, domain);
    const enabled =
      typeof input.enabled === 'boolean'
        ? input.enabled
        : typeof existing?.enabled === 'boolean'
          ? existing.enabled
          : true;
    const webhookUrl = this.resolveTargetUrl(input, this.string(existing?.webhookUrl));
    if (webhookUrl) this.assertAllowedWebhookTarget(webhookUrl, domain);

    const signingSecretRef = this.normalizeSigningSecretRef(
      domain,
      input,
      this.string(existing?.signingSecretRef),
    );
    if (enabled && !webhookUrl) {
      throw new BadRequestException('webhookUrl is required when enabling sync delivery');
    }
    if (enabled && !signingSecretRef) {
      throw new BadRequestException('signingSecretRef is required when enabling sync delivery');
    }
    if (
      enabled &&
      domain === 'forensics' &&
      (await this.store.getActiveForOtherClient(tenantId, clientId, domain))
    ) {
      throw new BadRequestException(
        'Only one enabled forensics processor service-client is supported per tenant',
      );
    }

    const subscribedEvents = this.normalizeSubscribedEvents(
      domain,
      input.subscribedEvents,
      this.strings(existing?.subscribedEvents),
    );
    const replayWindowSeconds =
      typeof input.replayWindowSeconds === 'number' && Number.isFinite(input.replayWindowSeconds)
        ? Math.max(30, Math.min(Math.trunc(input.replayWindowSeconds), 3600))
        : this.number(existing?.replayWindowSeconds, 300);
    const updatedAt = new Date().toISOString();
    const document: JsonRecord = {
      ...(existing ?? {}),
      clientId,
      domain,
      enabled,
      webhookUrl,
      signingSecretRef,
      subscribedEvents,
      replayWindowSeconds,
      consecutiveFailures: this.number(existing?.consecutiveFailures, 0),
      createdAt: existing?.createdAt ?? updatedAt,
      updatedAt,
    };

    try {
      const saved = await this.store.upsert(tenantId, clientId, domain, enabled, document);
      return { data: this.toPublicConfig(saved) };
    } catch (error) {
      if ((error as { code?: string }).code === '23505' && domain === 'forensics' && enabled) {
        throw new BadRequestException(
          'Only one enabled forensics processor service-client is supported per tenant',
        );
      }
      throw error;
    }
  }

  private normalizeSubscribedEvents(
    domain: IntegrationSyncDomain,
    raw: unknown,
    fallback: string[],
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
      if (normalized.length) return normalized;
    }
    if (fallback.length) return fallback.filter((value) => allowlist.includes(value));
    return allowlist;
  }

  private normalizeSigningSecretRef(
    domain: IntegrationSyncDomain,
    input: JsonRecord,
    fallback?: string,
  ) {
    if (domain === 'watchlist' || domain === 'topology') {
      // Reject rather than silently rewrite: the dispatcher resolves signing refs only from its
      // own pod env, so a per-client ref saved here would sign nothing and look configured.
      const supplied = this.string(input.signingSecretRef) ?? this.string(input.signingSecret);
      if (supplied && supplied !== PLATFORM_DISPATCHER_SIGNING_SECRET_REF) {
        throw new BadRequestException(
          'per-client signing secrets are not supported for watchlist/topology sync; the platform signing secret is used',
        );
      }
      return PLATFORM_DISPATCHER_SIGNING_SECRET_REF;
    }
    if (input.clearSigningSecret === true) return undefined;
    const directRef = this.string(input.signingSecretRef);
    if (directRef) return directRef;
    const legacyValue = this.string(input.signingSecret);
    if (!legacyValue) return fallback;
    if (/^[A-Z0-9_]+$/i.test(legacyValue) || legacyValue.startsWith('env:')) return legacyValue;
    throw new BadRequestException(
      'signingSecret must be provided as an environment or secret reference, not a plaintext value',
    );
  }

  private resolveTargetUrl(input: JsonRecord, fallback?: string) {
    return this.string(input.processorEndpointUrl) || this.string(input.webhookUrl) || fallback;
  }

  private toDispatchRow(subscription: JsonRecord) {
    return {
      clientId: String(subscription.clientId),
      domain: subscription.domain as IntegrationSyncDomain,
      enabled: subscription.enabled === true,
      webhookUrl: this.string(subscription.webhookUrl),
      signingSecretRef: this.string(subscription.signingSecretRef),
      subscribedEvents: this.strings(subscription.subscribedEvents),
      replayWindowSeconds: this.number(subscription.replayWindowSeconds, 300),
      updatedAt: this.dateString(subscription.updatedAt),
    };
  }

  private toPublicConfig(subscription: JsonRecord) {
    const domain = subscription.domain as IntegrationSyncDomain;
    return {
      clientId: String(subscription.clientId),
      domain,
      enabled: subscription.enabled === true,
      webhookUrl: this.string(subscription.webhookUrl),
      signingSecretRef: this.string(subscription.signingSecretRef),
      subscribedEvents: this.strings(subscription.subscribedEvents),
      replayWindowSeconds: this.number(subscription.replayWindowSeconds, 300),
      lastAckedCursor: this.string(subscription.lastAckedCursor),
      consecutiveFailures: this.optionalNumber(subscription.consecutiveFailures),
      nextRetryAt: this.dateString(subscription.nextRetryAt),
      lastDeliveredAt: this.dateString(subscription.lastDeliveredAt),
      lastError: this.string(subscription.lastError),
      deadLetteredAt: this.dateString(subscription.deadLetteredAt),
      updatedAt: this.dateString(subscription.updatedAt),
      processorEndpointUrl:
        domain === 'forensics' ? this.string(subscription.webhookUrl) : undefined,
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
    if (
      !allowedBaseUrls.some(
        (base) => normalizedTarget === base || normalizedTarget.startsWith(`${base}/`),
      )
    ) {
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

  private string(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private strings(value: unknown) {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  }

  private number(value: unknown, fallback: number) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  private optionalNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  private dateString(value: unknown) {
    if (value instanceof Date) return value.toISOString();
    return this.string(value);
  }
}
