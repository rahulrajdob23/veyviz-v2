import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  DEFAULT_ALERT_TYPES,
  type AlertTypeDefinition,
  type AppLocale,
  type WatchlistAlertPolicy,
} from '@veyviz/shared';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type {
  WatchlistAlertPolicyUpdateInput,
  WatchlistCreateInput,
  WatchlistUpdateInput,
} from '../../dto/watchlist.dto';
import { AppI18nService } from '../../i18n/app-i18n.service';
import { AlertTypesService } from '../../services/alert-types.service';

type InternalPayload = {
  tenantId: string;
  locale?: AppLocale;
  internalToken?: string;
  [key: string]: unknown;
};

function extractAlertTypeRows(response: unknown): AlertTypeDefinition[] {
  if (Array.isArray(response)) {
    return response as AlertTypeDefinition[];
  }
  const data = (response as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(data) ? (data as AlertTypeDefinition[]) : [];
}

@Injectable()
export class WatchlistService {
  constructor(
    private readonly appI18n: AppI18nService,
    private readonly alertTypesService: AlertTypesService,
  ) {}

  private createWatchlistClient(): ClientProxy {
    return createInternalTcpClient({
      hostEnvKeys: ['WATCHLIST_SERVICE_HOST', 'WATCHLIST_HOST'],
      portEnvKeys: ['WATCHLIST_SERVICE_PORT', 'WATCHLIST_PORT'],
    });
  }

  private async sendWatchlist<TResponse>(
    command:
      | 'watchlist.list'
      | 'watchlist.create'
      | 'watchlist.get'
      | 'watchlist.delete'
      | 'watchlist.update'
      | 'watchlist.snapshot'
      | 'watchlist.changes'
      | 'watchlist.sync-config.get'
      | 'watchlist.sync-config.upsert'
      | 'watchlist.policy.upsert',
    payload: Record<string, unknown>,
  ): Promise<TResponse> {
    const client = this.createWatchlistClient();
    try {
      return await firstValueFrom(
        client.send<TResponse>({ cmd: command }, payload),
      );
    } finally {
      await Promise.resolve(client.close?.()).catch(() => undefined);
    }
  }

  private withInternalToken<T extends InternalPayload>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  list(tenantId: string) {
    return this.sendWatchlist(
      'watchlist.list',
      this.withInternalToken({
        tenantId,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  create(tenantId: string, input: WatchlistCreateInput) {
    return this.sendWatchlist(
      'watchlist.create',
      this.withInternalToken({
        tenantId,
        body: input,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  getById(tenantId: string, id: string) {
    return this.sendWatchlist(
      'watchlist.get',
      this.withInternalToken({
        tenantId,
        id,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  delete(tenantId: string, id: string) {
    return this.sendWatchlist(
      'watchlist.delete',
      this.withInternalToken({
        tenantId,
        id,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  update(tenantId: string, id: string, input: WatchlistUpdateInput) {
    return this.sendWatchlist(
      'watchlist.update',
      this.withInternalToken({
        tenantId,
        id,
        body: input,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  getSnapshot(tenantId: string) {
    return this.sendWatchlist(
      'watchlist.snapshot',
      this.withInternalToken({
        tenantId,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  listChanges(tenantId: string, after?: string, limit?: number) {
    return this.sendWatchlist(
      'watchlist.changes',
      this.withInternalToken({
        tenantId,
        after,
        limit,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  getSyncConfig(tenantId: string, clientId: string) {
    return this.sendWatchlist(
      'watchlist.sync-config.get',
      this.withInternalToken({
        tenantId,
        clientId,
      }),
    );
  }

  upsertSyncConfig(
    tenantId: string,
    clientId: string,
    input: Record<string, unknown>,
  ) {
    return this.sendWatchlist(
      'watchlist.sync-config.upsert',
      this.withInternalToken({
        tenantId,
        clientId,
        body: input,
      }),
    );
  }

  recordPolicyChange(tenantId: string, policy: WatchlistAlertPolicy) {
    return this.sendWatchlist(
      'watchlist.policy.upsert',
      this.withInternalToken({
        tenantId,
        body: policy,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  async getAlertPolicy(
    tenantId: string,
  ): Promise<{ data: WatchlistAlertPolicy }> {
    const [watchlistResult, alertTypesResponse] = await Promise.all([
      Promise.resolve(
        this.list(tenantId) as Promise<{
          whatsapp?: WatchlistAlertPolicy['legacyWhatsappSubscribers'];
        }>,
      ).catch(() => ({ whatsapp: [] })),
      Promise.resolve(this.alertTypesService.list(tenantId)).catch(() => []),
    ]);
    const watchlistResponse = watchlistResult as {
      whatsapp?: WatchlistAlertPolicy['legacyWhatsappSubscribers'];
    };
    const alertTypeRows = extractAlertTypeRows(alertTypesResponse);

    const current =
      alertTypeRows.find((row) => row.key === 'watchlist_match') ??
      DEFAULT_ALERT_TYPES.find((row) => row.key === 'watchlist_match');

    if (!current) {
      throw new Error('Default watchlist_match alert type is missing');
    }

    const legacyWhatsappRecipients = Array.from(
      new Set(
        (watchlistResponse?.whatsapp ?? [])
          .filter((entry) => entry.active)
          .map((entry) => entry.phoneNumber)
          .filter((entry): entry is string => Boolean(entry?.trim())),
      ),
    );
    const mergedWhatsappRecipients = Array.from(
      new Set([
        ...(current.notifications?.whatsapp ?? []),
        ...legacyWhatsappRecipients,
      ]),
    );

    return {
      data: {
        key: 'watchlist_match',
        alertTypeKey: current.alertTypeKey ?? current.key,
        label: current.label,
        category: current.category ?? 'suspicious',
        enabled: current.enabled ?? true,
        defaultSeverity: current.defaultSeverity,
        severity: current.defaultSeverity,
        description: current.description,
        thresholds: current.thresholds,
        scope: current.scope,
        schedule: current.schedule,
        alertTags: current.alertTags,
        notifications: {
          whatsapp: mergedWhatsappRecipients,
          email: current.notifications?.email ?? [],
        },
        legacyWhatsappSubscribers: watchlistResponse?.whatsapp ?? [],
      },
    };
  }

  async updateAlertPolicy(
    tenantId: string,
    input: WatchlistAlertPolicyUpdateInput,
  ): Promise<{ data: WatchlistAlertPolicy }> {
    const existingList = extractAlertTypeRows(
      await this.alertTypesService.list(tenantId),
    );
    const existing = existingList.find((row) => row.key === 'watchlist_match');
    const current = (await this.getAlertPolicy(tenantId)).data;

    const payload = {
      key: 'watchlist_match',
      alertTypeKey:
        input.alertTypeKey ?? current.alertTypeKey ?? 'watchlist_match',
      label: input.label ?? current.label,
      category: current.category ?? 'suspicious',
      enabled: input.enabled ?? current.enabled,
      defaultSeverity: input.defaultSeverity ?? current.defaultSeverity,
      description: input.description ?? current.description,
      thresholds: input.thresholds ?? current.thresholds,
      notifications: input.notifications ?? current.notifications,
      scope: input.scope ?? current.scope,
      schedule: input.schedule ?? current.schedule,
      alertTags: input.alertTags ?? current.alertTags,
      isDefault: true,
    };

    if (existing?.id) {
      await this.alertTypesService.update(existing.id, payload, tenantId);
    } else {
      await this.alertTypesService.create(payload, tenantId);
    }

    const updated = await this.getAlertPolicy(tenantId);
    await this.recordPolicyChange(tenantId, updated.data);
    return updated;
  }
}
