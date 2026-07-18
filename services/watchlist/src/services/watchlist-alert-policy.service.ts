import { Injectable, Logger } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { Interval } from '@nestjs/schedule';
import {
  DEFAULT_ALERT_TYPES,
  type AlertTypeDefinition,
  type WatchlistAlertPolicy,
} from '@veyviz/shared';
import { firstValueFrom, timeout } from 'rxjs';
import {
  WatchlistAlertPolicySchema,
  type WatchlistAlertPolicyUpdateInput,
} from '../dto/watchlist.dto';
import { WatchlistStore, type WatchlistPolicyProjection } from './watchlist.store';

@Injectable()
export class WatchlistAlertPolicyService {
  private readonly logger = new Logger(WatchlistAlertPolicyService.name);
  private dispatching = false;

  constructor(private readonly store: WatchlistStore) {}

  async get(tenantId: string): Promise<{ data: WatchlistAlertPolicy }> {
    const legacyWhatsappSubscribers = await this.store.listSubscribers(tenantId);
    let policy = await this.store.getPolicy(tenantId);
    if (!policy?.notifications) {
      policy = await this.composeInitialPolicy(tenantId, legacyWhatsappSubscribers);
      await this.store.upsertPolicy(tenantId, policy);
      await this.dispatchForTenant(tenantId);
    }
    return {
      data: this.withLegacySubscribers(policy, legacyWhatsappSubscribers),
    };
  }

  async update(
    tenantId: string,
    input: WatchlistAlertPolicyUpdateInput,
  ): Promise<{ data: WatchlistAlertPolicy }> {
    const current = (await this.get(tenantId)).data;
    const policy = WatchlistAlertPolicySchema.parse({
      key: 'watchlist_match',
      alertTypeKey: input.alertTypeKey ?? current.alertTypeKey ?? 'watchlist_match',
      label: input.label ?? current.label,
      category: current.category ?? 'suspicious',
      enabled: input.enabled ?? current.enabled,
      defaultSeverity: input.defaultSeverity ?? current.defaultSeverity,
      severity: input.defaultSeverity ?? current.defaultSeverity,
      description: input.description ?? current.description,
      thresholds: input.thresholds ?? current.thresholds,
      notifications: input.notifications ?? current.notifications,
      scope: input.scope ?? current.scope,
      schedule: input.schedule ?? current.schedule,
      alertTags: input.alertTags ?? current.alertTags,
    });

    await this.store.upsertPolicy(tenantId, policy);
    await this.dispatchForTenant(tenantId);
    return this.get(tenantId);
  }

  @Interval(5_000)
  async dispatchPending() {
    if (this.dispatching) {
      return;
    }
    this.dispatching = true;
    try {
      for (let count = 0; count < 20; count += 1) {
        const projection = await this.store.claimPolicyProjection();
        if (!projection) {
          break;
        }
        await this.project(projection);
      }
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
    return ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: process.env.ALERTS_SERVICE_HOST?.trim() || 'alerts-service',
        port: Number(process.env.ALERTS_SERVICE_PORT ?? 7001),
      },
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
