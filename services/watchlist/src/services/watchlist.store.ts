import { resolveWatchlistPolicy, type RecipientMode } from './watchlist-match-decision';
import {
  GoneException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import Redis from 'ioredis';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
// Type-only, so this one is erased at emit and loads nothing at runtime. Keep it `import type`
// rather than inline `type` bindings: that stays erased even if `verbatimModuleSyntax` is enabled.
import type {
  WatchlistMatch,
  WatchlistAlertPolicy,
  WatchlistPerson,
  WatchlistStorageReference,
  WatchlistSummary,
  WatchlistSyncChange,
  WatchlistSyncChangesResponse,
  WatchlistSyncSnapshot,
  WatchlistSyncWebhookConfig,
  WhatsappSubscriber,
} from '@veyviz/shared';
import type { WatchlistCreateInput, WatchlistUpdateInput } from '../dto/watchlist.dto';
import { isAlertsDomainEnabled } from '../domains/runtime-domain';
import { WatchlistMatchEntity } from '../models/watchlist-match.model';
import { WatchlistPersonEntity } from '../models/watchlist-person.model';
import { WatchlistPolicyEntity } from '../models/watchlist-policy.model';
import { WatchlistSubscriberEntity } from '../models/watchlist-subscriber.model';
import { WatchlistSyncConfigEntity } from '../models/watchlist-sync-config.model';

type WatchlistPersonWithThresholdSource = WatchlistPerson & {
  similarityThresholdSource?: 'global' | 'person';
};

type StoredFace = {
  id: string;
  label?: string;
  dataUrl: string;
  storageKey?: string;
  storageBucket?: string;
  embeddingId?: string;
  uploadedAt: string;
};

// The store owns the persisted shape (it is the only thing that reads/writes the row), so the
// signing secret lives here and callers import it rather than re-declaring their own copy.
export type StoredSyncConfig = WatchlistSyncWebhookConfig & {
  signingSecret?: string;
};

export type WatchlistPolicyProjection = {
  tenantId: string;
  revision: number;
  policy: WatchlistAlertPolicy;
};

export type WatchlistPolicyProjectionState = {
  revision: number;
  projectedRevision: number;
  projectionStatus: 'pending' | 'projecting' | 'projected';
  projectionAttemptCount: number;
  projectionRequestedAt?: Date;
  projectionLastError?: string;
};

export type WatchlistAlertMatchIngest = {
  alertId: string;
  watchlistPersonId: string;
  cameraResourceId: string;
  occurredAt: string;
  matchScore: number | null;
  thresholdApplied: number | null;
  thresholdSource: 'person' | 'global' | 'vendor' | 'unknown';
  decision: 'matched' | 'below_threshold' | 'indeterminate';
  profileRevision?: number;
  matcherVersion?: string;
  evidenceState: 'none' | 'still' | 'clip' | 'still_and_clip';
};

export type WatchlistProjectionBacklog = {
  pendingCount: number;
  oldestPendingSeconds: number | null;
};

const resolveWatchlistRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['WATCHLIST_REDIS_URL_FILE', 'REDIS_URL_FILE'],
    valueKeys: ['WATCHLIST_REDIS_URL', 'REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  }) || 'redis://localhost:6379/1';

const PERSON_INDEX_KEY = 'watchlist:persons';
const MATCH_LIST_KEY = 'watchlist:matches';
const POLICY_KEY = 'watchlist:policy';
const RELEASE_MATCH_PROJECTION_CLAIM_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;
const SUBSCRIBER_KEY = 'watchlist:subscribers';
const SYNC_CLIENT_INDEX_KEY = 'watchlist:sync:clients';

@Injectable()
export class WatchlistStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WatchlistStore.name);
  private redis: Redis | null = null;
  private ready = false;
  private readonly defaultThreshold = this.readDefaultThreshold();
  private readonly durableAuthority = (process.env.WATCHLIST_DURABLE_AUTHORITY ?? '')
    .trim()
    .toLowerCase();
  private readonly redisUrl = resolveWatchlistRedisUrl();
  private readonly changeStreamKey =
    process.env.WATCHLIST_CHANGE_STREAM ??
    process.env.WATCHLIST_UPLOAD_STREAM ??
    'watchlist:change:stream';
  private readonly changeStreamMaxLen = Math.max(
    1000,
    Number(process.env.WATCHLIST_CHANGE_STREAM_MAXLEN ?? 20000) || 20000,
  );

  constructor(
    @Optional()
    @InjectModel(WatchlistPersonEntity.name)
    private readonly personModel?: Model<WatchlistPersonEntity>,
    @Optional()
    @InjectModel(WatchlistMatchEntity.name)
    private readonly matchModel?: Model<WatchlistMatchEntity>,
    @Optional()
    @InjectModel(WatchlistSubscriberEntity.name)
    private readonly subscriberModel?: Model<WatchlistSubscriberEntity>,
    @Optional()
    @InjectModel(WatchlistSyncConfigEntity.name)
    private readonly syncConfigModel?: Model<WatchlistSyncConfigEntity>,
    @Optional()
    @InjectModel(WatchlistPolicyEntity.name)
    private readonly policyModel?: Model<WatchlistPolicyEntity>,
  ) {}

  async onModuleInit() {
    if (!isAlertsDomainEnabled('watchlist', 'alerts-core')) {
      this.logger.log('Watchlist store runtime skipped for current service domain.');
      return;
    }
    this.assertMongoAuthorityReady('startup');
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
      this.ready = true;
      this.logger.log(`Watchlist Redis connected (${this.redisUrl})`);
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

  private readDefaultThreshold() {
    const parsed = Number(process.env.WATCHLIST_THRESHOLD ?? '0.45');
    if (!Number.isFinite(parsed) || parsed < 0.1 || parsed > 0.99) {
      throw new Error('WATCHLIST_THRESHOLD must be between 0.1 and 0.99');
    }
    return parsed;
  }

  private personThresholdRevision(person: WatchlistPerson) {
    const updatedAt = person.updatedAt ?? person.createdAt;
    const revision = Date.parse(updatedAt);
    return Number.isFinite(revision) && revision >= 0 ? Math.trunc(revision) : undefined;
  }

  private requireRedis(operation: string): Redis {
    if (!this.ready || !this.redis) {
      throw new Error(`CRITICAL: Watchlist store is unavailable for ${operation}`);
    }
    return this.redis;
  }

  private requiresMongoAuthority() {
    return this.durableAuthority === 'mongodb';
  }

  private requireMongoModel<T>(model: T | undefined, operation: string, modelName: string): T {
    if (model) {
      return model;
    }
    if (this.requiresMongoAuthority()) {
      throw new Error(
        `CRITICAL: watchlist MongoDB authority model missing for ${operation} (${modelName}).`,
      );
    }
    throw new Error(`watchlist MongoDB model missing for ${operation} (${modelName}).`);
  }

  private assertMongoAuthorityReady(operation: string) {
    if (!this.requiresMongoAuthority()) {
      return;
    }
    this.requireMongoModel(this.personModel, operation, WatchlistPersonEntity.name);
    this.requireMongoModel(this.matchModel, operation, WatchlistMatchEntity.name);
    this.requireMongoModel(this.policyModel, operation, WatchlistPolicyEntity.name);
    this.requireMongoModel(this.subscriberModel, operation, WatchlistSubscriberEntity.name);
    this.requireMongoModel(this.syncConfigModel, operation, WatchlistSyncConfigEntity.name);
  }

  async listPeople(tenantId: string): Promise<WatchlistPerson[]> {
    if (this.personModel || this.requiresMongoAuthority()) {
      const personModel = this.requireMongoModel(
        this.personModel,
        'listPeople',
        WatchlistPersonEntity.name,
      );
      const rows = await personModel
        .find({ tenantId })
        .sort({ updatedAt: -1, createdAt: -1 })
        .lean()
        .exec();
      return rows
        .map((row) => this.personFromAuthority(row))
        .filter((person): person is WatchlistPerson => Boolean(person));
    }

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
    if (this.matchModel || this.requiresMongoAuthority()) {
      const matchModel = this.requireMongoModel(
        this.matchModel,
        'listMatches',
        WatchlistMatchEntity.name,
      );
      const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit) || 100));
      const rows = await matchModel
        .find({
          tenantId,
          $or: [{ 'match.decision': 'matched' }, { 'match.decision': { $exists: false } }],
        })
        .sort({ occurredAt: -1, createdAt: -1 })
        .limit(safeLimit)
        .lean()
        .exec();
      return rows
        .map((row) => this.safeObject<WatchlistMatch>(row.match))
        .filter((match): match is WatchlistMatch => Boolean(match));
    }

    const redis = this.requireRedis('listMatches');
    const entries = await redis.lrange(this.matchListKey(tenantId), 0, limit - 1);
    return entries
      .map((entry) => this.safeParse<WatchlistMatch>(entry))
      .filter((item): item is WatchlistMatch => Boolean(item));
  }
  async listProjectedAlertIds(tenantId: string, limit = 500): Promise<string[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit) || 500));
    if (this.matchModel || this.requiresMongoAuthority()) {
      const matchModel = this.requireMongoModel(
        this.matchModel,
        'listProjectedAlertIds',
        WatchlistMatchEntity.name,
      );
      const rows = await matchModel
        .find({ tenantId })
        .sort({ occurredAt: -1 })
        .limit(safeLimit)
        .select({ matchId: 1, _id: 0 })
        .lean()
        .exec();
      return rows.map((row) => row.matchId).filter((id): id is string => Boolean(id));
    }
    const redis = this.requireRedis('listProjectedAlertIds');
    const ids = await redis.smembers(this.matchProjectionIdsKey(tenantId));
    return ids.slice(0, safeLimit);
  }

  async summarizeReportScope(
    tenantId: string,
    scope: { siteId: string; cameraIds: string[]; from: number; to: number },
  ) {
    const cameraIds = [...new Set(scope.cameraIds)].sort();
    const counts = { matched: 0, belowThreshold: 0, indeterminate: 0, unknownDecision: 0 };
    const reportScope = { tenantId, ...scope, cameraIds };
    if (cameraIds.length === 0) {
      return { scope: reportScope, coverage: 'retained_owner_records' as const, counts };
    }

    const model = this.requireMongoModel(
      this.matchModel,
      'summarizeReportScope',
      WatchlistMatchEntity.name,
    );
    const rows = await model
      .aggregate<{ _id: string; count: number }>([
        {
          $match: {
            tenantId,
            occurredAt: { $gte: new Date(scope.from), $lt: new Date(scope.to) },
            $or: [
              { 'match.cameraResourceId': { $in: cameraIds } },
              { 'match.cameraId': { $in: cameraIds } },
            ],
          },
        },
        {
          $group: {
            _id: '$matchId',
            decision: { $first: { $ifNull: ['$match.decision', 'unknown'] } },
          },
        },
        {
          $group: {
            _id: {
              $switch: {
                branches: [
                  { case: { $eq: ['$decision', 'matched'] }, then: 'matched' },
                  { case: { $eq: ['$decision', 'below_threshold'] }, then: 'belowThreshold' },
                  { case: { $eq: ['$decision', 'indeterminate'] }, then: 'indeterminate' },
                ],
                default: 'unknownDecision',
              },
            },
            count: { $sum: 1 },
          },
        },
      ])
      .exec();
    for (const row of rows) {
      if (row._id in counts) counts[row._id as keyof typeof counts] = row.count;
    }
    return { scope: reportScope, coverage: 'retained_owner_records' as const, counts };
  }

  async createPerson(
    tenantId: string,
    input: WatchlistCreateInput,
  ): Promise<{ person: WatchlistPerson; change: WatchlistSyncChange }> {
    const id = input.id ?? randomUUID();
    const createdAt = new Date().toISOString();
    const attachments = input.faces.map((face, index) => {
      const storage = this.buildGcsStorageReference(face, tenantId, id);
      return {
        id: face.id ?? `${id}-face-${index + 1}`,
        url: face.dataUrl,
        label: face.label ?? `Face ${index + 1}`,
        uploadedAt: createdAt,
        uploadedBy: 'inventory',
        storage,
        meta: {
          storageKey: storage?.objectKey,
          storageBucket: storage?.bucket,
          embeddingId: face.embeddingId,
        },
      };
    });
    const person: WatchlistPersonWithThresholdSource = {
      id,
      name: input.name,
      riskLevel: input.riskLevel,
      enabled: input.enabled ?? true,
      tags: input.tags?.filter(Boolean),
      createdAt,
      updatedAt: createdAt,
      lastSeenAt: undefined,
      notes: input.notes,
      similarityThreshold: input.similarityThreshold ?? this.defaultThreshold,
      similarityThresholdSource: input.similarityThreshold == null ? 'global' : 'person',
      photoCount: attachments.length,
      attachments,
      alertPolicy: input.alertPolicy,
    };
    const faces: StoredFace[] = attachments.map((attachment, index) => ({
      id: attachment.id,
      label: attachment.label,
      dataUrl: attachment.url,
      storageKey: attachment.storage?.objectKey,
      storageBucket: attachment.storage?.bucket,
      embeddingId: input.faces[index]?.embeddingId,
      uploadedAt: attachment.uploadedAt,
    }));

    const streamEntry = this.createChangeStreamFields({
      type: 'watchlist.person.upsert',
      personId: id,
      person,
    });

    await this.persistPersonAuthority(tenantId, person, faces);
    await this.persistCreateSubscribers(tenantId, input.subscribers);

    const redis = this.requireRedis('createPerson');
    const pipeline = redis.multi();
    pipeline.set(this.personKey(tenantId, id), JSON.stringify(person));
    pipeline.zadd(this.personsIndexKey(tenantId), Date.now(), id);
    const faceKey = this.facesKey(tenantId, id);
    pipeline.del(faceKey);
    faces.forEach((face) => pipeline.rpush(faceKey, JSON.stringify(face)));
    pipeline.xadd(
      this.changeStreamKeyFor(tenantId),
      'MAXLEN',
      '~',
      String(this.changeStreamMaxLen),
      '*',
      ...streamEntry.fields,
    );
    const execResult = await pipeline.exec();
    const cursor = this.extractStreamCursor(execResult?.[execResult.length - 1]?.[1]);

    return {
      person,
      change: {
        cursor,
        eventId: streamEntry.eventId,
        type: 'watchlist.person.upsert',
        personId: id,
        occurredAt: streamEntry.occurredAt,
        person,
      },
    };
  }

  async updatePerson(
    tenantId: string,
    id: string,
    input: WatchlistUpdateInput,
  ): Promise<{ person: WatchlistPerson; change: WatchlistSyncChange } | null> {
    const existing = await this.getPerson(tenantId, id);
    if (!existing) {
      return null;
    }

    const nowIso = new Date().toISOString();
    const redis = this.requireRedis('updatePerson');
    const faceKey = this.facesKey(tenantId, id);
    let faces = this.personModel
      ? this.storedFacesFromPerson(existing)
      : (await redis.lrange(faceKey, 0, -1))
          .map((entry) => this.safeParse<StoredFace>(entry))
          .filter((face): face is StoredFace => Boolean(face));

    const facesToRemove = new Set(input.faceIdsToRemove ?? []);
    faces = faces.filter((face) => !facesToRemove.has(face.id));

    const facesToAdd: StoredFace[] =
      input.facesToAdd?.map((face, index) => {
        const storage = this.buildGcsStorageReference(face, tenantId, id);
        return {
          id: face.id ?? `${id}-face-${Date.now()}-${index + 1}`,
          label: face.label ?? `Face ${faces.length + index + 1}`,
          dataUrl: face.dataUrl,
          storageKey: storage?.objectKey,
          storageBucket: storage?.bucket,
          embeddingId: face.embeddingId,
          uploadedAt: nowIso,
        };
      }) ?? [];

    faces = [...facesToAdd, ...faces];

    const attachments = faces.map((face) => {
      const storage = this.buildGcsStorageReference(face, tenantId, id);
      return {
        id: face.id,
        url: face.dataUrl,
        label: face.label,
        uploadedAt: face.uploadedAt,
        uploadedBy: 'inventory',
        storage,
        meta: {
          storageKey: storage?.objectKey,
          storageBucket: storage?.bucket,
          embeddingId: face.embeddingId,
        },
      };
    });

    const person: WatchlistPersonWithThresholdSource = {
      ...existing,
      name: input.name ?? existing.name,
      riskLevel: input.riskLevel ?? existing.riskLevel,
      enabled: input.enabled ?? existing.enabled,
      tags: input.tags ?? existing.tags,
      notes: input.notes ?? existing.notes,
      alertPolicy:
        input.alertPolicy === null ? undefined : (input.alertPolicy ?? existing.alertPolicy),
      updatedAt: nowIso,
      similarityThreshold:
        input.similarityThreshold === null
          ? this.defaultThreshold
          : (input.similarityThreshold ?? existing.similarityThreshold),
      similarityThresholdSource:
        input.similarityThreshold === null
          ? 'global'
          : input.similarityThreshold !== undefined
            ? 'person'
            : (
                existing as WatchlistPerson & {
                  similarityThresholdSource?: 'global' | 'person';
                }
              ).similarityThresholdSource,
      attachments,
      photoCount: attachments.length,
    };

    const streamEntry = this.createChangeStreamFields({
      type: 'watchlist.person.upsert',
      personId: id,
      person,
    });

    await this.persistPersonAuthority(tenantId, person, faces);

    const updatePipeline = redis.multi();
    updatePipeline.set(this.personKey(tenantId, id), JSON.stringify(person));
    updatePipeline.zadd(this.personsIndexKey(tenantId), Date.now(), id);
    updatePipeline.del(faceKey);
    if (faces.length) {
      updatePipeline.rpush(faceKey, ...faces.map((face) => JSON.stringify(face)));
    }
    updatePipeline.xadd(
      this.changeStreamKeyFor(tenantId),
      'MAXLEN',
      '~',
      String(this.changeStreamMaxLen),
      '*',
      ...streamEntry.fields,
    );
    const execResult = await updatePipeline.exec();
    const cursor = this.extractStreamCursor(execResult?.[execResult.length - 1]?.[1]);

    return {
      person,
      change: {
        cursor,
        eventId: streamEntry.eventId,
        type: 'watchlist.person.upsert',
        personId: id,
        occurredAt: streamEntry.occurredAt,
        person,
      },
    };
  }

  async getPerson(tenantId: string, id: string): Promise<WatchlistPerson | null> {
    if (this.personModel || this.requiresMongoAuthority()) {
      const personModel = this.requireMongoModel(
        this.personModel,
        'getPerson',
        WatchlistPersonEntity.name,
      );
      const row = await personModel.findOne({ tenantId, personId: id }).lean().exec();
      return this.personFromAuthority(row);
    }

    const redis = this.requireRedis('getPerson');
    const raw = await redis.get(this.personKey(tenantId, id));
    return this.parsePerson(raw, id);
  }

  async deletePerson(tenantId: string, id: string): Promise<WatchlistSyncChange | null> {
    const existing = await this.getPerson(tenantId, id);
    if (!existing) {
      return null;
    }

    const streamEntry = this.createChangeStreamFields({
      type: 'watchlist.person.delete',
      personId: id,
      tombstone: { personId: id },
    });

    const redis = this.requireRedis('deletePerson');
    await this.deletePersonAuthority(tenantId, id);
    const execResult = await redis
      .multi()
      .del(this.personKey(tenantId, id))
      .del(this.facesKey(tenantId, id))
      .zrem(this.personsIndexKey(tenantId), id)
      .xadd(
        this.changeStreamKeyFor(tenantId),
        'MAXLEN',
        '~',
        String(this.changeStreamMaxLen),
        '*',
        ...streamEntry.fields,
      )
      .exec();
    await this.pruneRedisMatches(tenantId, id);
    const cursor = this.extractStreamCursor(execResult?.[execResult.length - 1]?.[1]);
    return {
      cursor,
      eventId: streamEntry.eventId,
      type: 'watchlist.person.delete',
      personId: id,
      occurredAt: streamEntry.occurredAt,
      tombstone: { personId: id },
    };
  }

  async recordMatch(tenantId: string, match: WatchlistMatch) {
    await this.persistMatchAuthority(tenantId, match);
    const redis = this.requireRedis('recordMatch');
    const payload = JSON.stringify(match);
    await redis
      .multi()
      .lpush(this.matchListKey(tenantId), payload)
      .ltrim(this.matchListKey(tenantId), 0, 499)
      .exec();
    await redis.sadd(this.matchProjectionIdsKey(tenantId), match.alertId ?? match.id);

    await this.updateLastSeen(tenantId, match.personId, match.ts);
  }

  async listSubscribers(tenantId: string): Promise<WhatsappSubscriber[]> {
    if (this.subscriberModel || this.requiresMongoAuthority()) {
      const subscriberModel = this.requireMongoModel(
        this.subscriberModel,
        'listSubscribers',
        WatchlistSubscriberEntity.name,
      );
      const rows = await subscriberModel.find({ tenantId }).sort({ createdAt: -1 }).lean().exec();
      return rows
        .map((row) => this.safeObject<WhatsappSubscriber>(row.subscriber))
        .filter((item): item is WhatsappSubscriber => Boolean(item));
    }

    const redis = this.requireRedis('listSubscribers');
    const rows = await redis.lrange(this.subscriberKey(tenantId), 0, -1);
    return rows
      .map((row) => this.safeParse<WhatsappSubscriber>(row))
      .filter((item): item is WhatsappSubscriber => Boolean(item));
  }

  async addSubscriber(tenantId: string, subscriber: WhatsappSubscriber) {
    if (this.subscriberModel || this.requiresMongoAuthority()) {
      const subscriberModel = this.requireMongoModel(
        this.subscriberModel,
        'addSubscriber',
        WatchlistSubscriberEntity.name,
      );
      await subscriberModel
        .updateOne(
          { tenantId, subscriberId: this.subscriberId(subscriber) },
          {
            $set: {
              tenantId,
              subscriberId: this.subscriberId(subscriber),
              subscriber,
            },
          },
          { upsert: true },
        )
        .exec();
    }
    const redis = this.requireRedis('addSubscriber');
    await redis.lpush(this.subscriberKey(tenantId), JSON.stringify(subscriber));
  }

  async resolveAlertMatchThreshold(tenantId: string, personId: string) {
    const person = await this.getPerson(tenantId, personId);
    if (!person || person.id !== personId) {
      return {
        resolved: false as const,
        thresholdApplied: null,
        thresholdSource: 'unknown' as const,
        reasonCode: 'watchlist_person_not_found_or_wrong_tenant' as const,
      };
    }
    const source = (
      person as WatchlistPerson & {
        similarityThresholdSource?: 'global' | 'person';
      }
    ).similarityThresholdSource;
    const threshold = source === 'global' ? this.defaultThreshold : person.similarityThreshold;
    if (
      (source !== 'global' && source !== 'person') ||
      !Number.isFinite(threshold) ||
      threshold < 0 ||
      threshold > 1
    ) {
      return {
        resolved: false as const,
        thresholdApplied: null,
        thresholdSource: 'unknown' as const,
        reasonCode: 'watchlist_historical_threshold_unavailable' as const,
      };
    }
    return {
      resolved: true as const,
      thresholdApplied: threshold,
      thresholdSource: source,
      profileRevision: this.personThresholdRevision(person),
    };
  }

  computeSummary(people: WatchlistPerson[], matches: WatchlistMatch[]): WatchlistSummary {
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
    params: WatchlistAlertMatchIngest,
  ): Promise<
    | 'projected'
    | 'already_projected'
    | 'projection_in_progress'
    | 'target_unavailable'
    | 'below_threshold'
    | 'indeterminate'
  > {
    const projectionClaimToken = randomUUID();
    const projectionRedis = this.requireRedis('ingestAlertMatch');
    const projectionClaimed = await projectionRedis.set(
      this.matchProjectionClaimKey(tenantId, params.alertId),
      projectionClaimToken,
      'PX',
      30_000,
      'NX',
    );
    if (projectionClaimed !== 'OK') {
      const authoritative = await this.findMatchByAlertId(tenantId, params.alertId);
      return authoritative ? 'already_projected' : 'projection_in_progress';
    }
    try {
      const person = await this.getPerson(tenantId, params.watchlistPersonId);
      if (!person || person.id !== params.watchlistPersonId) {
        await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
        return 'target_unavailable';
      }
      const existing = await this.findMatchByAlertId(tenantId, params.alertId);
      if (existing) {
        await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
        return 'already_projected';
      }
      const globalPolicy = await this.getPolicy(tenantId);
      const personPolicy = person.alertPolicy as
        | ({
            notifications?: { email?: string[]; whatsapp?: string[] };
            recipientMode?: RecipientMode;
            enabled?: boolean;
            notifyOnSeverities?: Array<'low' | 'medium' | 'high' | 'critical'>;
          } & Record<string, unknown>)
        | undefined;
      const recordedAt = new Date().toISOString();
      const resolvedPolicy = resolveWatchlistPolicy({
        tenantId,
        watchlistPersonId: person.id,
        policyRevision:
          params.profileRevision !== undefined
            ? `profile:${params.profileRevision}`
            : 'event-profile-revision-unavailable',
        mode: personPolicy?.recipientMode,
        notificationsEnabled: globalPolicy?.enabled !== false && personPolicy?.enabled !== false,
        globalNotifications: globalPolicy?.notifications,
        personNotifications: personPolicy?.notifications,
        severities: personPolicy?.notifyOnSeverities,
        resolvedAt: recordedAt,
      });
      const match: WatchlistMatch & { resolvedPolicy: typeof resolvedPolicy } = {
        id: params.alertId,
        alertId: params.alertId,
        personId: params.watchlistPersonId,
        cameraId: params.cameraResourceId,
        cameraResourceId: params.cameraResourceId,
        cameraName: params.cameraResourceId,
        site: 'unknown',
        ts: params.occurredAt,
        similarity: params.matchScore,
        matchScore: params.matchScore,
        thresholdApplied: params.thresholdApplied,
        thresholdSource: params.thresholdSource,
        decision: params.decision,
        matchedAt: params.decision === 'matched' ? params.occurredAt : undefined,
        profileRevision: params.profileRevision,
        matcherVersion: params.matcherVersion,
        evidenceState: params.evidenceState,
        resolvedPolicy,
      };
      if (params.decision !== 'matched') {
        await this.recordDecision(tenantId, match);
        await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
        return params.decision;
      }
      await this.recordMatch(tenantId, match);
      await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
      return 'projected';
    } catch (error) {
      await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
      throw error;
    }
  }

  private async recordDecision(tenantId: string, match: WatchlistMatch) {
    await this.persistMatchAuthority(tenantId, match);
    const redis = this.requireRedis('recordDecision');
    await redis.sadd(this.matchProjectionIdsKey(tenantId), match.alertId ?? match.id);
    await redis.set(this.matchDecisionKey(tenantId, match.id), JSON.stringify(match), 'NX');
  }

  private async releaseMatchProjectionClaim(tenantId: string, alertId: string, token: string) {
    const redis = this.requireRedis('releaseMatchProjectionClaim');
    const key = this.matchProjectionClaimKey(tenantId, alertId);
    await redis.eval(RELEASE_MATCH_PROJECTION_CLAIM_LUA, 1, key, token);
  }

  private async findMatchByAlertId(tenantId: string, alertId: string) {
    if (this.matchModel || this.requiresMongoAuthority()) {
      const matchModel = this.requireMongoModel(
        this.matchModel,
        'findMatchByAlertId',
        WatchlistMatchEntity.name,
      );
      return matchModel.findOne({ tenantId, matchId: alertId }).lean().exec();
    }
    const redis = this.requireRedis('findMatchByAlertId');
    const decision = await redis.get(this.matchDecisionKey(tenantId, alertId));
    const parsedDecision = this.safeParse<WatchlistMatch>(decision);
    if (parsedDecision && (parsedDecision.alertId === alertId || parsedDecision.id === alertId)) {
      return parsedDecision;
    }
    const entries = await redis.lrange(this.matchListKey(tenantId), 0, 499);
    return entries.find((entry) => this.safeParse<WatchlistMatch>(entry)?.id === alertId);
  }

  private stringField(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private objectField(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  }

  async getSnapshot(tenantId: string): Promise<WatchlistSyncSnapshot> {
    const policy = await this.getPolicy(tenantId);
    return {
      people: (await this.listPeople(tenantId)).map((person) => this.redactPersonForSync(person)),
      policy: policy ? this.redactPolicyForSync(policy) : undefined,
      nextCursor: await this.getLatestChangeCursor(tenantId),
    };
  }

  async getPolicy(tenantId: string): Promise<WatchlistAlertPolicy | undefined> {
    if (this.policyModel || this.requiresMongoAuthority()) {
      const policyModel = this.requireMongoModel(
        this.policyModel,
        'getPolicy',
        WatchlistPolicyEntity.name,
      );
      const row = await policyModel
        .findOne({ tenantId, policyKey: 'watchlist_match' })
        .lean()
        .exec();
      const policy = this.safeObject<WatchlistAlertPolicy>(row?.policy);
      return policy ?? undefined;
    }

    const redis = this.requireRedis('getPolicy');
    const raw = await redis.get(this.policyKey(tenantId));
    const policy = this.safeParse<WatchlistAlertPolicy>(raw);
    return policy ?? undefined;
  }

  async upsertPolicy(
    tenantId: string,
    policy: WatchlistAlertPolicy,
  ): Promise<WatchlistSyncChange & { entityVersion?: number }> {
    const safePolicy = this.redactPolicyForSync(policy);
    const streamEntry = this.createChangeStreamFields({
      type: 'watchlist.policy.upsert',
      policy: safePolicy,
    });
    const revision = await this.persistPolicyAuthority(tenantId, policy);
    const redis = this.requireRedis('upsertPolicy');
    const execResult = await redis
      .multi()
      .set(this.policyKey(tenantId), JSON.stringify(safePolicy))
      .xadd(
        this.changeStreamKeyFor(tenantId),
        'MAXLEN',
        '~',
        String(this.changeStreamMaxLen),
        '*',
        ...streamEntry.fields,
      )
      .exec();
    const cursor = this.extractStreamCursor(execResult?.[execResult.length - 1]?.[1]);
    return {
      cursor,
      eventId: streamEntry.eventId,
      type: 'watchlist.policy.upsert',
      occurredAt: streamEntry.occurredAt,
      entityVersion: revision,
      policy: safePolicy,
    };
  }

  async claimPolicyProjection(tenantId?: string): Promise<WatchlistPolicyProjection | null> {
    const policyModel = this.requireMongoModel(
      this.policyModel,
      'claimPolicyProjection',
      WatchlistPolicyEntity.name,
    );
    const now = new Date();
    const row = await policyModel
      .findOneAndUpdate(
        {
          ...(tenantId ? { tenantId } : {}),
          policyKey: 'watchlist_match',
          projectionStatus: { $in: ['pending', 'projecting'] },
          projectionNextAttemptAt: { $lte: now },
          $or: [
            { projectionLeaseUntil: { $exists: false } },
            { projectionLeaseUntil: null },
            { projectionLeaseUntil: { $lte: now } },
          ],
        },
        {
          $set: {
            projectionStatus: 'projecting',
            projectionLeaseUntil: new Date(now.getTime() + 30_000),
          },
          $inc: { projectionAttemptCount: 1 },
        },
        { new: true, sort: { projectionNextAttemptAt: 1 } },
      )
      .lean()
      .exec();
    const policy = this.safeObject<WatchlistAlertPolicy>(row?.policy);
    if (!row || !policy) {
      return null;
    }
    return { tenantId: row.tenantId, revision: row.revision, policy };
  }

  async markPolicyProjectionSucceeded(tenantId: string, revision: number) {
    const policyModel = this.requireMongoModel(
      this.policyModel,
      'markPolicyProjectionSucceeded',
      WatchlistPolicyEntity.name,
    );
    await policyModel
      .updateOne(
        { tenantId, policyKey: 'watchlist_match', revision },
        {
          $set: {
            projectionStatus: 'projected',
            projectedRevision: revision,
          },
          $unset: {
            projectionLeaseUntil: '',
            projectionLastError: '',
          },
        },
      )
      .exec();
  }

  async markPolicyProjectionRetry(tenantId: string, revision: number, error: unknown) {
    const policyModel = this.requireMongoModel(
      this.policyModel,
      'markPolicyProjectionRetry',
      WatchlistPolicyEntity.name,
    );
    const message = error instanceof Error ? error.message : String(error);
    await policyModel
      .updateOne(
        { tenantId, policyKey: 'watchlist_match', revision },
        {
          $set: {
            projectionStatus: 'pending',
            projectionNextAttemptAt: new Date(Date.now() + 5_000),
            projectionLastError: message.slice(0, 1_000),
          },
          $unset: { projectionLeaseUntil: '' },
        },
      )
      .exec();
  }

  /** Undefined when this tenant has no Mongo policy row (pure-Redis mode or never written). */
  async getPolicyProjectionState(
    tenantId: string,
  ): Promise<WatchlistPolicyProjectionState | undefined> {
    if (!this.policyModel && !this.requiresMongoAuthority()) {
      return undefined;
    }
    const policyModel = this.requireMongoModel(
      this.policyModel,
      'getPolicyProjectionState',
      WatchlistPolicyEntity.name,
    );
    const row = await policyModel
      .findOne({ tenantId, policyKey: 'watchlist_match' })
      .select(
        'revision projectedRevision projectionStatus projectionAttemptCount projectionRequestedAt projectionLastError',
      )
      .lean()
      .exec();
    if (!row) {
      return undefined;
    }
    return {
      revision: row.revision ?? 0,
      projectedRevision: row.projectedRevision ?? 0,
      projectionStatus: row.projectionStatus ?? 'pending',
      projectionAttemptCount: row.projectionAttemptCount ?? 0,
      projectionRequestedAt: row.projectionRequestedAt,
      projectionLastError: row.projectionLastError,
    };
  }

  /**
   * Cross-tenant projection backlog for the health surface: counts and an age only, never
   * tenant data. Rows written before `projectionRequestedAt` existed report a null age.
   */
  async getProjectionBacklog(): Promise<WatchlistProjectionBacklog> {
    if (!this.policyModel && !this.requiresMongoAuthority()) {
      return { pendingCount: 0, oldestPendingSeconds: null };
    }
    const policyModel = this.requireMongoModel(
      this.policyModel,
      'getProjectionBacklog',
      WatchlistPolicyEntity.name,
    );
    // ponytail: $expr collection scan; the collection holds one row per tenant.
    const notApplied = {
      policyKey: 'watchlist_match',
      $or: [
        { projectionStatus: { $ne: 'projected' } },
        { $expr: { $lt: ['$projectedRevision', '$revision'] } },
      ],
    };
    const [pendingCount, oldest] = await Promise.all([
      policyModel.countDocuments(notApplied).exec(),
      policyModel
        .findOne({ ...notApplied, projectionRequestedAt: { $ne: null } })
        .select('projectionRequestedAt')
        .sort({ projectionRequestedAt: 1 })
        .lean()
        .exec(),
    ]);
    const requestedAt = oldest?.projectionRequestedAt;
    return {
      pendingCount,
      oldestPendingSeconds: requestedAt
        ? Math.max(0, Math.round((Date.now() - requestedAt.getTime()) / 1_000))
        : null,
    };
  }

  async listChanges(
    tenantId: string,
    after?: string,
    limit = 100,
  ): Promise<WatchlistSyncChangesResponse> {
    const redis = this.requireRedis('listChanges');
    const normalizedAfter = after?.trim();
    if (normalizedAfter) {
      const earliestEntries = (await redis.xrange(
        this.changeStreamKeyFor(tenantId),
        '-',
        '+',
        'COUNT',
        1,
      )) as Array<[string, string[]]>;
      const earliestCursor = earliestEntries[0]?.[0];
      if (earliestCursor && this.compareStreamIds(normalizedAfter, earliestCursor) < 0) {
        throw new GoneException(
          'watchlist change cursor is older than retained stream history; recover with snapshot',
        );
      }
    }
    const entries = (await redis.xrange(
      this.changeStreamKeyFor(tenantId),
      normalizedAfter ? `(${normalizedAfter}` : '-',
      '+',
      'COUNT',
      Math.max(1, Math.min(Math.trunc(limit), 500)),
    )) as Array<[string, string[]]>;

    const changes = entries
      .map(([cursor, fields]) => this.parseChangeEntry(cursor, fields))
      .map((change) =>
        change?.person ? { ...change, person: this.redactPersonForSync(change.person) } : change,
      )
      .filter((change): change is WatchlistSyncChange => Boolean(change));

    return {
      changes,
      nextCursor: changes.length ? changes[changes.length - 1]?.cursor : after,
    };
  }

  async getSyncConfig(tenantId: string, clientId: string): Promise<StoredSyncConfig | null> {
    if (this.syncConfigModel || this.requiresMongoAuthority()) {
      const syncConfigModel = this.requireMongoModel(
        this.syncConfigModel,
        'getSyncConfig',
        WatchlistSyncConfigEntity.name,
      );
      const row = await syncConfigModel.findOne({ tenantId, clientId }).lean().exec();
      return this.safeObject<StoredSyncConfig>(row?.config);
    }

    const redis = this.requireRedis('getSyncConfig');
    const raw = await redis.get(this.syncConfigKey(tenantId, clientId));
    return this.safeParse<StoredSyncConfig>(raw);
  }

  async upsertSyncConfig(
    tenantId: string,
    clientId: string,
    input: {
      clientId: string;
      enabled: boolean;
      webhookUrl?: string;
      signingSecret?: string;
      replayWindowSeconds?: number;
      subscribedEvents?: Array<
        'watchlist.person.upsert' | 'watchlist.person.delete' | 'watchlist.policy.upsert'
      >;
    },
  ): Promise<StoredSyncConfig> {
    const redis = this.requireRedis('upsertSyncConfig');
    const existing = await this.getSyncConfig(tenantId, clientId);
    const next: StoredSyncConfig = {
      clientId,
      enabled: input.enabled,
      webhookUrl: input.webhookUrl ?? existing?.webhookUrl,
      subscribedEvents: input.subscribedEvents?.length
        ? input.subscribedEvents
        : existing?.subscribedEvents?.length
          ? existing.subscribedEvents
          : ['watchlist.person.upsert', 'watchlist.person.delete'],
      replayWindowSeconds: input.replayWindowSeconds ?? existing?.replayWindowSeconds ?? 300,
      updatedAt: new Date().toISOString(),
      lastDeliveredAt: existing?.lastDeliveredAt,
      signingSecret:
        input.signingSecret?.trim() ||
        existing?.signingSecret ||
        randomBytes(32).toString('base64url'),
    };

    await this.persistSyncConfigAuthority(tenantId, clientId, next);

    await redis
      .multi()
      .set(this.syncConfigKey(tenantId, clientId), JSON.stringify(next))
      .sadd(this.syncClientIndexKey(tenantId), clientId)
      .exec();
    return next;
  }

  async listSyncConfigs(tenantId: string): Promise<StoredSyncConfig[]> {
    if (this.syncConfigModel || this.requiresMongoAuthority()) {
      const syncConfigModel = this.requireMongoModel(
        this.syncConfigModel,
        'listSyncConfigs',
        WatchlistSyncConfigEntity.name,
      );
      const rows = await syncConfigModel.find({ tenantId }).sort({ updatedAt: -1 }).lean().exec();
      return rows
        .map((row) => this.safeObject<StoredSyncConfig>(row.config))
        .filter((row): row is StoredSyncConfig => Boolean(row));
    }

    const redis = this.requireRedis('listSyncConfigs');
    const clientIds = await redis.smembers(this.syncClientIndexKey(tenantId));
    if (!clientIds.length) {
      return [];
    }
    const rows = await redis.mget(
      clientIds.map((clientId) => this.syncConfigKey(tenantId, clientId)),
    );
    return rows
      .map((row) => this.safeParse<StoredSyncConfig>(row))
      .filter((row): row is StoredSyncConfig => Boolean(row));
  }

  async updateSyncLastDeliveredAt(tenantId: string, clientId: string, deliveredAt: string) {
    const existing = await this.getSyncConfig(tenantId, clientId);
    if (!existing) {
      return;
    }
    await this.persistSyncConfigAuthority(tenantId, clientId, {
      ...existing,
      lastDeliveredAt: deliveredAt,
    });
    const redis = this.requireRedis('updateSyncLastDeliveredAt');
    await redis.set(
      this.syncConfigKey(tenantId, clientId),
      JSON.stringify({
        ...existing,
        lastDeliveredAt: deliveredAt,
      }),
    );
  }

  private async updateLastSeen(tenantId: string, personId: string, tsIso: string) {
    if (this.personModel || this.requiresMongoAuthority()) {
      this.requireMongoModel(this.personModel, 'updateLastSeen', WatchlistPersonEntity.name);
      const existing = await this.getPerson(tenantId, personId);
      if (existing) {
        await this.persistPersonAuthority(
          tenantId,
          {
            ...existing,
            lastSeenAt: tsIso,
            updatedAt: new Date().toISOString(),
          },
          this.storedFacesFromPerson(existing),
        );
      }
    }
    const redis = this.requireRedis('updateLastSeen');
    const key = this.personKey(tenantId, personId);
    const raw = await redis.get(key);
    const parsed = this.parsePerson(raw, personId);
    if (!parsed) return;
    parsed.lastSeenAt = tsIso;
    await redis.set(key, JSON.stringify(parsed));
  }

  private async pruneRedisMatches(tenantId: string, personId: string) {
    if (this.matchModel) {
      await this.matchModel.deleteMany({ tenantId, personId }).exec();
    }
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

  private buildGcsStorageReference(
    input: {
      storageKey?: string;
      storageBucket?: string;
    },
    tenantId: string,
    personId: string,
  ): WatchlistStorageReference | undefined {
    const objectKey = input.storageKey?.trim();
    const bucket = input.storageBucket?.trim() || process.env.GCS_WATCHLIST_BUCKET?.trim();
    if (!objectKey || !bucket || !this.isAllowedWatchlistObjectKey(objectKey, tenantId, personId)) {
      return undefined;
    }
    return {
      provider: 'gcs',
      bucket,
      objectKey,
      uri: `gs://${bucket}/${objectKey}`,
    };
  }

  private isAllowedWatchlistObjectKey(objectKey: string, tenantId: string, personId: string) {
    const tenantSegment = encodeURIComponent(tenantId.trim() || 'unknown');
    const personSegment = encodeURIComponent(personId.trim() || 'unknown');
    return objectKey.startsWith(`tenant/${tenantSegment}/watchlist/${personSegment}/`);
  }

  private personsIndexKey(tenantId: string) {
    return this.tenantKey(tenantId, PERSON_INDEX_KEY);
  }

  private matchListKey(tenantId: string) {
    return this.tenantKey(tenantId, MATCH_LIST_KEY);
  }
  private matchDecisionKey(tenantId: string, alertId: string) {
    return this.tenantKey(tenantId, `watchlist:match-decision:${alertId}`);
  }
  private matchProjectionIdsKey(tenantId: string) {
    return this.tenantKey(tenantId, 'watchlist:match-projection-ids');
  }

  private matchProjectionClaimKey(tenantId: string, alertId: string) {
    return this.tenantKey(tenantId, `watchlist:match-projection-claim:${alertId}`);
  }

  private subscriberKey(tenantId: string) {
    return this.tenantKey(tenantId, SUBSCRIBER_KEY);
  }

  private policyKey(tenantId: string) {
    return this.tenantKey(tenantId, POLICY_KEY);
  }

  private changeStreamKeyFor(tenantId: string) {
    return this.tenantKey(tenantId, this.changeStreamKey);
  }

  private syncClientIndexKey(tenantId: string) {
    return this.tenantKey(tenantId, SYNC_CLIENT_INDEX_KEY);
  }

  private syncConfigKey(tenantId: string, clientId: string) {
    return this.tenantKey(tenantId, `watchlist:sync:client:${clientId}`);
  }

  private parsePerson(value: string | null, fallbackId: string): WatchlistPerson | null {
    const parsed = this.safeParse<WatchlistPerson>(value);
    if (!parsed) {
      return null;
    }
    return {
      ...parsed,
      id: parsed.id ?? fallbackId,
      updatedAt: parsed.updatedAt ?? parsed.createdAt,
    };
  }

  private personFromAuthority(
    row?: { personId?: string; person?: unknown } | null,
  ): WatchlistPerson | null {
    const parsed = this.safeObject<WatchlistPerson>(row?.person);
    if (!parsed) {
      return null;
    }
    return {
      ...parsed,
      id: parsed.id ?? row?.personId ?? '',
      updatedAt: parsed.updatedAt ?? parsed.createdAt,
    };
  }

  private async persistPersonAuthority(
    tenantId: string,
    person: WatchlistPerson,
    faces: StoredFace[],
  ) {
    if (!this.personModel && !this.requiresMongoAuthority()) {
      return;
    }
    const personModel = this.requireMongoModel(
      this.personModel,
      'persistPersonAuthority',
      WatchlistPersonEntity.name,
    );
    await personModel
      .updateOne(
        { tenantId, personId: person.id },
        {
          $set: {
            tenantId,
            personId: person.id,
            person,
            faces,
          },
        },
        { upsert: true },
      )
      .exec();
  }

  private async deletePersonAuthority(tenantId: string, personId: string) {
    if (this.requiresMongoAuthority()) {
      const personModel = this.requireMongoModel(
        this.personModel,
        'deletePersonAuthority',
        WatchlistPersonEntity.name,
      );
      const matchModel = this.requireMongoModel(
        this.matchModel,
        'deletePersonAuthority',
        WatchlistMatchEntity.name,
      );
      await Promise.all([
        personModel.deleteOne({ tenantId, personId }).exec(),
        matchModel.deleteMany({ tenantId, personId }).exec(),
      ]);
      return;
    }

    await Promise.all([
      this.personModel?.deleteOne({ tenantId, personId }).exec(),
      this.matchModel?.deleteMany({ tenantId, personId }).exec(),
    ]);
  }

  private async persistMatchAuthority(tenantId: string, match: WatchlistMatch) {
    if (!this.matchModel && !this.requiresMongoAuthority()) {
      return;
    }
    const matchModel = this.requireMongoModel(
      this.matchModel,
      'persistMatchAuthority',
      WatchlistMatchEntity.name,
    );
    const occurredAt = new Date(match.ts);
    await matchModel
      .updateOne(
        { tenantId, matchId: match.id },
        {
          $set: {
            tenantId,
            matchId: match.id,
            personId: match.personId,
            match,
            occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
          },
        },
        { upsert: true },
      )
      .exec();
  }

  private async persistSyncConfigAuthority(
    tenantId: string,
    clientId: string,
    config: StoredSyncConfig,
  ) {
    if (!this.syncConfigModel && !this.requiresMongoAuthority()) {
      return;
    }
    const syncConfigModel = this.requireMongoModel(
      this.syncConfigModel,
      'persistSyncConfigAuthority',
      WatchlistSyncConfigEntity.name,
    );
    await syncConfigModel
      .updateOne(
        { tenantId, clientId },
        {
          $set: {
            tenantId,
            clientId,
            config,
          },
        },
        { upsert: true },
      )
      .exec();
  }

  private async persistPolicyAuthority(tenantId: string, policy: WatchlistAlertPolicy) {
    if (!this.policyModel && !this.requiresMongoAuthority()) {
      return undefined;
    }
    const policyModel = this.requireMongoModel(
      this.policyModel,
      'persistPolicyAuthority',
      WatchlistPolicyEntity.name,
    );
    const row = await policyModel
      .findOneAndUpdate(
        { tenantId, policyKey: 'watchlist_match' },
        {
          $set: {
            tenantId,
            policyKey: 'watchlist_match',
            policy,
            projectionStatus: 'pending',
            projectionNextAttemptAt: new Date(),
            projectionRequestedAt: new Date(),
            projectionAttemptCount: 0,
          },
          $inc: { revision: 1 },
          $setOnInsert: { projectedRevision: 0 },
          $unset: {
            projectionLeaseUntil: '',
            projectionLastError: '',
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();
    return row?.revision;
  }

  private storedFacesFromPerson(person: WatchlistPerson): StoredFace[] {
    return (person.attachments ?? []).map((attachment, index) => ({
      id: attachment.id ?? `${person.id}-face-${index + 1}`,
      label: attachment.label,
      dataUrl: attachment.url,
      storageKey:
        attachment.storage?.objectKey ??
        (typeof attachment.meta?.storageKey === 'string' ? attachment.meta.storageKey : undefined),
      storageBucket:
        attachment.storage?.bucket ??
        (typeof attachment.meta?.storageBucket === 'string'
          ? attachment.meta.storageBucket
          : undefined),
      embeddingId:
        typeof attachment.meta?.embeddingId === 'string' ? attachment.meta.embeddingId : undefined,
      uploadedAt: attachment.uploadedAt,
    }));
  }

  private safeObject<T>(value: unknown): T | null {
    if (!value || typeof value !== 'object') {
      return null;
    }
    return value as T;
  }

  private subscriberId(subscriber: WhatsappSubscriber) {
    const source = subscriber as Record<string, unknown>;
    for (const key of ['id', 'phone', 'phoneNumber', 'waId', 'whatsappId']) {
      const value = source[key];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    return JSON.stringify(subscriber);
  }

  private async persistCreateSubscribers(
    tenantId: string,
    subscribers: WatchlistCreateInput['subscribers'],
  ) {
    if (!subscribers?.length) {
      return;
    }
    for (const subscriber of subscribers) {
      if (subscriber.type !== 'whatsapp') {
        continue;
      }
      const phoneNumber = this.normalizeWhatsappAddress(subscriber.value);
      if (!phoneNumber) {
        continue;
      }
      await this.addSubscriber(tenantId, {
        id: phoneNumber,
        phoneNumber,
        label: subscriber.label,
        createdAt: new Date().toISOString(),
        active: true,
      });
    }
  }

  private normalizeWhatsappAddress(value: string) {
    const trimmed = value.trim();
    if (!trimmed) {
      return '';
    }
    return trimmed.startsWith('whatsapp:') ? trimmed : `whatsapp:${trimmed}`;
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

  private async getLatestChangeCursor(tenantId: string) {
    const redis = this.requireRedis('getLatestChangeCursor');
    const entries = (await redis.xrevrange(
      this.changeStreamKeyFor(tenantId),
      '+',
      '-',
      'COUNT',
      1,
    )) as Array<[string, string[]]>;
    return entries[0]?.[0];
  }

  private createChangeStreamFields(input: {
    type: 'watchlist.person.upsert' | 'watchlist.person.delete' | 'watchlist.policy.upsert';
    personId?: string;
    person?: WatchlistPerson;
    policy?: WatchlistAlertPolicy;
    tombstone?: { personId: string };
  }) {
    const eventId = randomUUID();
    const occurredAt = new Date().toISOString();
    const fields = [
      'eventId',
      eventId,
      'schemaVersion',
      '1',
      'type',
      input.type,
      'occurredAt',
      occurredAt,
      'name',
      input.person?.name ?? '',
      'photos',
      String(input.person?.photoCount ?? 0),
    ];
    if (input.personId) {
      fields.push('personId', input.personId);
    }
    if (input.person) {
      fields.push('person', JSON.stringify(this.redactPersonForSync(input.person)));
    }
    if (input.policy) {
      fields.push('policy', JSON.stringify(this.redactPolicyForSync(input.policy)));
    }
    if (input.tombstone) {
      fields.push('tombstone', JSON.stringify(input.tombstone));
    }
    return { eventId, occurredAt, fields };
  }

  private redactPersonForSync(person: WatchlistPerson): WatchlistPerson {
    const policy = person.alertPolicy;
    if (!policy?.notifications) {
      return person;
    }
    const { notifications: _notifications, ...safePolicy } = policy;
    return {
      ...person,
      alertPolicy: safePolicy,
    };
  }

  private redactPolicyForSync(policy: WatchlistAlertPolicy): WatchlistAlertPolicy {
    const {
      notifications: _notifications,
      legacyWhatsappSubscribers: _legacyWhatsappSubscribers,
      ...safePolicy
    } = policy;
    return safePolicy;
  }

  private extractStreamCursor(value: unknown): string {
    return typeof value === 'string' && value.trim() ? value.trim() : '0-0';
  }

  private parseChangeEntry(cursor: string, fields: string[]): WatchlistSyncChange | null {
    const map = new Map<string, string>();
    for (let index = 0; index < fields.length; index += 2) {
      map.set(fields[index], fields[index + 1] ?? '');
    }
    const type = map.get('type');
    if (
      type !== 'watchlist.person.upsert' &&
      type !== 'watchlist.person.delete' &&
      type !== 'watchlist.policy.upsert'
    ) {
      return null;
    }
    const base = {
      cursor,
      eventId: map.get('eventId')?.trim() || cursor,
      type,
      occurredAt: map.get('occurredAt')?.trim() || new Date(0).toISOString(),
      schemaVersion: Number(map.get('schemaVersion') ?? '1') || 1,
    };
    if (type === 'watchlist.policy.upsert') {
      const policy = this.safeParse<WatchlistAlertPolicy>(map.get('policy'));
      return policy
        ? {
            ...base,
            type: 'watchlist.policy.upsert',
            policy: this.redactPolicyForSync(policy),
          }
        : null;
    }
    const personId = map.get('personId')?.trim();
    if (!personId) {
      return null;
    }
    const person = this.safeParse<WatchlistPerson>(map.get('person'));
    const tombstone = this.safeParse<{ personId: string }>(map.get('tombstone'));
    return {
      ...base,
      type,
      personId,
      person: person ? { ...person, id: person.id ?? personId } : undefined,
      tombstone: tombstone?.personId ? tombstone : undefined,
    };
  }

  private compareStreamIds(left: string, right: string) {
    const [leftMs, leftSeq] = left.split('-').map((part) => Number(part));
    const [rightMs, rightSeq] = right.split('-').map((part) => Number(part));
    if (
      !Number.isFinite(leftMs) ||
      !Number.isFinite(leftSeq) ||
      !Number.isFinite(rightMs) ||
      !Number.isFinite(rightSeq)
    ) {
      return 0;
    }
    if (leftMs !== rightMs) {
      return leftMs - rightMs;
    }
    return leftSeq - rightSeq;
  }
}
