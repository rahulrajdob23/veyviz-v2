import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
// Type-only, so this one is erased at emit and loads nothing at runtime. Keep it `import type`
// rather than an inline `type` binding: that stays erased even if `verbatimModuleSyntax` is enabled.
import type { AppLocale, WatchlistAlertPolicy } from '@veyviz/shared';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type {
  WatchlistAlertPolicyUpdateInput,
  WatchlistCreateInput,
  WatchlistUpdateInput,
} from '../../dto/watchlist.dto';
import { AppI18nService } from '../../i18n/app-i18n.service';

/**
 * Watchlist reports what it stored plus whether the alerts sender has actually picked it up.
 * Owner-shaped (watchlist-service is the authority); the gateway only passes it through.
 */
export type WatchlistAlertPolicyResponse = {
  data: WatchlistAlertPolicy;
  projection: {
    status: 'applied' | 'pending' | 'failed';
    revision?: number;
    appliedRevision?: number;
    attemptCount?: number;
    requestedAt?: string;
    lastError?: string;
    reason?: 'no-mongo-authority';
  };
  /** E3 broken-reference report: recipients no longer present in the Settings book. */
  recipientReferences?: {
    missing: Array<{ channel: 'whatsapp' | 'email'; contact: string }>;
  };
};

type InternalPayload = {
  tenantId: string;
  locale?: AppLocale;
  internalToken?: string;
  [key: string]: unknown;
};

@Injectable()
export class WatchlistService {
  constructor(private readonly appI18n: AppI18nService) {}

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
      | 'watchlist.policy.get'
      | 'watchlist.policy.update',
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

  async getAlertPolicy(
    tenantId: string,
  ): Promise<WatchlistAlertPolicyResponse> {
    return this.sendWatchlist(
      'watchlist.policy.get',
      this.withInternalToken({
        tenantId,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  async updateAlertPolicy(
    tenantId: string,
    input: WatchlistAlertPolicyUpdateInput,
  ): Promise<WatchlistAlertPolicyResponse> {
    return this.sendWatchlist(
      'watchlist.policy.update',
      this.withInternalToken({
        tenantId,
        body: input,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }
}
