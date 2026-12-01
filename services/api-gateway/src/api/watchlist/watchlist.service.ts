import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
// Type-only, so this one is erased at emit and loads nothing at runtime. Keep it `import type`
// rather than an inline `type` binding: that stays erased even if `verbatimModuleSyntax` is enabled.
import type { WatchlistAlertPolicy } from '@veyviz/shared';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type {
  WatchlistAlertPolicyUpdateInput,
  WatchlistCreateInput,
  WatchlistUpdateInput,
} from '../../dto/watchlist.dto';
import { AppI18nService } from '../../i18n/app-i18n.service';
import { withInternalToken } from '../../common/internal-payload';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { resolvePrincipalCameraScope } from '../../common/request-principal';
import type { RequestUser } from '../../auth/types';
import { WATCHLIST_RECOGNITION_COMMAND, WATCHLIST_RECOGNITION_PERMISSION, WatchlistRecognitionReceiptSchema, type WatchlistRecognition } from '@veyviz/contracts/dist/watchlist-recognition-v1';
import { sendNestTcpInternalRpc } from '../../common/internal-rpc-client';
import { throwRpcHttpException } from '../../common/rpc-http-error';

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

@Injectable()
export class WatchlistService {
  constructor(private readonly appI18n: AppI18nService,
    @Optional() private readonly permissionsResolver?: PermissionsResolverService) {}

  async ingestRecognition(tenantId: string, body: WatchlistRecognition, user?: RequestUser, sourceIp?: string) {
    if (!this.permissionsResolver || user?.principalType !== 'client' || user.authnMethod !== 'service-client-mtls' ||
        !user.sub || user.tenantId !== tenantId || body.tenantId !== tenantId) {
      throw new ForbiddenException('Watchlist recognition requires its customer machine certificate');
    }
    const allowed = await this.permissionsResolver.resolveAllowedCameraIds(
      tenantId, 'client', [user.sub], WATCHLIST_RECOGNITION_PERMISSION, sourceIp, undefined, { operation: 'mutation' },
    );
    if (!allowed.includes(body.registryId)) throw new ForbiddenException('Watchlist camera access denied');
    const client = this.createWatchlistClient();
    try {
      const result = await sendNestTcpInternalRpc(client, {
        command: WATCHLIST_RECOGNITION_COMMAND,
        tenantId,
        payload: withInternalToken({ tenantId, body }),
      }, { timeoutMs: 5_000 });
      const receipt = WatchlistRecognitionReceiptSchema.parse(result);
      if (receipt.data.recognitionId !== body.recognitionId) throw new Error('Recognition receipt does not match request');
      return receipt;
    } catch (error) {
      throwRpcHttpException(error, { fallbackMessage: 'Watchlist recognition save has not been confirmed' });
    } finally {
      await Promise.resolve(client.close?.()).catch(() => undefined);
    }
  }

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

  async list(tenantId: string, siteId?: string, user?: RequestUser, sourceIp?: string, personId?: string) {
    const allowedCameraIds = this.permissionsResolver
      ? (await resolvePrincipalCameraScope(this.permissionsResolver, tenantId, 'watchlist.people.read', user, sourceIp)) ?? []
      : [];
    return this.sendWatchlist(
      'watchlist.list',
      withInternalToken({
        tenantId,
        siteId,
        ...(personId ? { personId } : {}),
        allowedCameraIds,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  create(tenantId: string, input: WatchlistCreateInput) {
    return this.sendWatchlist(
      'watchlist.create',
      withInternalToken({
        tenantId,
        body: input,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  getById(tenantId: string, id: string) {
    return this.sendWatchlist(
      'watchlist.get',
      withInternalToken({
        tenantId,
        id,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  delete(tenantId: string, id: string) {
    return this.sendWatchlist(
      'watchlist.delete',
      withInternalToken({
        tenantId,
        id,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  update(tenantId: string, id: string, input: WatchlistUpdateInput) {
    return this.sendWatchlist(
      'watchlist.update',
      withInternalToken({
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
      withInternalToken({
        tenantId,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }

  listChanges(tenantId: string, after?: string, limit?: number) {
    return this.sendWatchlist(
      'watchlist.changes',
      withInternalToken({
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
      withInternalToken({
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
      withInternalToken({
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
      withInternalToken({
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
      withInternalToken({
        tenantId,
        body: input,
        locale: this.appI18n.currentLocale(),
      }),
    );
  }
}
