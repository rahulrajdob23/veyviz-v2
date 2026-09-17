import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { readFileSync } from 'node:fs';
import { WebSocket, WebSocketServer } from 'ws';

export interface TenantWebSocket extends WebSocket {
  tenantId?: string;
  isAuthenticated?: boolean;
}

type RealtimeEnvelope = {
  kind: string;
  tenantId?: string;
  payload: Record<string, unknown>;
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
  private readonly alertEventChannel = process.env.ALERTS_EVENT_CHANNEL ?? 'alerts:realtime';
  private subscriber: Redis | null = null;
  private publisher: Redis | null = null;
  private wss: WebSocketServer | null = null;
  private redisStarting = false;
  private destroyed = false;
  private redisRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly redisRetryMs = 10_000;

  async onModuleInit() {
    if (!this.redisUrl) {
      this.logger.warn('REDIS_URL is not configured; websocket/realtime fanout is disabled.');
      return;
    }

    await this.connectRedis();
  }

  private async connectRedis() {
    if (this.destroyed || this.redisStarting || this.publisher || this.subscriber || !this.redisUrl)
      return;

    this.redisStarting = true;
    let publisher: Redis | null = null;
    let subscriber: Redis | null = null;
    try {
      publisher = this.createRedisClient('publisher');
      await publisher.connect();
      if (this.destroyed) return;

      subscriber = this.createRedisClient('subscriber');
      await subscriber.connect();
      if (this.destroyed) return;
      await subscriber.subscribe(this.alertEventChannel);
      if (this.destroyed) return;

      subscriber.on('message', (channel, message) => {
        if (channel !== this.alertEventChannel) return;
        this.handleRealtimeEvent(message).catch((error) => {
          // A rejection is not guaranteed to be an `Error`; the cast this replaces
          // logged `undefined` for a thrown string and threw again on `null`.
          this.logger.warn(
            `Failed to handle realtime event: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      });
      this.publisher = publisher;
      this.subscriber = subscriber;
      publisher = null;
      subscriber = null;
    } catch {
      if (!this.destroyed) {
        this.logger.warn(
          `Realtime Redis fanout is unavailable; retrying in ${this.redisRetryMs}ms`,
        );
        this.scheduleRedisRetry();
      }
    } finally {
      publisher?.disconnect();
      subscriber?.disconnect();
      this.redisStarting = false;
    }
  }

  private createRedisClient(role: 'publisher' | 'subscriber') {
    const client = new Redis(this.redisUrl, { lazyConnect: true });
    client.on('error', () => {
      if (!this.destroyed) this.logger.warn(`Realtime Redis ${role} connection error`);
    });
    return client;
  }

  private scheduleRedisRetry() {
    if (this.destroyed || this.redisRetryTimer) return;
    this.redisRetryTimer = setTimeout(() => {
      this.redisRetryTimer = null;
      void this.connectRedis();
    }, this.redisRetryMs);
    this.redisRetryTimer.unref?.();
  }

  setServer(wss: WebSocketServer) {
    this.wss = wss;
  }

  async onModuleDestroy() {
    this.destroyed = true;
    if (this.redisRetryTimer) clearTimeout(this.redisRetryTimer);
    this.redisRetryTimer = null;
    this.subscriber?.disconnect();
    this.publisher?.disconnect();
    this.subscriber = null;
    this.publisher = null;
  }

  broadcast(obj: Record<string, unknown>, tenantId?: string) {
    const kind = typeof obj?.kind === 'string' ? (obj.kind as string) : 'event';
    const payload = obj;
    const resolvedTenantId =
      (typeof tenantId === 'string' && tenantId.trim()) ||
      (typeof obj?.tenantId === 'string' && obj.tenantId.trim()) ||
      '';
    if (!resolvedTenantId) {
      return;
    }
    const envelope: RealtimeEnvelope = {
      kind,
      tenantId: resolvedTenantId,
      payload,
    };

    this.broadcastLocally(envelope, resolvedTenantId);
    if (this.publisher) {
      void this.publisher.publish(this.alertEventChannel, JSON.stringify(envelope)).catch(() => {
        if (!this.destroyed) this.logger.warn('Realtime Redis publish failed');
      });
    }
  }

  private broadcastLocally(envelope: RealtimeEnvelope, tenantId?: string) {
    if (!tenantId) return;
    const data = JSON.stringify(envelope);
    this.wss?.clients.forEach((raw: WebSocket) => {
      const client = raw as TenantWebSocket;
      if (client.readyState !== WebSocket.OPEN) return;
      if (client.tenantId !== tenantId) return;
      client.send(data);
    });
  }

  private async handleRealtimeEvent(message: string | Buffer) {
    const envelope = this.safeParse<RealtimeEnvelope>(message.toString());
    if (!envelope) return;
    const tenantId = envelope.tenantId;

    const payload = envelope.payload;
    if (!payload) {
      return;
    }

    const kind = envelope.kind;
    if (!kind) return;

    if (!payload['kind']) {
      payload['kind'] = kind;
    }
    if (!tenantId) return;
    this.broadcastLocally(envelope, tenantId);
  }

  private safeParse<T>(value: string) {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
}
