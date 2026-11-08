import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { withInternalToken } from '../common/internal-payload';
import {
  OperatorFactSchema,
  OperatorSiteFactSnapshotSchema,
} from '@veyviz/contracts/dist/operator-facts';
import { firstValueFrom, timeout } from 'rxjs';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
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
const READY = 'dashboard:analytics:relay-ready:v1';
const historyResponse = z
  .object({
    readAt: z.string().datetime(),
    truncated: z.boolean(),
    nextCursor: z.string().nullable().optional(),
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
const siteHistoryResponse = z
  .object({
    tenantId: z.string().min(1),
    siteId: z.string().min(1),
    readAt: z.string().datetime(),
    current: OperatorFactSchema,
    points: z
      .array(
        z
          .object({
            observedAt: z.string().datetime(),
            value: z.number().int().nonnegative().safe().nullable(),
          })
          .strict(),
      )
      .max(500),
    truncated: z.boolean(),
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
          after: z.string().min(1).max(2048).optional(),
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
  draining: boolean;
  cursorId: string;
  freshnessTimer?: NodeJS.Timeout;
  siteFreshnessTimer?: NodeJS.Timeout;
  leaseTimer?: NodeJS.Timeout;
  leaseUntil: number;
  historyTruncated: boolean;
  siteHistoryTruncated: boolean;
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
  private readonly sharingDisabledTenants = readSharingDisabledTenants();
  private readonly inflight = new Map<
    string,
    Map<string, { section: StatsSection; promise: Promise<unknown> }>
  >();
  private ownerReads = 0;
  private historyReads = 0;

  constructor(private readonly authorizer: DashboardStatsAuthorizer) {}

  async onModuleInit() {
    if (!this.redisUrl) return;
    // Shared with Analytics' change relay; URL database overrides ioredis options.
    const transportUrl = new URL(this.redisUrl);
    transportUrl.pathname = '/0';
    const redis = new Redis(transportUrl.toString(), {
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
      this.ready =
        Boolean(this.epoch) && (await redis.get(READY)) === this.epoch;
    } catch {
      this.logger.warn('Dashboard stats transport unavailable');
    }
    void this.readLoop();
  }

  async onModuleDestroy() {
    this.running = false;
    this.ready = false;
    for (const sub of this.subscriptions) this.remove(sub.socket);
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
        (s: string) =>
          s !== 'areas' &&
          s !== 'area-history' &&
          s !== 'site-estimate-history',
      )
    ) {
      this.reject(socket, request, 'unsupported_version');
      return;
    }
    if (
      request.sections.some(
        (section) =>
          section === 'area-history' || section === 'site-estimate-history',
      ) &&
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
    try {
      const readyEpoch = await this.redis.get(READY);
      if (this.selectionVersion.get(socket) !== selectionVersion) return;
      if (readyEpoch !== this.epoch) {
        this.ready = false;
        this.reject(socket, request, 'source_unavailable');
        socket.close(1013);
        return;
      }
    } catch {
      if (this.selectionVersion.get(socket) !== selectionVersion) return;
      this.ready = false;
      this.reject(socket, request, 'source_unavailable');
      socket.close(1013);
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
      draining: false,
      cursorId: this.lastId,
      leaseUntil: Date.now() + 30_000,
      historyTruncated: false,
      siteHistoryTruncated: false,
    };
    this.bySocket.set(socket, sub);
    this.subscriptions.add(sub); // Buffer stream changes before owner snapshot reads.
    this.scheduleLease(sub);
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
      const payloads = new Map<StatsSection, unknown>();
      const parts: Array<{
        section: StatsSection;
        sectionVersion: string;
        payload: unknown;
      }> = [];
      for (const section of sub.scope.sections) {
        const payload = await this.readSection(sub, section);
        if (!sub.active) return;
        payloads.set(section, payload);
        const sectionVersion = randomUUID();
        const key = section === 'areas' ? 'areas' : 'points';
        const sectionPayload = payload as Record<string, unknown>;
        const rows = sectionPayload[key];
        if (!Array.isArray(rows)) throw new Error('invalid owner section');
        for (let i = 0; i < Math.max(rows.length, 1); i += 32) {
          parts.push({
            section,
            sectionVersion,
            payload: {
              [key]: rows.slice(i, i + 32),
              ...(section === 'area-history'
                ? {
                    truncated: sectionPayload.truncated,
                    readAt: sectionPayload.readAt,
                    nextCursor: sectionPayload.nextCursor,
                  }
                : section === 'site-estimate-history'
                  ? {
                      truncated: sectionPayload.truncated,
                      readAt: sectionPayload.readAt,
                      current: sectionPayload.current,
                    }
                  : {}),
            },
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
      if (!confirmed || scopeKey(confirmed) !== scopeKey(sub.scope)) {
        this.reset(sub, 'authorization_changed');
        return;
      }
      if (!this.isCurrent(sub)) return;
      sub.leaseUntil = Date.now() + 30_000;
      this.scheduleLease(sub);
      for (const section of sub.scope.sections) {
        this.applySection(sub, section, payloads.get(section));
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
      if (sub.historyTruncated)
        this.send(sub, 'status', {
          siteId: sub.scope.siteId,
          section: 'area-history',
          freshness: 'incomplete',
        });
      if (sub.siteHistoryTruncated)
        this.send(sub, 'status', {
          siteId: sub.scope.siteId,
          section: 'site-estimate-history',
          freshness: 'incomplete',
        });
      const tail =
        (await this.redis?.xrevrange(STREAM, '+', '-', 'COUNT', 1))?.[0]?.[0] ??
        '0-0';
      const deadline = Date.now() + 5_000;
      while (compareIds(this.lastId, tail) < 0) {
        if (!this.isCurrent(sub) || !this.ready || Date.now() >= deadline)
          throw new Error('dashboard stream barrier unavailable');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const changed = [...sub.pending];
      sub.pending.clear();
      for (const section of changed) await this.refresh(sub, section);
      sub.bootstrapping = false;
      if (sub.pending.size) this.scheduleDrain(sub);
      if (sub.active && (await this.redis?.get(READY)) !== this.epoch) {
        this.failSource(sub);
        return;
      }
      if (sub.active)
        this.send(sub, 'caught_up', {
          cursor: sealStatsCursor(sub.scope, this.epoch, tail),
        });
    } catch {
      this.failSource(sub);
    }
  }

  private async readSection(
    sub: Subscription,
    section: StatsSection,
  ): Promise<unknown> {
    const history = sub.request.history;
    const rollingTo = history?.mode === 'rolling' ? Date.now() : 0;
    const from =
      history?.mode === 'rolling'
        ? new Date(
            rollingTo - (Date.parse(history.to) - Date.parse(history.from)),
          ).toISOString()
        : history?.from;
    const to =
      history?.mode === 'rolling'
        ? new Date(rollingTo).toISOString()
        : history?.to;
    const scope = sub.scope;
    const payload = {
      tenantId: sub.scope.tenantId,
      siteId: sub.scope.siteId,
      allowedCameraIds: [...new Set(scope.camerasBySection[section])].sort(),
      ...(section === 'area-history' || section === 'site-estimate-history'
        ? {
            from,
            to,
            limit: history!.maxBuckets,
            ...(section === 'area-history' ? { after: history!.after } : {}),
          }
        : {}),
    };
    // shortcut: same session/subject only; expand only with proven authority-revision equivalence.
    const identity = sub.identity;
    const key = createHash('sha256').update(JSON.stringify([
      this.sharingDisabledTenants !== null &&
      !this.sharingDisabledTenants.has(scope.tenantId) &&
      identity?.sub && (identity.sid || identity.jti)
        ? [
            identity.tenantId,
            identity.sub,
            identity.sid,
            identity.jti,
            identity.sourceIp,
            identity.expiresAt,
            [...new Set(identity.principalIds)].sort(),
          ]
        : randomUUID(),
      scopeKey(scope),
      section,
      payload,
      history?.mode,
      sub.request.generation,
      this.epoch,
      sub.cursorId,
    ])).digest('hex');
    let tenantReads = this.inflight.get(scope.tenantId);
    const shared = tenantReads?.get(key);
    if (shared) return shared.promise;
    const current = section === 'areas';
    if (
      this.ownerReads >= 64 ||
      (!current && this.historyReads >= 32) ||
      (!tenantReads && this.inflight.size >= 32) ||
      [...(tenantReads?.values() ?? [])].filter(
        (read) => (read.section === 'areas') === current,
      ).length >= (current ? 32 : 8)
    )
      throw new Error('dashboard owner read capacity exceeded');
    if (!tenantReads) {
      tenantReads = new Map();
      this.inflight.set(scope.tenantId, tenantReads);
    }
    const reads = tenantReads;
    this.ownerReads++;
    if (!current) this.historyReads++;
    const promise = this.loadSection(scope, section, payload).finally(() => {
      reads.delete(key);
      this.ownerReads--;
      if (!current) this.historyReads--;
      if (!reads.size) this.inflight.delete(scope.tenantId);
    });
    reads.set(key, { section, promise });
    return promise;
  }

  private async loadSection(
    scope: StatsScope,
    section: StatsSection,
    payload: {
      tenantId: string;
      siteId: string;
      allowedCameraIds: string[];
      from?: string;
      to?: string;
      limit?: number;
      after?: string;
    },
  ): Promise<unknown> {
    const command =
      section === 'areas'
        ? 'analytics.operator_facts.current'
        : section === 'area-history'
          ? 'analytics.dashboard.areas.history'
          : 'analytics.dashboard.site.history';
    const data = await firstValueFrom(
      this.owner
        .send<unknown>({ cmd: command }, withInternalToken(payload))
        .pipe(timeout(5_000)),
    );
    if (Buffer.byteLength(JSON.stringify(data)) > 2 * 1024 * 1024)
      throw new Error('owner section too large');
    if (section === 'areas') {
      const parsed = OperatorSiteFactSnapshotSchema.parse(data);
      if (
        parsed.tenantId !== scope.tenantId ||
        parsed.siteId !== scope.siteId
      )
        throw new Error('owner scope mismatch');
      return { areas: parsed.areas };
    }
    if (section === 'site-estimate-history') {
      const parsed = siteHistoryResponse.parse(data);
      if (
        parsed.tenantId !== scope.tenantId ||
        parsed.siteId !== scope.siteId ||
        parsed.current.tenantId !== scope.tenantId ||
        parsed.current.metric !== 'mall_occupancy_estimate' ||
        !['site', 'mall'].includes(parsed.current.scope.kind) ||
        (parsed.current.scope.kind === 'site' &&
          parsed.current.scope.id !== scope.siteId) ||
        (parsed.current.observedAt &&
          Date.parse(parsed.current.observedAt) > Date.parse(parsed.readAt)) ||
        parsed.points.length > payload.limit! ||
        parsed.points.some(
          (point) =>
            Date.parse(point.observedAt) < Date.parse(payload.from!) ||
            Date.parse(point.observedAt) > Date.parse(payload.to!) ||
            Date.parse(point.observedAt) > Date.parse(parsed.readAt),
        )
      )
        throw new Error('owner site history scope mismatch');
      return parsed;
    }
    const parsed = historyResponse.parse(data);
    const allowed = new Set(scope.camerasBySection[section]);
    const points = parsed.points;
    if (
      points.some(
        (p) => p.siteId !== scope.siteId || !allowed.has(p.cameraId),
      )
    )
      throw new Error('owner history scope mismatch');
    return {
      points,
      readAt: parsed.readAt,
      truncated: parsed.truncated,
      nextCursor: parsed.nextCursor ?? null,
    };
  }

  private applySection(
    sub: Subscription,
    section: StatsSection,
    payload: unknown,
  ) {
    if (!this.isCurrent(sub)) return;
    if (section === 'area-history') {
      sub.historyTruncated = (
        payload as z.infer<typeof historyResponse>
      ).truncated;
      return;
    }
    const history = section === 'site-estimate-history';
    const data = payload as {
      areas?: z.infer<typeof OperatorFactSchema>[];
      current?: z.infer<typeof OperatorFactSchema>;
      truncated?: boolean;
    };
    const timer = history ? 'siteFreshnessTimer' : 'freshnessTimer';
    clearTimeout(sub[timer]);
    if (history) sub.siteHistoryTruncated = data.truncated!;
    const facts = history ? [data.current!] : data.areas!;
    const nextExpiry = Math.min(
      ...facts
        .filter(
          (fact) =>
            fact.status === 'available' &&
            (history || fact.quality.state === 'good'),
        )
        .map((fact) => Date.parse(fact.observedAt!) + 5 * 60_000 + 1),
    );
    if (Number.isFinite(nextExpiry) && (!history || nextExpiry > Date.now()))
      sub[timer] = setTimeout(
        () => {
          if (!this.isCurrent(sub)) return;
          sub.pending.add(section);
          if (!sub.bootstrapping) this.scheduleDrain(sub);
        },
        Math.max(1, nextExpiry - Date.now()),
      );
  }

  private async refresh(sub: Subscription, section: StatsSection) {
    if (!this.isCurrent(sub)) return;
    if (Date.now() >= sub.scope.expiresAt) {
      this.closeSub(sub, 4003);
      return;
    }
    const next = await this.authorizer.authorize(
      sub.identity,
      sub.scope.siteId,
      sub.scope.sections,
    );
    if (!this.isCurrent(sub)) return;
    if (!next || scopeKey(next) !== scopeKey(sub.scope)) {
      this.send(sub, 'resync_required', { reason: 'authorization_changed' });
      this.closeSub(sub, 4003);
      return;
    }
    sub.leaseUntil = Date.now() + 30_000;
    this.scheduleLease(sub);
    const refreshCursor = sub.cursorId;
    const payload = await this.readSection(sub, section);
    if (!this.isCurrent(sub)) return;
    const confirmed = await this.authorizer.authorize(
      sub.identity,
      sub.scope.siteId,
      sub.scope.sections,
    );
    if (!this.isCurrent(sub)) return;
    if (!confirmed || scopeKey(confirmed) !== scopeKey(sub.scope)) {
      this.reset(sub, 'authorization_changed');
      return;
    }
    sub.leaseUntil = Date.now() + 30_000;
    this.scheduleLease(sub);
    this.applySection(sub, section, payload);
    this.send(sub, 'section.replace', {
      siteId: sub.scope.siteId,
      section,
      sectionVersion: randomUUID(),
      cursor: sealStatsCursor(sub.scope, this.epoch, refreshCursor),
      payload,
    });
    if (section === 'area-history')
      this.send(sub, 'status', {
        siteId: sub.scope.siteId,
        section,
        freshness: sub.historyTruncated ? 'incomplete' : 'available',
      });
    if (section === 'site-estimate-history')
      this.send(sub, 'status', {
        siteId: sub.scope.siteId,
        section,
        freshness: sub.siteHistoryTruncated ? 'incomplete' : 'available',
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
          this.ready = false;
          if (!currentEpoch)
            await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        const readyEpoch = await this.redis.get(READY);
        if (readyEpoch !== currentEpoch) {
          this.ready = false;
          for (const sub of [...this.subscriptions]) this.failSource(sub);
          await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        if (!this.ready) {
          this.lastId =
            (
              await this.redis.xrevrange(STREAM, '+', '-', 'COUNT', 1)
            )[0]?.[0] ?? '0-0';
          this.ready = true;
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
            if (
              event.epoch !== this.epoch ||
              (event.section !== 'areas' &&
                event.section !== 'area-history' &&
                event.section !== 'site-estimate-history')
            )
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
                  event.section === 'areas'
                    ? section === 'site-estimate-history'
                    : section !== event.section
                )
                  continue;
                if (
                  !(
                    event.section === 'site-estimate-history' &&
                    event.cameraId === '*'
                  ) &&
                  !sub.scope.camerasBySection[section].includes(event.cameraId)
                )
                  continue;
                if (sub.bootstrapping) {
                  sub.pending.add(section);
                } else {
                  sub.pending.add(section);
                  this.scheduleDrain(sub);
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
          this.ready =
            Boolean(this.epoch) && (await this.redis.get(READY)) === this.epoch;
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
  private scheduleDrain(sub: Subscription) {
    if (!this.isCurrent(sub) || sub.bootstrapping || sub.draining) return;
    sub.draining = true;
    sub.chain = sub.chain
      .then(async () => {
        while (this.isCurrent(sub) && sub.pending.size) {
          const sections = [...sub.pending];
          sub.pending.clear();
          for (const section of sections) await this.refresh(sub, section);
        }
      })
      .catch(() => this.failSource(sub))
      .finally(() => {
        sub.draining = false;
        if (sub.pending.size) this.scheduleDrain(sub);
      });
  }
  private scheduleLease(sub: Subscription) {
    clearTimeout(sub.leaseTimer);
    sub.leaseTimer = setTimeout(async () => {
      if (!this.isCurrent(sub)) return;
      try {
        const next = await Promise.race([
          this.authorizer.authorize(
            sub.identity,
            sub.scope.siteId,
            sub.scope.sections,
          ),
          new Promise<null>((resolve) =>
            setTimeout(() => resolve(null), 10_000),
          ),
        ]);
        if (!this.isCurrent(sub)) return;
        if (!next || scopeKey(next) !== scopeKey(sub.scope)) {
          this.reset(sub, 'authorization_changed');
          return;
        }
        sub.leaseUntil = Date.now() + 30_000;
        this.scheduleLease(sub);
      } catch {
        this.failSource(sub);
      }
    }, 20_000);
    sub.leaseTimer.unref();
  }
  private failSource(sub: Subscription) {
    if (!this.isCurrent(sub)) return;
    this.send(sub, 'error', { code: 'source_unavailable', retryAllowed: true });
    this.closeSub(sub, 1013);
  }
  private reset(
    sub: Subscription,
    reason: 'epoch_changed' | 'buffer_overflow' | 'authorization_changed',
  ) {
    if (!this.isCurrent(sub)) return;
    this.send(sub, 'resync_required', { reason });
    this.closeSub(sub, 1013);
  }
  private isCurrent(sub: Subscription) {
    return sub.active && this.bySocket.get(sub.socket) === sub;
  }
  private closeSub(sub: Subscription, code: number) {
    if (!this.isCurrent(sub)) return;
    this.remove(sub.socket);
    sub.socket.close(code);
  }
  private remove(socket: WebSocket) {
    const sub = this.bySocket.get(socket);
    if (!sub) return;
    sub.active = false;
    clearTimeout(sub.freshnessTimer);
    clearTimeout(sub.siteFreshnessTimer);
    clearTimeout(sub.leaseTimer);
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
          retryAllowed: code === 'source_unavailable',
        }),
      );
  }
  private send(
    sub: Subscription,
    kind: string,
    payload: Record<string, unknown>,
  ) {
    if (!this.isCurrent(sub) || sub.socket.readyState !== WebSocket.OPEN)
      return;
    if (
      (kind === 'snapshot.part' || kind === 'section.replace') &&
      (Date.now() >= sub.leaseUntil || Date.now() >= sub.identity.expiresAt)
    ) {
      this.reset(sub, 'authorization_changed');
      return;
    }
    if (sub.socket.bufferedAmount > 512 * 1024) {
      this.closeSub(sub, 1013);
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
      this.closeSub(sub, 1013);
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

function scopeKey(scope: StatsScope) {
  return JSON.stringify([
    scope.tenantId,
    scope.siteId,
    [...(scope.principalIds ?? [])].sort(),
    [...(scope.sections ?? Object.keys(scope.camerasBySection))]
      .sort()
      .map((section) => [
        section,
        [...new Set(scope.camerasBySection[section as StatsSection])].sort(),
      ]),
    scope.expiresAt,
  ]);
}

function readSharingDisabledTenants(): Set<string> | null {
  const raw = process.env.DASHBOARD_STATS_SHARING_DISABLED_TENANTS;
  if (raw === undefined || raw === '') return new Set();
  if (raw.length > 32 * 129) return null;
  const tenants = raw.split(',');
  if (
    tenants.length > 32 ||
    tenants.some(
      (tenant) =>
        !tenant ||
        tenant.length > 128 ||
        tenant.trim() !== tenant ||
        /[:\u0000-\u001f\u007f]/.test(tenant),
    )
  )
    return null; // Invalid operational configuration disables all sharing, not subscriptions.
  return new Set(tenants);
}
