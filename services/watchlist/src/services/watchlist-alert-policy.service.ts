import {
  BadRequestException,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { DEFAULT_ALERT_TYPES } from '@veyviz/shared/dist/domain/alert-type';
import { normalizeRecipientContact } from '@veyviz/shared/dist/domain/notification-recipient';
import { startAdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
// Type-only, so this one is erased at emit and loads nothing at runtime. Keep it `import type`
// rather than inline `type` bindings: that stays erased even if `verbatimModuleSyntax` is enabled.
import type {
  AdaptivePoller,
  AlertTypeDefinition,
  AlertTypeNotifications,
  WatchlistAlertPolicy,
} from '@veyviz/shared';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import {
  WatchlistAlertPolicySchema,
  type WatchlistAlertPolicyUpdateInput,
} from '../dto/watchlist.dto';
import {
  WatchlistStore,
  type WatchlistPolicyProjection,
  type WatchlistProjectionBacklog,
} from './watchlist.store';

/**
 * What the caller asked for versus what the alerts sender is actually using. `failed` is
 * derived, not stored: the store retries forever, so there is no terminal failure state.
 */
export type WatchlistPolicyProjectionReport = {
  status: 'applied' | 'pending' | 'failed';
  revision?: number;
  appliedRevision?: number;
  attemptCount?: number;
  requestedAt?: string;
  lastError?: string;
  reason?: 'no-mongo-authority';
};

/**
 * Same desired-vs-applied discipline for the Settings address book (E3): a recipient that
 * was selected from Settings and later deleted there surfaces as a broken reference
 * instead of silently keeping (or dropping) a route Settings no longer knows.
 * `undefined` means the book could not be read, not that everything is fine.
 */
export type WatchlistRecipientReference = {
  channel: 'whatsapp' | 'email';
  contact: string;
};

export type WatchlistRecipientReferenceReport = {
  missing: WatchlistRecipientReference[];
};

export type WatchlistAlertPolicyResponse = {
  data: WatchlistAlertPolicy;
  projection: WatchlistPolicyProjectionReport;
  recipientReferences?: WatchlistRecipientReferenceReport;
};

const PROJECTION_ACTIVE_INTERVAL_MS = 5_000;
const PROJECTION_MAX_IDLE_INTERVAL_MS = 15_000;

@Injectable()
export class WatchlistAlertPolicyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WatchlistAlertPolicyService.name);
  private dispatching = false;
  private poller?: AdaptivePoller;

  constructor(private readonly store: WatchlistStore) {}

  onModuleInit() {
    // Recovery path only: every policy edit projects immediately via dispatchForTenant, so
    // this timer exists to retry the failures that leave a recipient list stale. The ceiling
    // stays low because a stalled projection is the E2 silent-failure defect.
    this.poller = startAdaptivePoller(
      {
        activeIntervalMs: PROJECTION_ACTIVE_INTERVAL_MS,
        maxIdleIntervalMs: PROJECTION_MAX_IDLE_INTERVAL_MS,
      },
      () => this.dispatchPending(),
    );
  }

  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
  }

  async get(tenantId: string): Promise<WatchlistAlertPolicyResponse> {
    const legacyWhatsappSubscribers = await this.store.listSubscribers(tenantId);
    let policy = await this.store.getPolicy(tenantId);
    if (!policy?.notifications) {
      policy = await this.composeInitialPolicy(tenantId, legacyWhatsappSubscribers);
      await this.store.upsertPolicy(tenantId, policy);
      await this.dispatchForTenant(tenantId);
    }
    const data = this.withLegacySubscribers(policy, legacyWhatsappSubscribers);
    return {
      data,
      projection: await this.projectionReport(tenantId),
      recipientReferences: await this.recipientReferenceReport(tenantId, data),
    };
  }

  /** Tenant-free projection backlog for the api-gateway deep health check. */
  async projectionHealth(): Promise<WatchlistProjectionBacklog> {
    return this.store.getProjectionBacklog();
  }

  async update(
    tenantId: string,
    input: WatchlistAlertPolicyUpdateInput,
  ): Promise<WatchlistAlertPolicyResponse> {
    const current = (await this.get(tenantId)).data;
    const policy = WatchlistAlertPolicySchema.parse({
      key: 'watchlist_match',
      alertTypeKey: input.alertTypeKey ?? current.alertTypeKey ?? 'watchlist_match',
      label: input.label ?? current.label,
      category: current.category ?? 'suspicious',
      enabled: input.enabled ?? current.enabled,
      defaultSeverity: input.defaultSeverity ?? current.defaultSeverity,
      severity: input.defaultSeverity ?? current.defaultSeverity,
      description:
        input.description !== undefined ? input.description : current.description ?? undefined,
      thresholds: input.thresholds !== undefined ? input.thresholds : current.thresholds ?? undefined,
      notifications: input.notifications ?? current.notifications,
      scope: input.scope !== undefined ? input.scope : current.scope ?? undefined,
      schedule: input.schedule !== undefined ? input.schedule : current.schedule ?? undefined,
      alertTags: input.alertTags !== undefined ? input.alertTags : current.alertTags ?? undefined,
    });

    if (input.notifications) {
      await this.assertRecipientsFromAddressBook(tenantId, policy.notifications);
    }

    await this.store.upsertPolicy(tenantId, policy);
    await this.dispatchForTenant(tenantId);
    return this.get(tenantId);
  }

  /** Resolves true when the pass claimed at least one projection, which holds the active cadence. */
  async dispatchPending(): Promise<boolean> {
    if (this.dispatching) {
      return false;
    }
    this.dispatching = true;
    let claimed = 0;
    try {
      for (let count = 0; count < 20; count += 1) {
        const projection = await this.store.claimPolicyProjection();
        if (!projection) {
          break;
        }
        claimed += 1;
        await this.project(projection);
      }
      return claimed > 0;
    } finally {
      this.dispatching = false;
    }
  }

  private async dispatchForTenant(tenantId: string) {
    const projection = await this.store.claimPolicyProjection(tenantId);
    if (projection) {
      await this.project(projection);
    }
  }

  private async project(projection: WatchlistPolicyProjection) {
    try {
      await this.sendAlerts('alert-types.upsert-owned-policy', {
        tenantId: projection.tenantId,
        owner: 'watchlist',
        revision: projection.revision,
        idempotencyKey: `watchlist-policy:${projection.tenantId}:${projection.revision}`,
        body: this.toAlertTypeProjection(projection.policy),
      });
      await this.store.markPolicyProjectionSucceeded(projection.tenantId, projection.revision);
    } catch (error) {
      await this.store.markPolicyProjectionRetry(projection.tenantId, projection.revision, error);
      this.logger.warn(
        `Watchlist alert policy projection deferred for tenant=${projection.tenantId} revision=${projection.revision}`,
      );
    }
  }

  private async projectionReport(tenantId: string): Promise<WatchlistPolicyProjectionReport> {
    const state = await this.store.getPolicyProjectionState(tenantId);
    if (!state) {
      return { status: 'applied', reason: 'no-mongo-authority' };
    }
    const applied =
      state.projectionStatus === 'projected' && state.projectedRevision === state.revision;
    const pendingForMs = state.projectionRequestedAt
      ? Date.now() - state.projectionRequestedAt.getTime()
      : undefined;
    return {
      status: applied
        ? 'applied'
        : pendingForMs !== undefined && pendingForMs > this.projectionFailedAfterMs()
          ? 'failed'
          : 'pending',
      revision: state.revision,
      appliedRevision: state.projectedRevision,
      attemptCount: state.projectionAttemptCount,
      requestedAt: state.projectionRequestedAt?.toISOString(),
      lastError: state.projectionLastError,
    };
  }

  private projectionFailedAfterMs() {
    const parsed = Number(process.env.WATCHLIST_PROJECTION_FAILED_AFTER_MS ?? 60_000);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 60_000;
  }

  /**
   * E3: recipients are selected from the Settings address book (`notification_routing`,
   * owned by alerts-service), never free-typed. Fail-open when the book is unreachable:
   * watchlist stays writable through an alerts outage — E2's availability guarantee —
   * and the broken-reference report catches up once the book is readable again.
   */
  private async assertRecipientsFromAddressBook(
    tenantId: string,
    notifications: AlertTypeNotifications,
  ) {
    const book = await this.fetchRecipientBook(tenantId);
    if (!book) {
      this.logger.warn(
        `Recipient address book unreachable for tenant=${tenantId}; accepting recipients unverified`,
      );
      return;
    }
    for (const contact of notifications?.whatsapp ?? []) {
      if (!book.has(`whatsapp:${normalizeRecipientContact('whatsapp', contact)}`)) {
        throw new BadRequestException(
          'WhatsApp recipients must be selected from the Settings recipient list',
        );
      }
    }
    for (const contact of notifications?.email ?? []) {
      if (!book.has(`email:${normalizeRecipientContact('email', contact)}`)) {
        throw new BadRequestException(
          'Email recipients must be selected from the Settings recipient list',
        );
      }
    }
  }

  private async recipientReferenceReport(
    tenantId: string,
    policy: WatchlistAlertPolicy,
  ): Promise<WatchlistRecipientReferenceReport | undefined> {
    const book = await this.fetchRecipientBook(tenantId);
    if (!book) {
      return undefined;
    }
    const missing: WatchlistRecipientReference[] = [];
    for (const contact of policy.notifications?.whatsapp ?? []) {
      if (!book.has(`whatsapp:${normalizeRecipientContact('whatsapp', contact)}`)) {
        missing.push({ channel: 'whatsapp', contact });
      }
    }
    for (const contact of policy.notifications?.email ?? []) {
      if (!book.has(`email:${normalizeRecipientContact('email', contact)}`)) {
        missing.push({ channel: 'email', contact });
      }
    }
    return { missing };
  }

  // ponytail: the book is refetched per read/update (admin-rate traffic); cache it if
  // this path ever runs hot.
  private async fetchRecipientBook(tenantId: string): Promise<Set<string> | null> {
    try {
      const settings = await this.sendAlerts<{
        recipients?: Array<{ channel?: unknown; contact?: unknown }>;
      }>('notification-routing.get', { tenantId });
      if (!Array.isArray(settings?.recipients)) {
        return null;
      }
      return new Set(
        settings.recipients
          .filter(
            (recipient): recipient is { channel: 'whatsapp' | 'email'; contact: string } =>
              (recipient?.channel === 'whatsapp' || recipient?.channel === 'email') &&
              typeof recipient?.contact === 'string',
          )
          .map(
            (recipient) =>
              `${recipient.channel}:${normalizeRecipientContact(recipient.channel, recipient.contact)}`,
          ),
      );
    } catch {
      return null;
    }
  }

  private async composeInitialPolicy(
    tenantId: string,
    legacyWhatsappSubscribers: WatchlistAlertPolicy['legacyWhatsappSubscribers'],
  ) {
    const fallback = DEFAULT_ALERT_TYPES.find((row) => row.key === 'watchlist_match');
    if (!fallback) {
      throw new Error('Default watchlist_match alert type is missing');
    }
    let current: AlertTypeDefinition = fallback;
    try {
      const rows = await this.sendAlerts<AlertTypeDefinition[]>('alert-types.list', { tenantId });
      current = rows.find((row) => row.key === 'watchlist_match') ?? fallback;
    } catch {
      this.logger.warn(
        `Alerts taxonomy unavailable while initializing watchlist policy for tenant=${tenantId}; using defaults`,
      );
    }
    return this.withLegacySubscribers(
      {
        key: 'watchlist_match',
        alertTypeKey: current.alertTypeKey ?? current.key,
        label: current.label,
        category: current.category ?? 'suspicious',
        enabled: current.enabled ?? true,
        defaultSeverity: current.defaultSeverity,
        severity: current.defaultSeverity,
        description: current.description,
        thresholds: current.thresholds,
        notifications: current.notifications ?? {},
        scope: current.scope,
        schedule: current.schedule,
        alertTags: current.alertTags,
      },
      legacyWhatsappSubscribers,
    );
  }

  private withLegacySubscribers(
    policy: WatchlistAlertPolicy,
    legacyWhatsappSubscribers: WatchlistAlertPolicy['legacyWhatsappSubscribers'] = [],
  ): WatchlistAlertPolicy {
    const legacyRecipients = (legacyWhatsappSubscribers ?? [])
      .filter((entry) => entry.active)
      .map((entry) => entry.phoneNumber)
      .filter((entry) => Boolean(entry?.trim()));
    return {
      ...policy,
      notifications: {
        ...(policy.notifications ?? {}),
        whatsapp: Array.from(
          new Set([...(policy.notifications?.whatsapp ?? []), ...legacyRecipients]),
        ),
        email: policy.notifications?.email ?? [],
      },
      legacyWhatsappSubscribers,
    };
  }

  private toAlertTypeProjection(policy: WatchlistAlertPolicy) {
    const { severity: _severity, legacyWhatsappSubscribers: _legacy, ...projection } = policy;
    return { ...projection, isDefault: true };
  }

  private createAlertsClient(): ClientProxy {
    return createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
      defaultHost: 'alerts-service',
    });
  }

  private async sendAlerts<T = unknown>(
    command: string,
    payload: Record<string, unknown>,
  ): Promise<T> {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required for internal service calls.');
    }
    const client = this.createAlertsClient();
    try {
      return await firstValueFrom(
        client
          .send<T>({ cmd: command }, { ...payload, internalToken })
          .pipe(timeout(this.alertsRpcTimeoutMs())),
      );
    } finally {
      await Promise.resolve(client.close?.()).catch(() => undefined);
    }
  }

  private alertsRpcTimeoutMs() {
    const parsed = Number(process.env.WATCHLIST_ALERTS_RPC_TIMEOUT_MS ?? 3_000);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 3_000;
  }
}
