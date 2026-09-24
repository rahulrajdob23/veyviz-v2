import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { withInternalToken } from '../common/internal-payload';
import { OperatorSiteFactSnapshotSchema } from '@veyviz/contracts/dist/operator-facts';
import { firstValueFrom, timeout } from 'rxjs';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { WebSocket } from 'ws';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import {
  DashboardStatsAuthorizer,
  type StatsIdentity,
  type StatsScope,
  type StatsSection,
} from './dashboard-stats-authorizer';
import { openStatsCursor, sealStatsCursor } from './dashboard-stats-frames';

const STREAM = 'dashboard:analytics:changes:v1';
const EPOCH = 'dashboard:analytics:epoch:v1';
const historyResponse = z
  .object({
    readAt: z.string().datetime(),
    truncated: z.boolean(),
    points: z
      .array(
        z
          .object({
            changeId: z.string().min(1),
            sourceEventId: z.string().min(1).optional(),
            perimeterId: z.string().min(1),
            cameraId: z.string().min(1),
            siteId: z.string().min(1),
            observedAt: z.string().datetime(),
            count: z.number().int().nonnegative().safe(),
            calibrationVersion: z.number().int().positive().optional(),
            objectClass: z.enum(['person', 'vehicle', 'bag', 'any']).optional(),
            observationConflict: z.boolean(),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();
const inbound = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('dashboard.subscribe.v1'),
      subscriptionId: z.string().uuid(),
      generation: z.number().int().positive().safe(),
      siteId: z.string().min(1).max(128),
      sections: z.array(z.string()).min(1).max(4),
      history: z
        .object({
          from: z.string().datetime(),
          to: z.string().datetime(),
          mode: z.enum(['rolling', 'fixed']),
          maxBuckets: z.number().int().min(1).max(500),
        })
        .strict()
        .optional(),
      resumeCursor: z.string().max(2048).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('dashboard.unsubscribe.v1'),
      subscriptionId: z.string().uuid(),
    })
    .strict(),
]);
type Subscribe = Extract<
  z.infer<typeof inbound>,
  { kind: 'dashboard.subscribe.v1' }
>;
type Change = {
  epoch: string;
  tenantId: string;
  siteId: string;
  cameraId: string;
  section: string;
  changeId: string;
};
type Subscription = {
  socket: WebSocket;
  identity: StatsIdentity;
  scope: StatsScope;
  request: Subscribe;
  seq: number;
  active: boolean;
  bootstrapping: boolean;
  pending: Set<StatsSection>;
  chain: Promise<void>;
  cursorId: string;
  freshnessTimer?: NodeJS.Timeout;
};

@Injectable()
export class DashboardStatsSubscriptions
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DashboardStatsSubscriptions.name);
  private readonly owner = createInternalTcpClient({
    hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
    portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
  });
  private readonly redisUrl = resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE', 'WATCHLIST_REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL', 'WATCHLIST_REDIS_URL'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  private redis: Redis | null = null;
  private running = false;
  private ready = false;
  private epoch = '';
  private lastId = '0-0';
  private readonly subscriptions = new Set<Subscription>();
  private readonly bySocket = new WeakMap<WebSocket, Subscription>();
  private readonly selectionVersion = new WeakMap<WebSocket, number>();

  constructor(private readonly authorizer: DashboardStatsAuthorizer) {}

  async onModuleInit() {
    if (!this.redisUrl) return;
    const redis = new Redis(this.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    redis.on('error', () => undefined);
    this.redis = redis;
    this.running = true;
    try {
      await redis.connect();
      this.epoch = (await redis.get(EPOCH)) ?? '';
      const latest = await redis.xrevrange(STREAM, '+', '-', 'COUNT', 1);
      this.lastId = latest[0]?.[0] ?? '0-0';
      this.ready = Boolean(this.epoch);
    } catch {
      this.logger.warn('Dashboard stats transport unavailable');
    }
    void this.readLoop();
  }

  async onModuleDestroy() {
    this.running = false;
    this.ready = false;
    for (const sub of this.subscriptions) sub.active = false;
    this.subscriptions.clear();
    this.redis?.disconnect();
    this.redis = null;
  }

  attach(socket: WebSocket, identity: StatsIdentity) {
    socket.on('message', (raw) => {
      void this.handle(socket, identity, raw.toString());
    });
    socket.on('close', () => this.remove(socket));
  }

  private async handle(
    socket: WebSocket,
    identity: StatsIdentity,
    raw: string,
  ) {
    if (Buffer.byteLength(raw) > 16 * 1024) {
      socket.close(1009);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      socket.close(1008);
      return;
    }
    const result = inbound.safeParse(parsed);
    if (!result.success) {
      socket.close(1008);
      return;
    }
    const request = result.data;
    const selectionVersion = (this.selectionVersion.get(socket) ?? 0) + 1;
    this.selectionVersion.set(socket, selectionVersion);
    if (request.kind === 'dashboard.unsubscribe.v1') {
      if (
        this.bySocket.get(socket)?.request.subscriptionId ===
        request.subscriptionId
      )
        this.remove(socket);
      return;
    }
    this.remove(socket);
    if (!this.ready || !this.redis || Date.now() >= identity.expiresAt) {
      socket.close(1013);
      return;
    }
    if (
      request.sections.some(
        (s: string) => s !== 'areas' && s !== 'area-history',
      )
    ) {
      this.reject(socket, request, 'unsupported_version');
      return;
    }
    if (
      request.sections.includes('area-history') &&
      (!request.history ||
        Date.parse(request.history.to) <= Date.parse(request.history.from) ||
        Date.parse(request.history.to) - Date.parse(request.history.from) >
          86_400_000)
    ) {
      this.reject(socket, request, 'invalid_subscription');
      return;
    }
    let scope: StatsScope | null;
    try {
      scope = await this.authorizer.authorize(
        identity,
        request.siteId,
        request.sections as StatsSection[],
      );
    } catch {
      scope = null;
    }
    if (this.selectionVersion.get(socket) !== selectionVersion) return;
    if (!scope || socket.readyState !== WebSocket.OPEN) {
      this.reject(socket, request, 'denied');
      return;
    }
    const sub: Subscription = {
      socket,
      identity,
      scope,
      request,
      seq: 0,
      active: true,
      bootstrapping: true,
      pending: new Set(),
      chain: Promise.resolve(),
      cursorId: this.lastId,
    };
    this.bySocket.set(socket, sub);
    this.subscriptions.add(sub); // Buffer stream changes before owner snapshot reads.
    if (request.resumeCursor) {
      const cursor = openStatsCursor(scope, request.resumeCursor);
      if (!cursor || cursor.epoch !== this.epoch)
        this.send(sub, 'resync_required', {
          reason: !cursor ? 'authorization_changed' : 'epoch_changed',
        });
    }
    this.send(sub, 'hello', {});
    this.send(sub, 'subscribed', {
      siteId: scope.siteId,
      sections: scope.sections,
    });
    void this.bootstrap(sub);
  }

  private async bootstrap(sub: Subscription) {
    try {
      const parts: Array<{
        section: StatsSection;
        sectionVersion: string;
        payload: unknown;
      }> = [];
      for (const section of sub.scope.sections) {
        const payload = await this.readSection(sub, section);
        if (!sub.active) return;
        const sectionVersion = randomUUID();
        const key = section === 'areas' ? 'areas' : 'points';
        const rows = (payload as Record<string, unknown>)[key];
        if (!Array.isArray(rows)) throw new Error('invalid owner section');
        for (let i = 0; i < Math.max(rows.length, 1); i += 32) {
          parts.push({
            section,
            sectionVersion,
            payload: { [key]: rows.slice(i, i + 32) },
          });
        }
      }
      if (
        parts.length > 128 ||
        Buffer.byteLength(JSON.stringify(parts)) > 2 * 1024 * 1024
      )
        throw new Error('snapshot too large');
      const confirmed = await this.authorizer.authorize(
        sub.identity,
        sub.scope.siteId,
        sub.scope.sections,
      );
      if (
        !confirmed ||
        JSON.stringify(confirmed.camerasBySection) !==
          JSON.stringify(sub.scope.camerasBySection)
      ) {
        this.reset(sub, 'authorization_changed');
        return;
      }
      const snapshotId = randomUUID();
      this.send(sub, 'snapshot.begin', { snapshotId, parts: parts.length });
      for (let index = 0; index < parts.length; index++) {
        this.send(sub, 'snapshot.part', {
          snapshotId,
          parts: parts.length,
          index,
          ...parts[index],
          siteId: sub.scope.siteId,
        });
      }
      this.send(sub, 'snapshot.end', { snapshotId, parts: parts.length });
      while (sub.pending.size && sub.active) {
        const changed = [...sub.pending];
        sub.pending.clear();
        for (const section of changed) await this.refresh(sub, section);
      }
      sub.bootstrapping = false;
      let barrier: Promise<void>;
      do {
        barrier = sub.chain;
        await barrier;
      } while (barrier !== sub.chain && sub.active);
      if (sub.active)
        this.send(sub, 'caught_up', {
          cursor: sealStatsCursor(sub.scope, this.epoch, sub.cursorId),
        });
    } catch {
      if (sub.active) {
        this.send(sub, 'error', {
          code: 'source_unavailable',
          retryAllowed: true,
        });
        this.remove(sub.socket);
        sub.socket.close(1013);
      }
    }
  }

  private async readSection(
    sub: Subscription,
    section: StatsSection,
  ): Promise<unknown> {
    const payload = withInternalToken({
      tenantId: sub.scope.tenantId,
      siteId: sub.scope.siteId,
      allowedCameraIds: sub.scope.camerasBySection[section],
      ...(section === 'area-history'
        ? {
            from: sub.request.history!.from,
            to: sub.request.history!.to,
            limit: sub.request.history!.maxBuckets,
          }
        : {}),
    });
    const command =
      section === 'areas'
        ? 'analytics.operator_facts.current'
        : 'analytics.dashboard.areas.history';
    const data = await firstValueFrom(
      this.owner.send<unknown>({ cmd: command }, payload).pipe(timeout(5_000)),
    );
    if (section === 'areas') {
      const parsed = OperatorSiteFactSnapshotSchema.parse(data);
      if (
        parsed.tenantId !== sub.scope.tenantId ||
        parsed.siteId !== sub.scope.siteId
      )
        throw new Error('owner scope mismatch');
      clearTimeout(sub.freshnessTimer);
      const nextExpiry = Math.min(
        ...parsed.areas
          .filter(
            (fact) =>
              fact.status === 'available' && fact.quality.state === 'good',
          )
          .map((fact) => Date.parse(fact.observedAt!) + 5 * 60_000 + 1),
      );
      if (Number.isFinite(nextExpiry))
        sub.freshnessTimer = setTimeout(
          () => {
            if (!sub.active) return;
            if (sub.bootstrapping) sub.pending.add('areas');
            else
              sub.chain = sub.chain
                .then(() => this.refresh(sub, 'areas'))
                .catch(() => this.failSource(sub));
          },
          Math.max(1, nextExpiry - Date.now()),
        );
      return { areas: parsed.areas };
    }
    const parsed = historyResponse.parse(data);
    if (parsed.truncated) throw new Error('truncated history');
    const allowed = new Set(sub.scope.camerasBySection[section]);
    const points = parsed.points;
    if (
      points.some(
        (p) => p.siteId !== sub.scope.siteId || !allowed.has(p.cameraId),
      )
    )
      throw new Error('owner history scope mismatch');
    return { points };
  }

  private async refresh(sub: Subscription, section: StatsSection) {
    if (!sub.active || Date.now() >= sub.scope.expiresAt) {
      this.remove(sub.socket);
      sub.socket.close(4003);
      return;
    }
    const next = await this.authorizer.authorize(
      sub.identity,
      sub.scope.siteId,
      sub.scope.sections,
    );
    if (
      !next ||
      JSON.stringify(next.camerasBySection) !==
        JSON.stringify(sub.scope.camerasBySection)
    ) {
      this.send(sub, 'resync_required', { reason: 'authorization_changed' });
      this.remove(sub.socket);
      sub.socket.close(4003);
      return;
    }
    const payload = await this.readSection(sub, section);
    if (!sub.active) return;
    this.send(sub, 'section.replace', {
      siteId: sub.scope.siteId,
      section,
      sectionVersion: randomUUID(),
      cursor: sealStatsCursor(sub.scope, this.epoch, sub.cursorId),
      payload,
    });
  }

  private async readLoop() {
    while (this.running && this.redis) {
      try {
        if (this.redis.status === 'wait' || this.redis.status === 'end')
          await this.redis.connect();
        const currentEpoch = (await this.redis.get(EPOCH)) ?? '';
        if (!currentEpoch || currentEpoch !== this.epoch) {
          this.resetAll('epoch_changed');
          this.epoch = currentEpoch;
          this.lastId =
            (
              await this.redis.xrevrange(STREAM, '+', '-', 'COUNT', 1)
            )[0]?.[0] ?? '0-0';
          this.ready = Boolean(currentEpoch);
          if (!currentEpoch)
            await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        const oldest = await this.redis.xrange(STREAM, '-', '+', 'COUNT', 1);
        if (
          oldest[0] &&
          this.lastId !== '0-0' &&
          compareIds(oldest[0][0], this.lastId) > 0
        ) {
          this.resetAll('buffer_overflow');
          this.lastId =
            (
              await this.redis.xrevrange(STREAM, '+', '-', 'COUNT', 1)
            )[0]?.[0] ?? '0-0';
        }
        const batch = await this.redis.xread(
          'COUNT',
          100,
          'BLOCK',
          1000,
          'STREAMS',
          STREAM,
          this.lastId,
        );
        for (const [, entries] of batch ?? [])
          for (const [id, fields] of entries) {
            this.lastId = id;
            const event = Object.fromEntries(
              Array.from({ length: fields.length / 2 }, (_, i) => [
                fields[i * 2],
                fields[i * 2 + 1],
              ]),
            ) as Change;
            if (event.section === 'reset') {
              this.resetAll('epoch_changed');
              this.epoch = event.epoch;
              continue;
            }
            if (event.epoch !== this.epoch || event.section !== 'areas')
              continue;
            for (const sub of this.subscriptions) {
              if (
                event.tenantId !== sub.scope.tenantId ||
                event.siteId !== sub.scope.siteId
              )
                continue;
              sub.cursorId = id;
              for (const section of sub.scope.sections) {
                if (
                  !sub.scope.camerasBySection[section].includes(event.cameraId)
                )
                  continue;
                if (sub.bootstrapping) {
                  sub.pending.add(section);
                  if (sub.pending.size > 128)
                    this.reset(sub, 'buffer_overflow');
                } else {
                  sub.chain = sub.chain
                    .then(() => this.refresh(sub, section))
                    .catch(() => this.failSource(sub));
                }
              }
            }
          }
      } catch {
        this.ready = false;
        this.resetAll('buffer_overflow');
        await new Promise((resolve) =>
          setTimeout(resolve, 1000 + Math.floor(Math.random() * 1000)),
        );
        try {
          this.epoch = (await this.redis.get(EPOCH)) ?? '';
          this.lastId =
            (
              await this.redis.xrevrange(STREAM, '+', '-', 'COUNT', 1)
            )[0]?.[0] ?? '0-0';
          this.ready = Boolean(this.epoch);
        } catch {
          /* next loop retries */
        }
      }
    }
    this.ready = false;
  }

  private resetAll(
    reason: 'epoch_changed' | 'buffer_overflow' | 'authorization_changed',
  ) {
    for (const sub of [...this.subscriptions]) this.reset(sub, reason);
  }
  private failSource(sub: Subscription) {
    this.send(sub, 'error', { code: 'source_unavailable', retryAllowed: true });
    this.remove(sub.socket);
    sub.socket.close(1013);
  }
  private reset(
    sub: Subscription,
    reason: 'epoch_changed' | 'buffer_overflow' | 'authorization_changed',
  ) {
    this.send(sub, 'resync_required', { reason });
    this.remove(sub.socket);
    sub.socket.close(1013);
  }
  private remove(socket: WebSocket) {
    const sub = this.bySocket.get(socket);
    if (!sub) return;
    sub.active = false;
    clearTimeout(sub.freshnessTimer);
    this.bySocket.delete(socket);
    this.subscriptions.delete(sub);
  }
  private reject(socket: WebSocket, request: Subscribe, code: string) {
    if (socket.readyState === WebSocket.OPEN)
      socket.send(
        JSON.stringify({
          protocolVersion: 1,
          kind: 'error',
          subscriptionId: request.subscriptionId,
          generation: request.generation,
          streamEpoch: this.epoch,
          deliverySeq: 0,
          emittedAt: new Date().toISOString(),
          code,
          retryAllowed: false,
        }),
      );
  }
  private send(
    sub: Subscription,
    kind: string,
    payload: Record<string, unknown>,
  ) {
    if (!sub.active || sub.socket.readyState !== WebSocket.OPEN) return;
    if (sub.socket.bufferedAmount > 512 * 1024) {
      this.remove(sub.socket);
      sub.socket.close(1013);
      return;
    }
    const frame = JSON.stringify({
      protocolVersion: 1,
      kind,
      subscriptionId: sub.request.subscriptionId,
      generation: sub.request.generation,
      streamEpoch: this.epoch,
      deliverySeq: sub.seq++,
      emittedAt: new Date().toISOString(),
      ...payload,
    });
    if (Buffer.byteLength(frame) > 64 * 1024) {
      this.remove(sub.socket);
      sub.socket.close(1013);
      return;
    }
    sub.socket.send(frame);
  }
}

function compareIds(a: string, b: string) {
  const [ams, aseq] = a.split('-').map(BigInt);
  const [bms, bseq] = b.split('-').map(BigInt);
  return ams === bms ? Number(aseq - bseq) : ams > bms ? 1 : -1;
}
