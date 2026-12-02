import { resolveWatchlistPolicy, type RecipientMode } from './watchlist-match-decision';
import {WatchlistAlertMatchProjectionSchema} from '../dto/watchlist-match-projection.dto';
import {watchlistClassificationHash,watchlistClassificationOccurrenceId,type WatchlistMatchReceiptRequest} from '../dto/watchlist-match-receipt.dto';
import {
  ConflictException,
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
import { z } from 'zod';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ClientProxy } from '@nestjs/microservices';
import { resolveAiServiceDeploymentMode } from '@veyviz/contracts';
import { WATCHLIST_RECOGNITION_ALERT_PREFIX } from '@veyviz/contracts/dist/watchlist-recognition-v1';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import {
  loadDirectAiWatchlistTargets,
  loadWatchlistSyncAssociations,
  publishDirectAiWatchlistNotice,
  publishWatchlistSyncNotice,
} from './watchlist-sync-notice';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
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
import { WatchlistPersonEntity, type WatchlistWithdrawal } from '../models/watchlist-person.model';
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

const MATCH_IDENTITY_FIELDS = ['id','alertId','personId','cameraId','cameraResourceId','ts','similarity','matchScore',
  'thresholdApplied','thresholdSource','decision','profileRevision','matcherVersion','evidenceState'] as const;
function sameMatchIdentity(stored:unknown,expected:unknown):boolean {
  if(!stored||typeof stored!=='object'||Array.isArray(stored)||!expected||typeof expected!=='object'||Array.isArray(expected))return false;
  const left=stored as Record<string,unknown>,right=expected as Record<string,unknown>;
  return MATCH_IDENTITY_FIELDS.every(field=>left[field]===right[field]);
}
function expectedMatchIdentity(input:WatchlistAlertMatchIngest){return {id:input.alertId,alertId:input.alertId,personId:input.watchlistPersonId,
  cameraId:input.cameraResourceId,cameraResourceId:input.cameraResourceId,ts:input.occurredAt,similarity:input.matchScore,matchScore:input.matchScore,
  thresholdApplied:input.thresholdApplied,thresholdSource:input.thresholdSource,decision:input.decision,profileRevision:input.profileRevision,
  matcherVersion:input.matcherVersion,evidenceState:input.evidenceState};}
function assertMatchReplay(existing:unknown,input:WatchlistAlertMatchIngest){
  const row=existing&&typeof existing==='object'&&!Array.isArray(existing)?existing as Record<string,unknown>:null;
  const match=row&&Object.prototype.hasOwnProperty.call(row,'match')?row.match:row;
  if(!sameMatchIdentity(match,expectedMatchIdentity(input)))throw new ConflictException('watchlist_match_replay_conflict');
}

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
// A completion marker is written atomically with both existing Redis projections.
// Old partial projections have no marker; repair removes only this alert's old list entries.
const PROJECT_MATCH_LUA = `
local function kind(key) return redis.call('TYPE',key).ok end
if (kind(KEYS[1]) ~= 'none' and kind(KEYS[1]) ~= 'list') or
   (kind(KEYS[2]) ~= 'none' and kind(KEYS[2]) ~= 'set') or
   (kind(KEYS[3]) ~= 'none' and kind(KEYS[3]) ~= 'string') then return redis.error_reply('watchlist_projection_type_conflict') end
local prior=redis.call('GET',KEYS[3])
if prior then
 local ok,body=pcall(cjson.decode,prior)
 if ok and body.__watchlistProjectionVersion == 1 then
  if body.__watchlistProjectionHash ~= ARGV[3] then return redis.error_reply('watchlist_projection_hash_conflict') end
  return 0
 end
end
local entries=redis.call('LRANGE',KEYS[1],0,499)
for _,entry in ipairs(entries) do
 local ok,body=pcall(cjson.decode,entry)
 if ok and type(body)=='table' and (body.id==ARGV[1] or body.alertId==ARGV[1]) then redis.call('LREM',KEYS[1],0,entry) end
end
redis.call('LPUSH',KEYS[1],ARGV[2]);redis.call('LTRIM',KEYS[1],0,499)
redis.call('SADD',KEYS[2],ARGV[1]);redis.call('SET',KEYS[3],ARGV[4]);return 1
`;

const RELEASE_MATCH_PROJECTION_CLAIM_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;
const SUBSCRIBER_KEY = 'watchlist:subscribers';
const SYNC_CLIENT_INDEX_KEY = 'watchlist:sync:clients';
const SYNC_NOTICE_PENDING_KEY = 'watchlist:sync:notice:pending';
const ACK_SYNC_NOTICE_LUA = `
if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then
  return redis.call('HDEL', KEYS[1], ARGV[1])
end
return 0
`;

// Validate types before any writes: Redis scripts do not roll back earlier writes on an error.
const PERSON_PROJECTION_TYPES_LUA = `
local expected = {'string', 'string', 'list', 'zset', 'stream', 'hash'}
for i = 1, #KEYS do
  local t = redis.call('TYPE', KEYS[i]).ok
  if t ~= 'none' and t ~= expected[i] then return redis.error_reply('watchlist projection key type invalid') end
end
`;
const UPSERT_PERSON_LUA = PERSON_PROJECTION_TYPES_LUA + `
if redis.call('EXISTS', KEYS[1]) == 1 then return redis.error_reply('watchlist person withdrawn') end
local faces = cjson.decode(ARGV[2])
redis.call('SET', KEYS[2], ARGV[1])
redis.call('DEL', KEYS[3])
for _, face in ipairs(faces) do redis.call('RPUSH', KEYS[3], face) end
redis.call('ZADD', KEYS[4], ARGV[3], ARGV[4])
local cursor = redis.call('XADD', KEYS[5], 'MAXLEN', '~', ARGV[5], '*', unpack(ARGV, 6, #ARGV - 1))
redis.call('HSET', KEYS[6], ARGV[#ARGV], cursor)
return cursor
`;
const WITHDRAW_PERSON_LUA = PERSON_PROJECTION_TYPES_LUA + `
local prior = redis.call('GET', KEYS[1])
local cursor = nil
if prior then
  local fence = cjson.decode(prior)
  if fence.eventId ~= ARGV[1] then return redis.error_reply('watchlist withdrawal identity conflict') end
  local rows = redis.call('XRANGE', KEYS[5], fence.cursor, fence.cursor, 'COUNT', 1)
  if #rows > 0 then cursor = fence.cursor end
end
if not cursor then
  cursor = redis.call('XADD', KEYS[5], 'MAXLEN', '~', ARGV[3], '*', unpack(ARGV, 4, #ARGV - 1))
  redis.call('HSET', KEYS[6], ARGV[#ARGV], cursor)
end
redis.call('SET', KEYS[1], cjson.encode({eventId = ARGV[1], cursor = cursor}))
redis.call('DEL', KEYS[2], KEYS[3])
redis.call('ZREM', KEYS[4], ARGV[2])
return cursor
`;
const LAST_SEEN_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
local raw = redis.call('GET', KEYS[2])
if not raw then return 0 end
if raw ~= ARGV[1] then return -1 end
local person = cjson.decode(raw)
person.lastSeenAt = ARGV[2]
redis.call('SET', KEYS[2], cjson.encode(person))
return 1
`;
const UPSERT_POLICY_LUA = `
local expected = {'string', 'stream', 'hash'}
for i = 1, #KEYS do
  local t = redis.call('TYPE', KEYS[i]).ok
  if t ~= 'none' and t ~= expected[i] then return redis.error_reply('watchlist policy key type invalid') end
end
redis.call('SET', KEYS[1], ARGV[1])
local cursor = redis.call('XADD', KEYS[2], 'MAXLEN', '~', ARGV[2], '*', unpack(ARGV, 4))
redis.call('HSET', KEYS[3], ARGV[3], cursor)
return cursor
`;

@Injectable()
export class WatchlistStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WatchlistStore.name);
  private redis: Redis | null = null;
  private ready = false;
  private withdrawalPoller?: AdaptivePoller;
  private syncNoticePoller?: AdaptivePoller;
  private syncNoticeClient?: ClientProxy;
  private syncNoticeScanCursor = '0';
  private syncNoticeScanRows: string[] = [];
  private drainingSyncNotices = false;
  private readonly aiDeploymentMode = resolveAiServiceDeploymentMode(process.env.AI_SERVICE_DEPLOYMENT_MODE);
  private readonly directAiMqttEnabled = process.env.AI_CLIENT_MQTT_ENABLED === 'true';
  private projectingWithdrawals = false;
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
    const mongoAuthority = this.requiresMongoAuthority();
    const redis = new Redis(this.redisUrl, { lazyConnect: true, enableOfflineQueue: !mongoAuthority });
    this.redis = redis;
    redis.on('ready', () => {
      this.ready = true;
      this.logger.log('Watchlist Redis connected.');
    });
    redis.on('close', () => {
      if (this.ready) this.logger.warn('Watchlist Redis projection unavailable.');
      this.ready = false;
    });
    // Connection status is reported by ready and close without logging connection details.
    redis.on('error', () => {});
    const connection = redis.connect().catch(() => {
      if (!mongoAuthority) throw new Error('CRITICAL FATAL: WATCHLIST_REDIS_URL connection failed.');
      this.logger.warn('Watchlist Redis projection unavailable at startup.');
    });
    if (!mongoAuthority) await connection;
    if (this.aiDeploymentMode === 'on_premise' || this.directAiMqttEnabled) {
      this.syncNoticePoller = startAdaptivePoller(
        { activeIntervalMs: 1_000, maxIdleIntervalMs: 5_000 },
        () => this.drainSyncNotices(),
      );
    }
    if (this.personModel) {
      this.withdrawalPoller = startAdaptivePoller(
        { activeIntervalMs: 1_000, maxIdleIntervalMs: 5_000 },
        () => this.projectPendingWithdrawals(),
      );
    }
  }

  async onModuleDestroy() {
    this.syncNoticePoller?.stop();
    await this.syncNoticeClient?.close();
    this.withdrawalPoller?.stop();
    this.withdrawalPoller = undefined;
    const wasReady = this.ready;
    this.ready = false;
    if (wasReady) await this.redis?.quit();
    else this.redis?.disconnect();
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
        .find({ tenantId, withdrawal: { $exists: false } })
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

  async listMatches(tenantId: string, limit = 100, cameraKeys?: string[], personId?: string): Promise<WatchlistMatch[]> {
    if (Array.isArray(cameraKeys) && cameraKeys.length === 0) return [];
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
          ...(personId ? { personId } : {}),
          $and: [
            { $or: [
              { directRecognition: { $exists: true } },
              { matchId: { $not: new RegExp('^' + WATCHLIST_RECOGNITION_ALERT_PREFIX + '[0-9a-f]{64}$') },
                $or: [{ 'match.decision': 'matched' }, { 'match.decision': { $exists: false } }] },
            ] },
            ...(Array.isArray(cameraKeys) ? [{ $or: [
              { 'match.cameraResourceId': { $in: cameraKeys } },
              { $and: [{ $or: [{ 'match.cameraResourceId': { $exists: false } }, { 'match.cameraResourceId': null }, { 'match.cameraResourceId': '' }] },
                { 'match.cameraId': { $in: cameraKeys } }] },
            ] }] : []),
          ],
        })
        .sort({ occurredAt: -1, createdAt: -1 })
        .limit(safeLimit)
        .lean()
        .exec();
      return rows
        .map((row) => {
          const match = this.safeObject<WatchlistMatch>(row.match);
          if (!match || !row.directRecognition) return match;
          const threshold = row.directRecognition.input?.thresholdUsed;
          const recorded = typeof threshold === 'number' && Number.isFinite(threshold) && threshold >= 0 && threshold <= 1;
          return { ...match, thresholdApplied: recorded ? threshold : null,
            thresholdSource: recorded ? 'vendor' as const : 'unknown' as const };
        })
        .filter((match): match is WatchlistMatch => Boolean(match));
    }

    const redis = this.requireRedis('listMatches');
    const entries = await redis.lrange(this.matchListKey(tenantId), 0, (personId || Array.isArray(cameraKeys)) ? -1 : limit - 1);
    return entries
      .map((entry) => this.safeParse<WatchlistMatch>(entry))
      .filter((item): item is WatchlistMatch => Boolean(item))
      .filter(item => !personId || item.personId === personId)
      .filter((item) => !Array.isArray(cameraKeys) || cameraKeys.includes(item.cameraResourceId || item.cameraId || ''))
      .slice(0, limit);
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
        .find({ tenantId, directRecognition: { $exists: false } })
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
    scope: { siteId: string; cameraIds: string[]; from: number; to: number; cameraKeys?: string[] },
  ) {
    const cameraIds = [...new Set(scope.cameraIds)].sort();
    const counts = { matched: 0, belowThreshold: 0, indeterminate: 0, unknownDecision: 0 };
    const reportScope = { tenantId, siteId: scope.siteId, from: scope.from, to: scope.to, cameraIds };
    const capturedAt = new Date().toISOString();
    const profiles = { capturedAt, dataThrough: null, completeness: 'unavailable' as 'complete' | 'unavailable',
      basis: 'current_tenant_profile_inventory', reason: 'Profile inventory authority unavailable.' as string | null,
      attribution: 'tenant_wide' as const, total: 0 };
    if (this.personModel) {
      profiles.total = await this.personModel.countDocuments({ tenantId, withdrawal: { $exists: false } }).maxTimeMS(2_000).exec();
      profiles.completeness = 'complete'; profiles.reason = null;
    }
    const profileChanges = await this.summarizeProfileChanges(tenantId, scope.from, scope.to, capturedAt);
    const result = () => ({ scope: reportScope, coverage: 'retained_owner_records' as const, counts, profiles, profileChanges,
      matches: { capturedAt, dataThrough: null, completeness: cameraIds.length ? 'partial' as const : 'complete' as const,
        basis: 'retained_owner_records', reason: cameraIds.length ? 'Retained matches lack a completeness watermark; profile deletion and retention may remove history.' : null, counts } });
    if (cameraIds.length === 0) {
      return result();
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
            directRecognition: { $exists: false },
            occurredAt: { $gte: new Date(scope.from), $lt: new Date(scope.to) },
            $or: [
              { 'match.cameraResourceId': { $in: scope.cameraKeys ?? cameraIds } },
              { 'match.cameraId': { $in: scope.cameraKeys ?? cameraIds } },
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
      .option({ maxTimeMS: 2_000 })
      .exec();
    for (const row of rows) {
      if (row._id in counts) counts[row._id as keyof typeof counts] = row.count;
    }
    return result();
  }

  private async summarizeProfileChanges(tenantId: string, from: number, to: number, capturedAt: string) {
    const evidence = { capturedAt, dataThrough: null, attribution: 'tenant_wide' as const,
      basis: 'retained_profile_sync_events' };
    let reason = 'Retained profile synchronization stream unavailable.';
    const fail = (message: string): never => { reason = message; throw new Error(message); };
    const deadline = Date.now() + 1_000;
    const read = async <T>(operation: () => Promise<T>): Promise<T> => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) fail('Retained profile synchronization read budget exceeded.');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { return await Promise.race([operation(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => { reason = 'Retained profile synchronization read budget exceeded.'; reject(new Error(reason)); }, remaining);
      })]); } finally { if (timer) clearTimeout(timer); }
    };
    const validCursor = (value: unknown): value is string => typeof value === 'string' && /^\d+-\d+$/.test(value) &&
      value.split('-').every(part => Number.isSafeInteger(Number(part)) && Number(part) >= 0);
    try {
      const redis = this.requireRedis('summarizeProfileChanges'), key = this.changeStreamKeyFor(tenantId);
      const first = (await read(() => redis.xrange(key, '-', '+', 'COUNT', 1)))[0]?.[0];
      const upper = await read(() => this.getLatestChangeCursor(tenantId));
      if ((first && !validCursor(first)) || (upper && !validCursor(upper)) || Boolean(first) !== Boolean(upper))
        fail('Retained profile synchronization bounds invalid or changed.');
      const seen = new Map<string, string>(), counts = { upserted: 0, deleted: 0 };
      let after: string | undefined;
      // ponytail: cap retained scans at50,000 rows/1second; complete mutation history needs an authoritative journal.
      for (let page = 0; upper && after !== upper; page++) {
        if (page >= 100) fail('Retained profile synchronization scan budget exceeded.');
        const rows = await read(() => redis.xrange(key, after ? '(' + after : '-', upper, 'COUNT', 500));
        if (!rows.length || rows.length > 500) fail('Retained profile synchronization history changed during read.');
        for (const [cursor, fields] of rows) {
          if (!validCursor(cursor) || (after && this.compareStreamIds(cursor, after) <= 0) || this.compareStreamIds(cursor, upper) > 0)
            fail('Retained profile synchronization cursor invalid.');
          if (fields.length % 2 !== 0) fail('Retained profile synchronization event invalid.');
          const entry: Record<string, string> = Object.create(null);
          for (let i = 0; i < fields.length; i += 2) {
            if (Object.prototype.hasOwnProperty.call(entry, fields[i])) fail('Retained profile synchronization event fields conflict.');
            entry[fields[i]] = fields[i + 1];
          }
          if (entry.schemaVersion !== '1' || !entry.eventId?.trim() ||
              !z.string().datetime({ offset: true }).safeParse(entry.occurredAt).success ||
              (entry.tenantId !== undefined && entry.tenantId !== tenantId))
            fail('Retained profile synchronization event identity, tenant or time invalid.');
          const occurredAt = Date.parse(entry.occurredAt);
          if (!Number.isFinite(occurredAt)) fail('Retained profile synchronization event time invalid.');
          if (entry.type === 'watchlist.policy.upsert') {
            const policy = this.safeParse<WatchlistAlertPolicy>(entry.policy);
            if (!policy || typeof policy !== 'object' || Array.isArray(policy)) fail('Retained synchronization policy event invalid.');
          } else if (entry.type === 'watchlist.person.upsert' || entry.type === 'watchlist.person.delete') {
            const entity = this.safeParse<{ id?: string; personId?: string }>(entry.type === 'watchlist.person.upsert' ? entry.person : entry.tombstone);
            const entityId = entry.personId;
            if (!entityId?.trim() || (entry.type === 'watchlist.person.upsert' ? entity?.id : entity?.personId) !== entityId)
              fail('Retained profile synchronization entity invalid.');
          } else fail('Unknown retained synchronization event type.');
          const identity = createHash('sha256').update(JSON.stringify(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
          const prior = seen.get(entry.eventId);
          if (prior !== undefined && prior !== identity) fail('Retained profile synchronization event identity conflicts.');
          if (prior === undefined && occurredAt >= from && occurredAt < to) {
            if (entry.type === 'watchlist.person.upsert') counts.upserted++;
            else if (entry.type === 'watchlist.person.delete') counts.deleted++;
          }
          seen.set(entry.eventId, identity);
          after = cursor;
        }
      }
      const retainedFirst = (await read(() => redis.xrange(key, '-', '+', 'COUNT', 1)))[0]?.[0];
      if (retainedFirst !== first) fail('Retained profile synchronization retention changed during read.');
      return { ...evidence, ...counts, total: counts.upserted + counts.deleted, completeness: 'partial' as const,
        reason: 'Retained tenant-wide synchronization events only; stream trimming and projection gaps prevent complete profile mutation history. Upserts combine creates and updates.' };
    } catch {
      return { ...evidence, completeness: 'unavailable' as const, reason };
    }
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

    await this.persistPersonAuthority(tenantId, person, faces, true);
    await this.persistCreateSubscribers(tenantId, input.subscribers);

    const cursor = await this.projectPerson(tenantId, person, faces, streamEntry.fields);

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

    const previousUpdate = Date.parse(existing.updatedAt ?? '');
    const now = Date.now();
    const nowIso = new Date(Number.isFinite(previousUpdate) ? Math.max(now, previousUpdate + 1) : now).toISOString();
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

    if (!(await this.persistPersonAuthority(tenantId, person, faces, false, existing))) return null;
    const cursor = await this.projectPerson(tenantId, person, faces, streamEntry.fields);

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
      const row = await personModel.findOne({ tenantId, personId: id, withdrawal: { $exists: false } }).lean().exec();
      return this.personFromAuthority(row);
    }

    const redis = this.requireRedis('getPerson');
    const raw = await redis.get(this.personKey(tenantId, id));
    return this.parsePerson(raw, id);
  }

  async deletePerson(tenantId: string, id: string): Promise<WatchlistSyncChange | null> {
    if (this.personModel || this.requiresMongoAuthority()) {
      const withdrawal = await this.deletePersonAuthority(tenantId, id);
      if (!withdrawal) return null;
      const cursor = await this.projectWithdrawal(tenantId, withdrawal);
      return { cursor, eventId: withdrawal.eventId, type: 'watchlist.person.delete', personId: id,
        occurredAt: withdrawal.occurredAt, tombstone: { personId: id } };
    }
    const existing = await this.getPerson(tenantId, id);
    if (!existing) {
      return null;
    }

    const streamEntry = this.createChangeStreamFields({
      type: 'watchlist.person.delete',
      personId: id,
      tombstone: { personId: id },
    });

    const cursor = await this.projectWithdrawal(tenantId, { personId: id, eventId: streamEntry.eventId,
      occurredAt: streamEntry.occurredAt, status: 'pending', attemptCount: 0, nextAttemptAt: new Date() });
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
    const inserted=await this.persistMatchAuthority(tenantId, match);
    const retained=await this.findMatchByAlertId(tenantId,match.alertId??match.id);
    const original=(retained&&typeof retained==='object'&&'match' in retained?retained.match:retained) as WatchlistMatch|undefined;
    if(this.matchModel&&!original)throw new ConflictException('watchlist_match_authority_missing');
    await this.projectRetainedMatch(tenantId,original??match);
    return inserted;
  }

  private async projectRetainedMatch(tenantId:string,match:WatchlistMatch){
    const redis=this.requireRedis('projectRetainedMatch'),id=match.alertId??match.id;
    const {__watchlistProjectionVersion:ignoredVersion,__watchlistProjectionHash:ignoredHash,...original}=match as WatchlistMatch&{__watchlistProjectionVersion?:unknown;__watchlistProjectionHash?:unknown};
    void ignoredVersion;void ignoredHash;const payload=JSON.stringify(original);
    const hash=createHash('sha256').update(payload).digest('hex');
    const marker=JSON.stringify({...original,__watchlistProjectionVersion:1,__watchlistProjectionHash:hash});
    const projected=await redis.eval(PROJECT_MATCH_LUA,3,this.matchListKey(tenantId),this.matchProjectionIdsKey(tenantId),this.matchDecisionKey(tenantId,id),id,payload,hash,marker);
    if(projected!==0&&projected!==1)throw new Error('watchlist_projection_ack_invalid');
    await this.updateLastSeen(tenantId,match.personId,match.ts);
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
      if (match.recognitionId && match.alertState !== 'created') return false;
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
      if (authoritative) assertMatchReplay(authoritative, params);
      return 'projection_in_progress';
    }
    try {
      const person = await this.getPerson(tenantId, params.watchlistPersonId);
      if (!person || person.id !== params.watchlistPersonId) {
        await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
        return 'target_unavailable';
      }
      const existing = await this.findMatchByAlertId(tenantId, params.alertId);
      if (existing) {
        assertMatchReplay(existing, params);
        if(params.decision==='matched'){
          const retained=('match' in existing?existing.match:existing) as WatchlistMatch;
          await this.projectRetainedMatch(tenantId,retained);
        }
        await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
        return params.decision === 'matched' ? 'already_projected' : params.decision;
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
      const inserted = await this.recordMatch(tenantId, match);
      await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
      return inserted ? 'projected' : 'already_projected';
    } catch (error) {
      await this.releaseMatchProjectionClaim(tenantId, params.alertId, projectionClaimToken);
      throw error;
    }
  }

  private async recordDecision(tenantId: string, match: WatchlistMatch) {
    if (!await this.persistMatchAuthority(tenantId, match)) return;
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
    const found = entries.find((entry) => this.safeParse<WatchlistMatch>(entry)?.id === alertId);
    return found ? this.safeParse<WatchlistMatch>(found) : null;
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
    await this.restoreWithdrawalFences(tenantId);
    const nextCursor = await this.getLatestChangeCursor(tenantId);
    const policy = await this.getPolicy(tenantId);
    return {
      people: (await this.listPeople(tenantId)).map((person) => this.redactPersonForSync(person)),
      policy: policy ? this.redactPolicyForSync(policy) : undefined,
      nextCursor,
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
    const execResult = await redis.multi().eval(UPSERT_POLICY_LUA, 3,
      this.policyKey(tenantId), this.changeStreamKeyFor(tenantId), SYNC_NOTICE_PENDING_KEY,
      JSON.stringify(safePolicy), String(this.changeStreamMaxLen), tenantId, ...streamEntry.fields).exec();
    const cursor = this.requireProjectionCursor(this.checkedProjectionResult(execResult));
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
    await this.restoreWithdrawalFences(tenantId);
    const redis = this.requireRedis('listChanges');
    const normalizedAfter = after?.trim();
    if (normalizedAfter) {
      const latest = await this.getLatestChangeCursor(tenantId);
      if (normalizedAfter !== '0-0' && (!latest || this.compareStreamIds(normalizedAfter, latest) > 0)) {
        throw new GoneException('watchlist change cursor is unavailable or ahead of stream; recover with snapshot');
      }
      const earliestEntries = (await redis.xrange(
        this.changeStreamKeyFor(tenantId),
        '-',
        '+',
        'COUNT',
        1,
      )) as Array<[string, string[]]>;
      const earliestCursor = earliestEntries[0]?.[0];
      if (normalizedAfter !== '0-0' && earliestCursor && this.compareStreamIds(normalizedAfter, earliestCursor) < 0) {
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
    const candidate = Date.parse(tsIso);
    if (!Number.isFinite(candidate)) throw new ConflictException('watchlist_match_time_unavailable');
    let desired = tsIso;
    if (this.personModel || this.requiresMongoAuthority()) {
      const model = this.requireMongoModel(this.personModel, 'updateLastSeen', WatchlistPersonEntity.name);
      let settled = false;
      for (let attempt = 0; attempt < 8; attempt++) {
        const row = await model.findOne({ tenantId, personId, withdrawal: { $exists: false } }).lean().exec();
        if (!row?.person) return;
        const previous = row.person.lastSeenAt;
        if (previous !== undefined && previous !== null) {
          if (typeof previous !== 'string' || !Number.isFinite(Date.parse(previous))) throw new Error('watchlist_last_seen_invalid');
          if (Date.parse(previous) >= candidate) { desired = previous; settled = true; break; }
        }
        const changed = await model.updateOne({ tenantId, personId, withdrawal: { $exists: false },
          'person.lastSeenAt': previous === undefined ? { $exists: false } : previous },
          { $set: { 'person.lastSeenAt': tsIso, 'person.updatedAt': new Date().toISOString() } }).exec();
        if (changed.matchedCount === 1) { settled = true; break; }
      }
      if (!settled) throw new Error('watchlist_last_seen_retry');
    }
    await this.restorePersonWithdrawalFence(tenantId, personId);
    const redis = this.requireRedis('updateLastSeen'), key = this.personKey(tenantId, personId);
    for (let attempt = 0; attempt < 8; attempt++) {
      const raw = await redis.get(key);
      if (!raw) return;
      const person = this.safeParse<WatchlistPerson>(raw);
      if (!person) throw new Error('watchlist_last_seen_invalid');
      if (person.lastSeenAt != null) {
        const previous = Date.parse(person.lastSeenAt);
        if (!Number.isFinite(previous)) throw new Error('watchlist_last_seen_invalid');
        if (previous >= Date.parse(desired)) return;
      }
      const result = await redis.eval(LAST_SEEN_LUA, 2, this.withdrawalFenceKey(tenantId, personId), key, raw, desired);
      if (result === 0 || result === 1) return;
      if (result !== -1) throw new Error('watchlist_last_seen_ack_invalid');
    }
    throw new Error('watchlist_last_seen_retry');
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

  private withdrawalFenceKey(tenantId: string, id: string) {
    return this.tenantKey(tenantId, `watchlist:person:${id}:withdrawn`);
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
    row?: { personId?: string; person?: unknown; withdrawal?: unknown } | null,
  ): WatchlistPerson | null {
    if (row?.withdrawal) return null;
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
    create = false,
    existing?: WatchlistPerson,
  ) {
    if (!this.personModel && !this.requiresMongoAuthority()) {
      return true;
    }
    const personModel = this.requireMongoModel(
      this.personModel,
      'persistPersonAuthority',
      WatchlistPersonEntity.name,
    );
    // Keep the original disable boundary through later profile edits. For a legacy
    // disabled row, retain the cutoff used before its first edit on this version.
    const disableCutoff = existing?.enabled === false ? existing.updatedAt : person.updatedAt;
    const disabledAt = Date.parse(disableCutoff ?? '');
    const activePerson = { tenantId, personId: person.id, withdrawal: { $exists: false } };
    try {
      const result = await personModel
      .updateOne(
          {
            ...activePerson,
            ...(existing && {
              'person.enabled': existing.enabled === false ? false : { $ne: false },
              $or: [
                { 'person.updatedAt': existing.updatedAt ?? null },
                ...(existing.updatedAt === existing.createdAt
                  ? [{ 'person.updatedAt': null, 'person.createdAt': existing.createdAt }]
                  : []),
              ],
            }),
          },
        {
          $set: {
            tenantId,
            personId: person.id,
            person,
            faces,
          },
            ...(person.enabled !== false
              ? { $unset: { recognitionDisabledAt: '' } }
              : Number.isFinite(disabledAt) ? { $min: { recognitionDisabledAt: new Date(disabledAt) } } : {}),
        },
        { upsert: create },
      )
      .exec();
      if (existing && result.matchedCount === 0 && await personModel.exists(activePerson)) {
        throw new ConflictException('Watchlist person changed during update');
      }
      return create || result.matchedCount > 0;
    } catch (error) {
      if (create && (error as { code?: number }).code === 11000) {
        throw new ConflictException('Watchlist person identity is withdrawn; enroll with a new person id');
      }
      throw error;
    }
  }

  private async deletePersonAuthority(tenantId: string, personId: string) {
    const model = this.requireMongoModel(this.personModel, 'deletePersonAuthority', WatchlistPersonEntity.name);
    const withdrawal: WatchlistWithdrawal = { personId, eventId: randomUUID(), occurredAt: new Date().toISOString(),
      status: 'pending', attemptCount: 0, nextAttemptAt: new Date() };
    const changed = await model.findOneAndUpdate(
      { tenantId, personId, withdrawal: { $exists: false } },
      { $set: { withdrawal }, $unset: { person: '', faces: '', recognitionDisabledAt: '' } }, { new: true },
    ).lean().exec();
    const row = changed ?? await model.findOne({ tenantId, personId }).lean().exec();
    return row?.withdrawal ?? null;
  }

  private projectionKeys(tenantId: string, personId: string) {
    return [this.withdrawalFenceKey(tenantId, personId), this.personKey(tenantId, personId),
      this.facesKey(tenantId, personId), this.personsIndexKey(tenantId), this.changeStreamKeyFor(tenantId), SYNC_NOTICE_PENDING_KEY];
  }

  private checkedProjectionResult(result: Array<[Error | null, unknown]> | null) {
    if (!result?.length) throw new Error('Watchlist Redis projection acknowledgement missing');
    for (const [error] of result) if (error) throw error;
    return result[result.length - 1][1];
  }

  private async projectPerson(tenantId: string, person: WatchlistPerson, faces: StoredFace[], fields: string[]) {
    await this.restorePersonWithdrawalFence(tenantId, person.id);
    const redis = this.requireRedis('projectPerson');
    const result = await redis.multi().eval(UPSERT_PERSON_LUA, 6, ...this.projectionKeys(tenantId, person.id),
      JSON.stringify(person), JSON.stringify(faces.map(face => JSON.stringify(face))), String(Date.now()),
      person.id, String(this.changeStreamMaxLen), ...fields, tenantId).exec();
    return this.requireProjectionCursor(this.checkedProjectionResult(result));
  }

  private requireProjectionCursor(value: unknown) {
    if (typeof value !== 'string' || !/^\d+-\d+$/.test(value)) throw new Error('Watchlist Redis projection cursor invalid');
    return value;
  }

  private async projectWithdrawal(tenantId: string, withdrawal: WatchlistWithdrawal, claimed = false) {
    const filter = { tenantId, personId: withdrawal.personId, 'withdrawal.eventId': withdrawal.eventId,
      ...(claimed ? { 'withdrawal.status': 'projecting', 'withdrawal.attemptCount': withdrawal.attemptCount,
        'withdrawal.leaseUntil': withdrawal.leaseUntil } : {}) };
    try {
      const fields = ['eventId', withdrawal.eventId, 'schemaVersion', '1', 'type', 'watchlist.person.delete',
        'occurredAt', withdrawal.occurredAt, 'name', '', 'photos', '0', 'personId', withdrawal.personId,
        'tombstone', JSON.stringify({ personId: withdrawal.personId })];
      const redis = this.requireRedis('projectWithdrawal');
      const result = await redis.multi().eval(WITHDRAW_PERSON_LUA, 6, ...this.projectionKeys(tenantId, withdrawal.personId),
        withdrawal.eventId, withdrawal.personId, String(this.changeStreamMaxLen), ...fields, tenantId).exec();
      const cursor = this.requireProjectionCursor(this.checkedProjectionResult(result));
      await this.pruneRedisMatches(tenantId, withdrawal.personId);
      if (withdrawal.status !== 'projected' || withdrawal.cursor !== cursor) {
        await this.personModel?.updateOne(filter, { $set: { 'withdrawal.status': 'projected', 'withdrawal.cursor': cursor },
          $unset: { 'withdrawal.leaseUntil': '' } }).exec();
      }
      return cursor;
    } catch (error) {
      await this.personModel?.updateOne({ ...filter, ...(!claimed ? { 'withdrawal.status': { $nin: ['projecting', 'projected'] } } : {}) },
        { $set: { 'withdrawal.status': 'pending', 'withdrawal.nextAttemptAt': new Date(Date.now() + 5_000) },
          $unset: { 'withdrawal.leaseUntil': '' } }).exec();
      throw error;
    }
  }

  private async restorePersonWithdrawalFence(tenantId: string, personId: string) {
    if (!this.personModel) return;
    const row = await this.personModel.findOne({ tenantId, personId, withdrawal: { $exists: true } }).lean().exec();
    if (row?.withdrawal) await this.projectWithdrawal(tenantId, row.withdrawal);
  }

  private async restoreWithdrawalFences(tenantId: string) {
    if (!this.personModel) return;
    let after: unknown;
    const deadline = Date.now() + 5_000;
    do {
      if (Date.now() > deadline) throw new Error('Watchlist withdrawal recovery is incomplete; retry sync');
      const rows = await this.personModel.find({ tenantId, withdrawal: { $exists: true },
        ...(after ? { _id: { $gt: after } } : {}) }).sort({ _id: 1 }).limit(200).maxTimeMS(2_000).lean().exec();
      for (const row of rows) if (row.withdrawal) await this.projectWithdrawal(tenantId, row.withdrawal);
      if (rows.length < 200) return;
      after = rows[rows.length - 1]._id;
    } while (true);
  }

  async projectPendingWithdrawals() {
    if (!this.personModel || this.projectingWithdrawals || !this.ready) return false;
    this.projectingWithdrawals = true;
    let worked = false;
    try {
      for (let i = 0; i < 20; i++) {
        const now = new Date();
        const row = await this.personModel.findOneAndUpdate({ 'withdrawal.status': { $in: ['pending', 'projecting'] },
          'withdrawal.nextAttemptAt': { $lte: now }, $or: [{ 'withdrawal.leaseUntil': { $exists: false } },
            { 'withdrawal.leaseUntil': { $lte: now } }] },
          { $set: { 'withdrawal.status': 'projecting', 'withdrawal.leaseUntil': new Date(now.getTime() + 30_000) },
            $inc: { 'withdrawal.attemptCount': 1 } }, { new: true, sort: { 'withdrawal.nextAttemptAt': 1 } }).lean().exec();
        if (!row?.withdrawal) break;
        worked = true;
        try { await this.projectWithdrawal(row.tenantId, row.withdrawal, true); }
        catch { /* Durable nextAttemptAt backs off failed rows without blocking other claims. */ }
      }
      return worked;
    } finally { this.projectingWithdrawals = false; }
  }

  async drainSyncNotices() {
    const legacyMqttEnabled = this.aiDeploymentMode === 'on_premise';
    if ((!legacyMqttEnabled && !this.directAiMqttEnabled) || this.drainingSyncNotices || !this.ready) return false;
    this.drainingSyncNotices = true;
    try {
      const redis = this.requireRedis('drainSyncNotices');
      if (!this.syncNoticeScanRows.length) {
        const [cursor, rows] = await redis.hscan(SYNC_NOTICE_PENDING_KEY, this.syncNoticeScanCursor, 'COUNT', 20);
        this.syncNoticeScanCursor = cursor;
        this.syncNoticeScanRows = rows;
      }
      // Redis can return more than COUNT. Finish each page so retained markers cannot starve later tenants.
      const rows = this.syncNoticeScanRows.splice(0, 40);
      for (let i = 0; i < rows.length; i += 2) {
        const tenantId = rows[i], committedCursor = rows[i + 1];
        try {
          this.syncNoticeClient ??= createInternalTcpClient({
            hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'], portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'],
            defaultHost: 'device-identity-service', defaultPort: 7012,
            tlsEnabledEnvKeys: ['DEVICE_IDENTITY_SERVICE_TLS_ENABLED'],
          });
          const deliveries: Promise<number>[] = [];
          if (legacyMqttEnabled) {
            deliveries.push(loadWatchlistSyncAssociations(tenantId, this.syncNoticeClient).then(async (associations) => {
              for (const association of associations) await publishWatchlistSyncNotice(tenantId, association);
              return associations.length;
            }));
          }
          if (this.directAiMqttEnabled) {
            deliveries.push(loadDirectAiWatchlistTargets(tenantId, this.syncNoticeClient).then(async (routes) => {
              for (const route of routes) await publishDirectAiWatchlistNotice(tenantId, route);
              return routes.length;
            }));
          }
          const outcomes = await Promise.allSettled(deliveries);
          if (outcomes.some((outcome) => outcome.status === 'rejected')) throw new Error('Watchlist MQTT delivery failed');
          if (!outcomes.some((outcome) => outcome.status === 'fulfilled' && outcome.value > 0)) continue;
          // A later journal commit must survive an acknowledgement of this earlier wake.
          await redis.eval(ACK_SYNC_NOTICE_LUA, 1, SYNC_NOTICE_PENDING_KEY, tenantId, committedCursor);
        } catch {
          this.logger.warn('Watchlist AI wake remains pending for retry.');
        }
      }
      return rows.length > 0 || this.syncNoticeScanCursor !== '0';
    } finally { this.drainingSyncNotices = false; }
  }

  /** Local owner read only; legacy rows and Redis-only projections cannot issue this receipt. */
  async readMatchReceipt(tenantId:string,request:WatchlistMatchReceiptRequest){
    const model=this.requireMongoModel(this.matchModel,'readMatchReceipt',WatchlistMatchEntity.name);
    const row=await model.findOne({tenantId,matchId:request.alertId,classificationVersion:'watchlist.classification.v1'}).readConcern('majority').lean().exec();
    if(!row||!row.match||typeof row.match!=='object')return null;
    const m=row.match as Record<string,unknown>;
    const parsed=WatchlistAlertMatchProjectionSchema.safeParse({alertId:m.alertId,watchlistPersonId:m.personId,cameraResourceId:m.cameraResourceId,
      occurredAt:m.ts,matchScore:m.matchScore,thresholdApplied:m.thresholdApplied,thresholdSource:m.thresholdSource,decision:m.decision,
      ...(m.profileRevision===undefined?{}:{profileRevision:m.profileRevision}),...(m.matcherVersion===undefined?{}:{matcherVersion:m.matcherVersion}),evidenceState:m.evidenceState});
    if(!parsed.success||parsed.data.decision!=='matched'||parsed.data.alertId!==request.alertId||parsed.data.cameraResourceId!==request.cameraResourceId||
      row.personId!==parsed.data.watchlistPersonId||!(row.occurredAt instanceof Date)||row.occurredAt.getTime()!==Date.parse(parsed.data.occurredAt)||
      !sameMatchIdentity(m,expectedMatchIdentity(parsed.data)))return null;
    const bodyHash=watchlistClassificationHash(tenantId,parsed.data);if(bodyHash!==row.classificationHash||bodyHash!==request.expectedHash)return null;
    const base={version:1 as const,kind:'watchlist.classification.receipt.v1' as const,tenantId,classification:parsed.data,bodyHash};
    const occurrenceId=row.classificationOccurrenceId,recordedAt=row.classificationRecordedAt;
    if(occurrenceId===undefined&&recordedAt===undefined)return base;
    if(typeof occurrenceId!=='string'||occurrenceId!==watchlistClassificationOccurrenceId(tenantId,request.alertId,bodyHash)||!(recordedAt instanceof Date)||!Number.isFinite(recordedAt.getTime()))return null;
    return {...base,classificationOccurrenceId:occurrenceId,classificationRecordedAt:recordedAt.toISOString(),timeAuthority:'watchlist_server_wall_unverified' as const};
  }

  private async persistMatchAuthority(tenantId: string, match: WatchlistMatch): Promise<boolean> {
    const occurredAt = new Date(match.ts);
    if (Number.isNaN(occurredAt.getTime())) throw new ConflictException('watchlist_match_time_unavailable');
    if (!this.matchModel && !this.requiresMongoAuthority()) return true;
    const matchModel = this.requireMongoModel(this.matchModel, 'persistMatchAuthority', WatchlistMatchEntity.name);
    const m=match as unknown as Record<string,unknown>;
    const classification=WatchlistAlertMatchProjectionSchema.safeParse({alertId:m.alertId,watchlistPersonId:m.personId,cameraResourceId:m.cameraResourceId,
      occurredAt:m.ts,matchScore:m.matchScore,thresholdApplied:m.thresholdApplied,thresholdSource:m.thresholdSource,decision:m.decision,
      ...(m.profileRevision===undefined?{}:{profileRevision:m.profileRevision}),...(m.matcherVersion===undefined?{}:{matcherVersion:m.matcherVersion}),evidenceState:m.evidenceState});
    const receiptMarker=classification.success&&sameMatchIdentity(m,expectedMatchIdentity(classification.data))?(()=>{
      const classificationHash=watchlistClassificationHash(tenantId,classification.data);
      return {classificationVersion:'watchlist.classification.v1',classificationHash,...(classification.data.decision==='matched'?{
        classificationOccurrenceId:watchlistClassificationOccurrenceId(tenantId,classification.data.alertId,classificationHash),classificationRecordedAt:new Date()}: {})};
    })():{};
    const persistedMatch = { ...match };
    if (persistedMatch.profileRevision === undefined) delete persistedMatch.profileRevision;
    if (persistedMatch.matcherVersion === undefined) delete persistedMatch.matcherVersion;
    let inserted = false;
    try {
      const result = await matchModel.updateOne({ tenantId, matchId: match.id },
        { $setOnInsert: { tenantId, matchId: match.id, personId: match.personId, match: persistedMatch, occurredAt, ...receiptMarker } },
        { upsert: true }).exec();
      inserted = result.upsertedCount === 1;
    } catch (error) {
      if (!error || typeof error !== 'object' || Reflect.get(error, 'code') !== 11000) throw error;
    }
    const retained = await matchModel.findOne({ tenantId, matchId: match.id }).lean().exec();
    if (!retained || !sameMatchIdentity(retained.match, match)) throw new ConflictException('watchlist_match_replay_conflict');
    return inserted;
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
