import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  resolveSecretEnvValue,
  type WatchlistMatch,
  type WatchlistPerson,
  type WatchlistSummary,
  type WhatsappSubscriber,
} from '@veyviz/shared';
import type {
  WatchlistCreateInput,
  WatchlistUpdateInput,
} from '../dto/watchlist.dto';
import { isAlertsDomainEnabled } from '../domains/runtime-domain';
import { summarizeRedisEndpoint } from '../observability/alerts-log-safety';

type StoredFace = {
  id: string;
  label?: string;
  dataUrl: string;
  storageKey?: string;
  embeddingId?: string;
  uploadedAt: string;
};

const PERSON_INDEX_KEY = 'watchlist:persons';
const MATCH_LIST_KEY = 'watchlist:matches';
const SUBSCRIBER_KEY = 'watchlist:subscribers';

const resolveWatchlistRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['WATCHLIST_REDIS_URL_FILE', 'REDIS_URL_FILE'],
    valueKeys: ['WATCHLIST_REDIS_URL', 'REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  }) || 'redis://localhost:6379/1';

@Injectable()
export class WatchlistStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WatchlistStore.name);
  private redis: Redis | null = null;
  private ready = false;
  private readonly defaultThreshold = Number(
    process.env.WATCHLIST_THRESHOLD ?? '0.45',
  );
  private readonly redisUrl = resolveWatchlistRedisUrl();
  private readonly uploadStreamKey =
    process.env.WATCHLIST_UPLOAD_STREAM ?? 'watchlist:upload:stream';

  async onModuleInit() {
    if (!isAlertsDomainEnabled('watchlist', 'alerts-core')) {
      this.logger.log(
        'Watchlist store runtime skipped for current service domain.',
      );
      return;
    }
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
      this.ready = true;
      this.logger.log(
        `Watchlist Redis connected (${summarizeRedisEndpoint(this.redisUrl)})`,
      );
    } catch (error) {
      this.logger.error(
        'Failed to connect to Redis for watchlist storage. Watchlist service will fail to start.',
        error as Error,
      );
      throw new Error('CRITICAL FATAL: WATCHLIST_REDIS_URL connection failed.');
    }
  }

  async onModuleDestroy() {
    await this.redis?.quit();
    this.ready = false;
  }

  private requireRedis(operation: string): Redis {
    if (!this.ready || !this.redis) {
      throw new Error(
        `CRITICAL: Watchlist store is unavailable for ${operation}`,
      );
    }
    return this.redis;
  }

  async listPeople(tenantId: string): Promise<WatchlistPerson[]> {
    const redis = this.requireRedis('listPeople');
    const ids = await redis.zrevrange(this.personsIndexKey(tenantId), 0, -1);
    if (!ids.length) {
      return [];
    }
    const keys = ids.map((id) => this.personKey(tenantId, id));
    const raw = await redis.mget(keys);
    const people: WatchlistPerson[] = [];
    raw.forEach((value, index) => {
      const parsed = this.parsePerson(value, ids[index]);
      if (parsed) {
        people.push(parsed);
      }
    });
    return people;
  }

  async listMatches(tenantId: string, limit = 100): Promise<WatchlistMatch[]> {
    const redis = this.requireRedis('listMatches');
    const entries = await redis.lrange(
      this.matchListKey(tenantId),
      0,
      limit - 1,
    );
    return entries
      .map((entry) => this.safeParse<WatchlistMatch>(entry))
      .filter((item): item is WatchlistMatch => Boolean(item));
  }

  async createPerson(
    tenantId: string,
    input: WatchlistCreateInput,
  ): Promise<WatchlistPerson> {
    const id = input.id ?? randomUUID();
    const createdAt = new Date().toISOString();
    const attachments = input.faces.map((face, index) => ({
      id: face.id ?? `${id}-face-${index + 1}`,
      url: face.dataUrl,
      label: face.label ?? `Face ${index + 1}`,
      uploadedAt: createdAt,
      uploadedBy: 'inventory',
      meta: {
        storageKey: face.storageKey,
        embeddingId: face.embeddingId,
      },
    }));
    const person: WatchlistPerson = {
      id,
      name: input.name,
      riskLevel: input.riskLevel,
      enabled: input.enabled ?? true,
      tags: input.tags?.filter(Boolean),
      createdAt,
      lastSeenAt: undefined,
      notes: input.notes,
      similarityThreshold: input.similarityThreshold ?? this.defaultThreshold,
      photoCount: attachments.length,
      attachments,
      alertPolicy: input.alertPolicy,
    };
    const faces: StoredFace[] = attachments.map((attachment, index) => ({
      id: attachment.id,
      label: attachment.label,
      dataUrl: attachment.url,
      storageKey: input.faces[index]?.storageKey,
      embeddingId: input.faces[index]?.embeddingId,
      uploadedAt: attachment.uploadedAt,
    }));

    const redis = this.requireRedis('createPerson');
    const pipeline = redis.multi();
    pipeline.set(this.personKey(tenantId, id), JSON.stringify(person));
    pipeline.zadd(this.personsIndexKey(tenantId), Date.now(), id);
    const faceKey = this.facesKey(tenantId, id);
    pipeline.del(faceKey);
    faces.forEach((face) => pipeline.rpush(faceKey, JSON.stringify(face)));
    const streamKey = this.uploadStreamKeyFor(tenantId);
    if (streamKey) {
      pipeline.xadd(
        streamKey,
        '*',
        'personId',
        id,
        'name',
        person.name,
        'photos',
        person.photoCount.toString(),
      );
    }
    await pipeline.exec();

    return person;
  }

  async updatePerson(
    tenantId: string,
    id: string,
    input: WatchlistUpdateInput,
  ): Promise<WatchlistPerson | null> {
    const existing = await this.getPerson(tenantId, id);
    if (!existing) {
      return null;
    }

    const nowIso = new Date().toISOString();
    const faceKey = this.facesKey(tenantId, id);
    let faces: StoredFace[] = [];

    const redis = this.requireRedis('updatePerson');
    const rawFaces = await redis.lrange(faceKey, 0, -1);
    faces =
      rawFaces
        .map((entry) => this.safeParse<StoredFace>(entry))
        .filter((face): face is StoredFace => Boolean(face)) ?? [];

    const facesToRemove = new Set(input.faceIdsToRemove ?? []);
    faces = faces.filter((face) => !facesToRemove.has(face.id));

    const facesToAdd: StoredFace[] =
      input.facesToAdd?.map((face, index) => ({
        id: face.id ?? `${id}-face-${Date.now()}-${index + 1}`,
        label: face.label ?? `Face ${faces.length + index + 1}`,
        dataUrl: face.dataUrl,
        storageKey: face.storageKey,
        embeddingId: face.embeddingId,
        uploadedAt: nowIso,
      })) ?? [];

    faces = [...facesToAdd, ...faces];

    const attachments = faces.map((face) => ({
      id: face.id,
      url: face.dataUrl,
      label: face.label,
      uploadedAt: face.uploadedAt,
      uploadedBy: 'inventory',
      meta: {
        storageKey: face.storageKey,
        embeddingId: face.embeddingId,
      },
    }));

    const updated: WatchlistPerson = {
      ...existing,
      name: input.name ?? existing.name,
      riskLevel: input.riskLevel ?? existing.riskLevel,
      enabled: input.enabled ?? existing.enabled,
      tags: input.tags ?? existing.tags,
      notes: input.notes ?? existing.notes,
      alertPolicy:
        input.alertPolicy === null
          ? undefined
          : (input.alertPolicy ?? existing.alertPolicy),
      similarityThreshold:
        input.similarityThreshold ?? existing.similarityThreshold,
      attachments,
      photoCount: attachments.length,
    };

    const updatePipeline = redis.multi();
    updatePipeline.set(this.personKey(tenantId, id), JSON.stringify(updated));
    updatePipeline.zadd(this.personsIndexKey(tenantId), Date.now(), id);
    updatePipeline.del(faceKey);
    if (faces.length) {
      updatePipeline.rpush(
        faceKey,
        ...faces.map((face) => JSON.stringify(face)),
      );
    }
    const updateStreamKey = this.uploadStreamKeyFor(tenantId);
    if (updateStreamKey) {
      updatePipeline.xadd(
        updateStreamKey,
        '*',
        'personId',
        id,
        'name',
        updated.name,
        'photos',
        updated.photoCount.toString(),
      );
    }
    await updatePipeline.exec();

    return updated;
  }

  async getPerson(
    tenantId: string,
    id: string,
  ): Promise<WatchlistPerson | null> {
    const redis = this.requireRedis('getPerson');
    const raw = await redis.get(this.personKey(tenantId, id));
    return this.parsePerson(raw, id);
  }

  async deletePerson(tenantId: string, id: string): Promise<boolean> {
    const redis = this.requireRedis('deletePerson');
    const key = this.personKey(tenantId, id);
    const exists = (await redis.exists(key)) > 0;
    if (!exists) {
      return false;
    }
    await redis
      .multi()
      .del(key)
      .del(this.facesKey(tenantId, id))
      .zrem(this.personsIndexKey(tenantId), id)
      .exec();
    await this.pruneRedisMatches(tenantId, id);
    return true;
  }

  async recordMatch(tenantId: string, match: WatchlistMatch) {
    const redis = this.requireRedis('recordMatch');
    const payload = JSON.stringify(match);
    await redis
      .multi()
      .lpush(this.matchListKey(tenantId), payload)
      .ltrim(this.matchListKey(tenantId), 0, 499)
      .exec();
    await this.updateLastSeen(tenantId, match.personId, match.ts);
  }

  async listSubscribers(tenantId: string): Promise<WhatsappSubscriber[]> {
    const redis = this.requireRedis('listSubscribers');
    const rows = await redis.lrange(this.subscriberKey(tenantId), 0, -1);
    return rows
      .map((row) => this.safeParse<WhatsappSubscriber>(row))
      .filter((item): item is WhatsappSubscriber => Boolean(item));
  }

  async addSubscriber(tenantId: string, subscriber: WhatsappSubscriber) {
    const redis = this.requireRedis('addSubscriber');
    await redis.lpush(this.subscriberKey(tenantId), JSON.stringify(subscriber));
  }

  computeSummary(
    people: WatchlistPerson[],
    matches: WatchlistMatch[],
  ): WatchlistSummary {
    const flaggedToday = matches.filter((match) => {
      const ts = Date.parse(match.ts);
      if (Number.isNaN(ts)) {
        return false;
      }
      return Date.now() - ts < 24 * 60 * 60 * 1000;
    }).length;
    return {
      total: people.length,
      active: people.filter((person) => person.enabled).length,
      flaggedToday,
    };
  }

  async ingestAlertMatch(
    tenantId: string,
    params: {
      alertId: string;
      payload?: Record<string, unknown>;
      cameraId: string;
      ts: number;
    },
  ) {
    const payload = params.payload ?? {};
    const personId =
      (payload.watchlistPersonId as string | undefined) ??
      (payload.personId as string | undefined);
    if (!personId) {
      return;
    }
    const similarity = Number(payload.similarity ?? payload.score ?? 0) || 0;
    const match: WatchlistMatch = {
      id: params.alertId,
      personId,
      cameraId: params.cameraId,
      cameraName: (payload.cameraName as string | undefined) ?? params.cameraId,
      site: (payload.site as string | undefined) ?? 'unknown',
      ts: new Date(params.ts).toISOString(),
      similarity,
      snapshotUrl: payload.snapshotUrl as string | undefined,
    };
    await this.recordMatch(tenantId, match);
  }

  private async updateLastSeen(
    tenantId: string,
    personId: string,
    tsIso: string,
  ) {
    const redis = this.requireRedis('updateLastSeen');
    const key = this.personKey(tenantId, personId);
    const raw = await redis.get(key);
    const parsed = this.parsePerson(raw, personId);
    if (!parsed) return;
    parsed.lastSeenAt = tsIso;
    await redis.set(key, JSON.stringify(parsed));
  }

  private async pruneRedisMatches(tenantId: string, personId: string) {
    const redis = this.requireRedis('pruneRedisMatches');
    const entries = await redis.lrange(this.matchListKey(tenantId), 0, -1);
    if (!entries.length) {
      return;
    }
    const keep = entries.filter((entry) => {
      const parsed = this.safeParse<WatchlistMatch>(entry);
      return parsed?.personId !== personId;
    });
    await redis.del(this.matchListKey(tenantId));
    if (keep.length) {
      await redis.rpush(this.matchListKey(tenantId), ...keep);
    }
  }

  private tenantKey(tenantId: string, key: string) {
    return `tenant:${tenantId}:${key}`;
  }

  private personKey(tenantId: string, id: string) {
    return this.tenantKey(tenantId, `watchlist:person:${id}`);
  }

  private facesKey(tenantId: string, id: string) {
    return this.tenantKey(tenantId, `watchlist:person:${id}:faces`);
  }

  private personsIndexKey(tenantId: string) {
    return this.tenantKey(tenantId, PERSON_INDEX_KEY);
  }

  private matchListKey(tenantId: string) {
    return this.tenantKey(tenantId, MATCH_LIST_KEY);
  }

  private subscriberKey(tenantId: string) {
    return this.tenantKey(tenantId, SUBSCRIBER_KEY);
  }

  private uploadStreamKeyFor(tenantId: string) {
    if (!this.uploadStreamKey) {
      return undefined;
    }
    return this.tenantKey(tenantId, this.uploadStreamKey);
  }

  private parsePerson(
    value: string | null,
    fallbackId: string,
  ): WatchlistPerson | null {
    const parsed = this.safeParse<WatchlistPerson>(value);
    if (!parsed) {
      return null;
    }
    return { ...parsed, id: parsed.id ?? fallbackId };
  }

  private safeParse<T>(value?: string | null): T | null {
    if (!value) {
      return null;
    }
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
}
