import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { WebSocket, WebSocketServer } from 'ws';
import type { WsTicketScope } from './ws-ticket-store';

export interface TenantWebSocket extends WebSocket {
  tenantId?: string;
  sessionSid?: string;
  sessionJti?: string;
  principalSub?: string;
  ticketScope?: WsTicketScope;
  isAuthenticated?: boolean;
}

type SharedRealtimeEnvelope = {
  kind: string;
  tenantId?: string;
  payload?: Record<string, unknown>;
};

// What the IAM authority actually publishes on this channel is a
// LiveReaderSecurityEvent: it is keyed by `type`, and it carries session
// identifiers only as sha256 hashes (services/iam/src/domain/live-reader-security-event.ts).
// `kind: 'revocation'` with raw sid/jti is the older shape; both are accepted so
// neither side of a rollout leaves a revoked operator's socket open.
const SESSION_REVOKED_EVENT = 'iam.live-reader.session-revoked.v1';
const TENANT_SESSIONS_REVOKED_EVENT =
  'iam.live-reader.tenant-sessions-revoked.v1';
const PRINCIPAL_INVALIDATED_EVENT =
  'iam.live-reader.principal-authorization-invalidated.v1';
const LEGACY_REVOCATION_EVENT = 'revocation';

type RevocationEnvelope = {
  kind?: string;
  type?: string;
  tenantId?: string;
  sid?: string | null;
  jti?: string | null;
  sidHash?: string | null;
  jtiHash?: string | null;
};

type ForensicsRealtimeEnvelope = {
  kind: 'forensics.search';
  tenantId?: string;
  sid?: string | null;
  jti?: string | null;
  sub?: string | null;
  payload?: Record<string, unknown>;
};

type RealtimeTarget = {
  tenantId?: string;
  scopes?: WsTicketScope[];
  sessionSid?: string;
  sessionJti?: string;
  principalSub?: string;
};

const resolveRealtimeRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE', 'WATCHLIST_REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL', 'WATCHLIST_REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });

@Injectable()
export class RealtimeWsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeWsService.name);
  private readonly redisUrl = resolveRealtimeRedisUrl();
  private readonly alertEventChannel =
    process.env.ALERTS_EVENT_CHANNEL ?? 'alerts:realtime';
  private readonly forensicsEventChannel =
    process.env.FORENSICS_EVENT_CHANNEL ?? 'forensics:realtime';
  private readonly revocationChannel =
    process.env.IAM_REVOCATION_CHANNEL?.trim() || 'iam:revocations';
  private subscriber: Redis | null = null;
  private publisher: Redis | null = null;
  private wss: WebSocketServer | null = null;

  setServer(wss: WebSocketServer) {
    this.wss = wss;
  }

  async onModuleInit() {
    if (process.env.ENABLE_GATEWAY_ALERTS_WS !== 'true') {
      this.logger.log(
        'Gateway realtime ws service disabled by ENABLE_GATEWAY_ALERTS_WS flag.',
      );
      return;
    }

    if (!this.redisUrl) {
      this.logger.warn(
        'REDIS_URL is not configured; cross-instance alert fanout is disabled.',
      );
      return;
    }

    const subscriber = new Redis(this.redisUrl, { lazyConnect: true });
    const publisher = new Redis(this.redisUrl, { lazyConnect: true });
    await subscriber.connect();
    await publisher.connect();
    await subscriber.subscribe(
      this.alertEventChannel,
      this.forensicsEventChannel,
      this.revocationChannel,
    );
    subscriber.on('message', (channel, message) => {
      if (channel === this.alertEventChannel) {
        this.handleAlertEvent(message).catch((error) => {
          this.logger.warn(
            `Failed processing alert realtime event: ${(error as Error).message}`,
          );
        });
        return;
      }
      if (channel === this.forensicsEventChannel) {
        this.handleForensicsEvent(message).catch((error) => {
          this.logger.warn(
            `Failed processing forensics realtime event: ${(error as Error).message}`,
          );
        });
        return;
      }
      if (channel === this.revocationChannel) {
        this.handleRevocationEvent(message).catch((error) => {
          this.logger.warn(
            `Failed processing revocation realtime event: ${(error as Error).message}`,
          );
        });
      }
    });
    this.subscriber = subscriber;
    this.publisher = publisher;
  }

  async onModuleDestroy() {
    await this.subscriber?.quit();
    await this.publisher?.quit();
    this.subscriber = null;
    this.publisher = null;
  }

  broadcast(obj: unknown, target: RealtimeTarget = {}) {
    const tenantId = target.tenantId?.trim();
    if (!tenantId) {
      return;
    }

    const data = JSON.stringify(obj);
    this.wss?.clients.forEach((raw: WebSocket) => {
      const client = raw as TenantWebSocket;
      if (client.readyState !== WebSocket.OPEN) return;
      if (client.tenantId !== tenantId) return;
      if (
        target.scopes?.length &&
        (!client.ticketScope || !target.scopes.includes(client.ticketScope))
      ) {
        return;
      }
      if (
        target.sessionSid &&
        (!client.sessionSid || client.sessionSid !== target.sessionSid)
      ) {
        return;
      }
      if (
        target.sessionJti &&
        (!client.sessionJti || client.sessionJti !== target.sessionJti)
      ) {
        return;
      }
      if (
        target.principalSub &&
        (!client.principalSub || client.principalSub !== target.principalSub)
      ) {
        return;
      }
      client.send(data);
    });
  }

  async publishForensicsSearch(
    payload: Record<string, unknown>,
    target: Pick<
      RealtimeTarget,
      'tenantId' | 'sessionSid' | 'sessionJti' | 'principalSub'
    >,
  ) {
    const envelope: ForensicsRealtimeEnvelope = {
      kind: 'forensics.search',
      tenantId: target.tenantId,
      sid: target.sessionSid ?? null,
      jti: target.sessionJti ?? null,
      sub: target.principalSub ?? null,
      payload,
    };

    if (!this.publisher) {
      this.broadcast(
        {
          kind: 'forensics.search',
          search: payload,
        },
        {
          tenantId: target.tenantId,
          scopes: ['forensics'],
          sessionSid: target.sessionSid,
          sessionJti: target.sessionJti,
          principalSub: target.principalSub,
        },
      );
      return;
    }

    try {
      await this.publisher.publish(
        this.forensicsEventChannel,
        JSON.stringify(envelope),
      );
    } catch (error) {
      this.logger.warn(
        `Failed publishing forensics realtime event: ${(error as Error).message}`,
      );
      this.broadcast(
        {
          kind: 'forensics.search',
          search: payload,
        },
        {
          tenantId: target.tenantId,
          scopes: ['forensics'],
          sessionSid: target.sessionSid,
          sessionJti: target.sessionJti,
          principalSub: target.principalSub,
        },
      );
    }
  }

  private async handleAlertEvent(message: string | Buffer) {
    const envelope = this.safeParse<SharedRealtimeEnvelope>(
      this.alertEventChannel,
      message.toString(),
    );
    if (!envelope) {
      return;
    }
    const payload = envelope.payload;
    if (!payload || typeof payload !== 'object') {
      return;
    }
    if (envelope.kind === 'alert') {
      this.broadcast(payload, {
        tenantId: envelope.tenantId,
        scopes: ['alerts', 'dashboard'],
      });
      return;
    }
    if (envelope.kind === 'occupancy') {
      this.broadcast(payload, {
        tenantId: envelope.tenantId,
        scopes: ['dashboard'],
      });
      return;
    }
    if (envelope.kind === 'lnpr_update') {
      this.broadcast(payload, {
        tenantId: envelope.tenantId,
        scopes: ['lnpr'],
      });
    }
  }

  private async handleForensicsEvent(message: string | Buffer) {
    const envelope = this.safeParse<ForensicsRealtimeEnvelope>(
      this.forensicsEventChannel,
      message.toString(),
    );
    if (!envelope || envelope.kind !== 'forensics.search') {
      return;
    }
    const payload = envelope.payload;
    if (!payload || typeof payload !== 'object') {
      return;
    }
    this.broadcast(
      {
        kind: 'forensics.search',
        search: payload,
      },
      {
        tenantId: envelope.tenantId,
        scopes: ['forensics'],
        sessionSid: envelope.sid?.trim() || undefined,
        sessionJti: envelope.jti?.trim() || undefined,
        principalSub: envelope.sub?.trim() || undefined,
      },
    );
  }

  private async handleRevocationEvent(message: string | Buffer) {
    const event = this.safeParse<RevocationEnvelope>(
      this.revocationChannel,
      message.toString(),
    );
    if (!event) return;

    // Every early return below used to be silent, and each one is a revoked
    // operator whose websocket stays open with nothing anywhere saying so. An
    // envelope this handler cannot act on is a failure, not a no-op, so it is
    // logged - the only exception is a permission reduction, which deliberately
    // closes nothing because the socket carries no permission of its own and
    // every request re-resolves authorization.
    const type = event.type?.trim() || event.kind?.trim();
    if (type === PRINCIPAL_INVALIDATED_EVENT) return;
    const revokesEverySession = type === TENANT_SESSIONS_REVOKED_EVENT;
    if (
      !revokesEverySession &&
      type !== SESSION_REVOKED_EVENT &&
      type !== LEGACY_REVOCATION_EVENT
    ) {
      this.logger.warn(
        `Ignored a revocation envelope of unhandled type "${type ?? 'missing'}"; no websocket was closed.`,
      );
      return;
    }

    const tenantId = event.tenantId?.trim();
    if (!tenantId) {
      this.logger.warn(
        `Ignored a "${type}" revocation envelope with no tenantId; no websocket was closed.`,
      );
      return;
    }

    const sid = event.sid?.trim();
    const jti = event.jti?.trim();
    const sidHash = event.sidHash?.trim();
    const jtiHash = event.jtiHash?.trim();
    if (!revokesEverySession && !sid && !jti && !sidHash && !jtiHash) {
      this.logger.warn(
        `Ignored a "${type}" revocation envelope for tenant ${tenantId} carrying no session identifier; no websocket was closed.`,
      );
      return;
    }

    this.wss?.clients.forEach((raw: WebSocket) => {
      const client = raw as TenantWebSocket;
      if (client.readyState !== WebSocket.OPEN) return;
      if (client.tenantId !== tenantId) return;

      const matched =
        revokesEverySession ||
        (sid && client.sessionSid === sid) ||
        (jti && client.sessionJti === jti) ||
        (sidHash && this.opaqueSessionHash(client.sessionSid) === sidHash) ||
        (jtiHash && this.opaqueSessionHash(client.sessionJti) === jtiHash);
      if (matched) {
        try {
          client.close(4003, 'session revoked');
        } catch {
          // ignore close race
        }
      }
    });
  }

  // Mirrors opaqueSecurityHash in services/iam/src/domain/live-reader-security-event.ts:
  // the IAM authority never puts a raw session id on the wire, so matching a live
  // socket against a revocation means hashing the socket's id the same way.
  private opaqueSessionHash(value: string | undefined) {
    const normalized = value?.trim();
    if (!normalized) return undefined;
    return `sha256:${createHash('sha256').update(normalized, 'utf8').digest('hex')}`;
  }

  private safeParse<T>(channel: string, value: string) {
    try {
      return JSON.parse(value) as T;
    } catch (error) {
      // Dropping the envelope is right - a half-read message must not be
      // broadcast - but doing it in silence is not. Every other failure in this
      // file is logged, and the three callers here are an alert that never
      // reaches a phone, a forensics result that never appears, and a REVOCATION
      // that never closes the revoked operator's socket. An unparseable
      // revocation is a session that stays open, and nothing said so.
      this.logger.warn(
        `Discarded unparseable realtime envelope on ${channel}: ${(error as Error).message}`,
      );
      return null;
    }
  }
}
