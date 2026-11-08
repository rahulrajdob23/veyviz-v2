import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import Redis from 'ioredis';
import { mongo, type Connection } from 'mongoose';
import { CanonicalCameraMeasurementFrameV2Schema, MeasurementObservationV2Schema, type MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import {measurementPayloadHash} from '../services/measurement-v2-episode';

export const DASHBOARD_ANALYTICS_STREAM = 'dashboard:analytics:changes:v1';
export const DASHBOARD_ANALYTICS_EPOCH = 'dashboard:analytics:epoch:v1';
export const DASHBOARD_ANALYTICS_READY = 'dashboard:analytics:relay-ready:v1';
const TOKEN = 'dashboard:analytics:resume-token:v1';
const LEASE = 'dashboard:analytics:relay-lease:v1';

export const CHECKPOINT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('XADD', KEYS[2], 'MAXLEN', '~', 100000, '*',
  'epoch', ARGV[2], 'changeId', ARGV[3], 'tenantId', ARGV[4],
  'siteId', ARGV[5], 'cameraId', ARGV[6], 'perimeterId', ARGV[7],
  'sourceEventId', ARGV[8], 'observedAt', ARGV[9], 'section', ARGV[11])
redis.call('SET', KEYS[3], ARGV[10])
return 1`;
export const CHECKPOINT_BINDINGS = `
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
local st=redis.call('TYPE',KEYS[2]); local tt=redis.call('TYPE',KEYS[3])
if (st.ok~='none' and st.ok~='stream') or (tt.ok~='none' and tt.ok~='string') then return redis.error_reply('dashboard checkpoint key type unavailable') end
local rows=cjson.decode(ARGV[4])
if #rows>128 then return redis.error_reply('dashboard applied binding bound exceeded') end
for _,row in ipairs(rows) do
  for _,field in ipairs({'changeId','tenantId','siteId','cameraId','perimeterId','sourceEventId','observedAt'}) do
    if type(row[field])~='string' or #row[field]==0 or #row[field]>2048 then return redis.error_reply('dashboard applied binding identity unavailable') end
  end
end
for _,row in ipairs(rows) do
  redis.call('XADD',KEYS[2],'MAXLEN','~',100000,'*','epoch',ARGV[2],
    'changeId',row.changeId,'tenantId',row.tenantId,'siteId',row.siteId,'cameraId',row.cameraId,
    'perimeterId',row.perimeterId,'sourceEventId',row.sourceEventId,'observedAt',row.observedAt,'section','areas')
end
redis.call('SET',KEYS[3],ARGV[3])
return 1`;
const SKIP_UNSCOPED = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2])
return 1`;
const RENEW = `if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], 10000)
end return 0`;
const MARK_READY = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2], 'PX', 10000)
return 1`;
const RESET = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[2], KEYS[3])
redis.call('SET', KEYS[4], ARGV[2])
redis.call('XADD', KEYS[2], '*', 'epoch', ARGV[2], 'section', 'reset')
return 1`;

type CountHistoryRow = {
  _id: mongo.ObjectId;
  tenantId?: string;
  siteId?: string;
  cameraId?: string;
  perimeterId?: string;
  sourceEventId?: string;
  ts?: number;
  aiRuleIntent?: string;
  boundaryId?: string;
  observedAt?: string;
  format?: string;
  boundarySetId?: string;
  recordedAt?: string;
  registryId?: string;
  geometryId?: string;
  measurementBindingId?: string;
  bindingRevisionId?: string;
  bindingHash?: string;
  measurementKind?: string;
  occurredAt?: number;
  eventId?: string;
  observation?: Record<string, unknown>;
  frame?: unknown;
  outcome?: {result?:string;reason?:string};
  publisherId?: string;
  payloadHash?: string;
  appliedBindingChanges?: Record<string,unknown>[];
};

/** Owner-committed binding facts, not whole-frame acceptance, determine current invalidations. */
export function committedAppliedAreas(row:CountHistoryRow|undefined):Record<string,string>[] {
  if(!row?.tenantId||row.outcome?.result!=='accepted'||!Array.isArray(row.appliedBindingChanges)||row.appliedBindingChanges.length>128||!row.publisherId)return [];
  const parsed=CanonicalCameraMeasurementFrameV2Schema.safeParse(row.frame);
  if(!parsed.success||(parsed.data.tenantId!==undefined&&parsed.data.tenantId!==row.tenantId)||
    measurementPayloadHash({tenantId:row.tenantId,publisherId:row.publisherId,body:parsed.data})!==row.payloadHash)return [];
  const frame=parsed.data,result:Record<string,string>[]=[],seen=new Set<string>();
  for(const applied of row.appliedBindingChanges){
    if(!applied||typeof applied!=='object'||Array.isArray(applied))continue;
    const observation=MeasurementObservationV2Schema.safeParse(applied.observation);
    if(applied.version!==1||applied.result!=='advanced'||applied.currentAdvanced!==true||applied.tenantId!==row.tenantId||
      applied.registryId!==frame.registryId||applied.eventId!==frame.eventId||applied.payloadHash!==row.payloadHash||
      applied.calibrationVersion!==frame.calibrationVersion||applied.projectionSeq!==frame.projectionSeq||
      typeof applied.siteId!=='string'||!applied.siteId||applied.siteId.length>200||!observation.success||
      !observation.data.measurementBindingId||!observation.data.bindingRevisionId||!observation.data.bindingHash||
      (observation.data.measurementKind!=='occupancy'&&observation.data.measurementKind!=='queue_depth')||
      observation.data.measurementBindingId!==applied.measurementBindingId||observation.data.bindingRevisionId!==applied.bindingRevisionId||
      observation.data.bindingHash!==applied.bindingHash||observation.data.geometryId!==applied.geometryId||observation.data.measurementKind!==applied.measurementKind||
      applied.occurredAt!==Date.parse(frame.occurredAt)||!frame.observations.some(item=>measurementPayloadHash(item)===measurementPayloadHash(observation.data)))continue;
    const id=observation.data.measurementBindingId!;
    if(seen.has(id))continue;seen.add(id);
    result.push({changeId:`binding:${measurementPayloadHash([row._id.toString(),frame.registryId,id])}`,tenantId:row.tenantId,
      siteId:applied.siteId,cameraId:frame.registryId,perimeterId:`measurement-v2:${encodeURIComponent(frame.registryId)}:${encodeURIComponent(id)}`,
      sourceEventId:frame.eventId,observedAt:new Date(applied.occurredAt as number).toISOString()});
  }
  return result;
}

@Injectable()
export class DashboardChangeRelay implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DashboardChangeRelay.name);
  private readonly redisUrl = resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  private redis?: Redis;
  private watch?: mongo.ChangeStream;
  private stopped = false;
  private worker?: Promise<void>;
  private leaseOwner?: string;

  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onModuleInit() {
    if (process.env.DASHBOARD_STATS_STREAM_ENABLED !== '1') return;
    if (!this.redisUrl || !this.connection.db)
      throw new Error('Dashboard relay prerequisites missing');
    const transportUrl = new URL(this.redisUrl);
    transportUrl.pathname = '/0';
    this.redis = new Redis(transportUrl.toString(), { lazyConnect: true, maxRetriesPerRequest: 1 });
    await this.redis.connect();
    this.worker = this.run();
  }

  async onModuleDestroy() {
    this.stopped = true;
    await this.watch?.close();
    await this.worker;
    if (this.redis && this.leaseOwner) {
      await this.redis.eval(
        `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`,
        1,
        LEASE,
        this.leaseOwner,
      );
    }
    this.redis?.disconnect();
  }

  private async run() {
    while (!this.stopped) {
      const owner = randomUUID();
      try {
        if ((await this.redis!.set(LEASE, owner, 'PX', 10000, 'NX')) !== 'OK') {
          await this.pause();
          continue;
        }
        this.leaseOwner = owner;
        if (
          (await this.redis!.eval(
            `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[2]) end return -1`,
            2,
            LEASE,
            DASHBOARD_ANALYTICS_READY,
            owner,
          )) === -1
        )
          continue;
        await this.relay(owner);
      } catch (error) {
        if (
          (error as { code?: number })?.code === 286 ||
          (error as { code?: number })?.code === 280
        ) {
          await this.redis!.eval(
            `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[2]) end return 0`,
            2,
            LEASE,
            TOKEN,
            owner,
          ).catch(() => undefined);
        }
        if (!this.stopped)
          this.logger.warn(
            `Dashboard relay restarting: ${error instanceof Error ? error.message : String(error)}`,
          );
      } finally {
        await this.redis!.eval(
          `if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[2]); return redis.call('DEL', KEYS[1]) end return 0`,
          2,
          LEASE,
          DASHBOARD_ANALYTICS_READY,
          owner,
        ).catch(() => undefined);
        if (this.leaseOwner === owner) this.leaseOwner = undefined;
        await this.watch?.close().catch(() => undefined);
        this.watch = undefined;
      }
      if (!this.stopped) await this.pause();
    }
  }

  private async relay(owner: string) {
    const redis = this.redis!;
    const epoch = await redis.get(DASHBOARD_ANALYTICS_EPOCH);
    const token = await redis.get(TOKEN);
    const newEpoch = !epoch || !token;
    const activeEpoch = !epoch || !token ? randomUUID() : epoch;
    this.watch = this.connection.db!.watch(
      [
        {
          $match: {
            operationType: 'insert',
            $or: [
              {
                'ns.coll': 'perimeter_events',
                'fullDocument.aiRuleIntent': 'count_zone',
                'fullDocument.objectClass': 'person',
              },
              {
                'ns.coll': 'operator_first_crossing_progress',
                'fullDocument.format': 'veyviz.crossing-progress.v1',
              },
              { 'ns.coll': 'occupancy_corrections' },
              { 'ns.coll': 'measurement_history', 'fullDocument.measurementKind': 'occupancy', 'fullDocument.observation.objectClass': 'person' },
              { 'ns.coll': 'measurement_inbox', 'fullDocument.outcome.result': 'accepted', 'fullDocument.outcome.reason': {$exists:false} },
              { 'ns.coll': 'measurement_inbox', 'fullDocument.outcome.result': 'accepted', 'fullDocument.appliedBindingChanges.currentAdvanced':true },
            ],
          },
        },
      ],
      {
        ...(!newEpoch && token ? { resumeAfter: mongo.BSON.EJSON.parse(token) } : {}),
        fullDocument: 'default',
        maxAwaitTimeMS: 1000,
      },
    );
    const renew = setInterval(() => {
      void redis
        .eval(RENEW, 1, LEASE, owner)
        .then((held) => {
          if (held !== 1) void this.watch?.close();
        })
        .catch(() => void this.watch?.close());
    }, 3000);
    renew.unref?.();
    try {
      // Establish the Mongo cursor before advertising a reset; a snapshot can then race safely.
      let pending = await this.watch.tryNext();
      if (newEpoch) {
        if (
          (await redis.eval(
            RESET,
            4,
            LEASE,
            DASHBOARD_ANALYTICS_STREAM,
            TOKEN,
            DASHBOARD_ANALYTICS_EPOCH,
            owner,
            activeEpoch,
          )) !== 1
        )
          return;
      }
      if (
        (await redis.eval(MARK_READY, 2, LEASE, DASHBOARD_ANALYTICS_READY, owner, activeEpoch)) !==
        1
      )
        return;
      while (!this.stopped) {
        const change = pending ?? (await this.watch.tryNext());
        pending = null;
        if (!change) {
          if (
            (await redis.eval(
              MARK_READY,
              2,
              LEASE,
              DASHBOARD_ANALYTICS_READY,
              owner,
              activeEpoch,
            )) !== 1
          )
            break;
          await this.pause(50);
          continue;
        }
        if (change.operationType !== 'insert') continue;
        let row = change.fullDocument as CountHistoryRow | undefined;
        if(change.ns?.coll==='measurement_inbox'&&row?.appliedBindingChanges!==undefined){
          const applied=committedAppliedAreas(row);
          const committed=await redis.eval(CHECKPOINT_BINDINGS,3,LEASE,DASHBOARD_ANALYTICS_STREAM,TOKEN,
            owner,activeEpoch,mongo.BSON.EJSON.stringify(change._id),JSON.stringify(applied));
          if(committed!==1)break;
          if((await redis.eval(MARK_READY,2,LEASE,DASHBOARD_ANALYTICS_READY,owner,activeEpoch))!==1)break;
          continue;
        }
        if (change.ns?.coll === 'measurement_history' || change.ns?.coll === 'measurement_inbox')
          row = await this.canonicalArea(row, change.ns.coll);
        const correction = change.ns?.coll === 'occupancy_corrections';
        const siteEstimate = correction || change.ns?.coll === 'operator_first_crossing_progress';
        const scopedId = correction
          ? row?.boundarySetId
          : siteEstimate
            ? row?.boundaryId
            : row?.perimeterId;
        const observedAt = correction
          ? row?.recordedAt
          : siteEstimate
            ? row?.observedAt
            : typeof row?.ts === 'number' && Number.isFinite(row.ts)
              ? new Date(row.ts).toISOString()
              : null;
        if (
          !row ||
          !row.tenantId ||
          !row.siteId ||
          (!correction && !row.cameraId) ||
          !scopedId ||
          !observedAt
        ) {
          this.logger.warn('Committed count observation lacks scoped identity; relay skipped it');
          if (
            (await redis.eval(
              SKIP_UNSCOPED,
              2,
              LEASE,
              TOKEN,
              owner,
              mongo.BSON.EJSON.stringify(change._id),
            )) !== 1
          )
            break;
          if (
            (await redis.eval(
              MARK_READY,
              2,
              LEASE,
              DASHBOARD_ANALYTICS_READY,
              owner,
              activeEpoch,
            )) !== 1
          )
            break;
          continue;
        }
        const committed = await redis.eval(
          CHECKPOINT,
          3,
          LEASE,
          DASHBOARD_ANALYTICS_STREAM,
          TOKEN,
          owner,
          activeEpoch,
          row._id.toString(),
          row.tenantId,
          row.siteId,
          correction ? '*' : row.cameraId!,
          scopedId,
          row.sourceEventId ?? '',
          observedAt,
          mongo.BSON.EJSON.stringify(change._id),
          siteEstimate ? 'site-estimate-history' : change.ns?.coll === 'measurement_history' ? 'area-history' : 'areas',
        );
        if (committed !== 1) break;
        if (
          (await redis.eval(
            MARK_READY,
            2,
            LEASE,
            DASHBOARD_ANALYTICS_READY,
            owner,
            activeEpoch,
          )) !== 1
        )
          break;
      }
    } finally {
      clearInterval(renew);
    }
  }

  private pause(ms = 1000) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
  }

  private async canonicalArea(row: CountHistoryRow | undefined, collection: string): Promise<CountHistoryRow | undefined> {
    if (!row?.tenantId) return undefined;
    if (collection === 'measurement_inbox') {
      if (row.outcome?.result !== 'accepted' || row.outcome.reason) return undefined;
      const parsed = CanonicalCameraMeasurementFrameV2Schema.safeParse(row.frame);
      if (!parsed.success) return undefined;
      if (parsed.data.tenantId !== undefined && parsed.data.tenantId !== row.tenantId) return undefined;
      const frame = parsed.data;
      const configuration = await this.connection.db!.collection('measurement_config_projections').findOne({
        tenantId: row.tenantId, registryId: frame.registryId, projectionSeq: frame.projectionSeq, calibrationVersion: frame.calibrationVersion,
      }, {readConcern:{level:'majority'},maxTimeMS:3000});
      if(configuration?.activeAvailable===false)return undefined;
      const p = configuration?.projection as MeasurementConfigProjectionV2 | undefined;
      if (!p || p.tenantId !== row.tenantId || p.registryId !== frame.registryId || !p.siteId || p.projectionSeq !== frame.projectionSeq || p.calibrationVersion !== frame.calibrationVersion) return undefined;
      const observation = frame.observations.find(o => p.bindings.some(b => b.enabled && b.currentAnalyticsEnabled && b.intent === 'count_zone' &&
        b.tenantId === p.tenantId && b.registryId === p.registryId && b.siteId === p.siteId && b.cameraId === p.cameraId && b.calibrationVersion === p.calibrationVersion &&
        b.measurementKind === 'occupancy' && b.objectClass === 'person' && o.measurementKind === 'occupancy' && o.objectClass === 'person' &&
        b.geometryId === o.geometryId && b.measurementBindingId === o.measurementBindingId && b.bindingRevisionId === o.bindingRevisionId && b.bindingHash === o.bindingHash));
      if (!observation) return undefined;
      return {...row,siteId:p.siteId,cameraId:p.registryId,perimeterId:`measurement-v2:${encodeURIComponent(p.registryId)}:${encodeURIComponent(observation.measurementBindingId!)}`,sourceEventId:frame.eventId,ts:Date.parse(frame.occurredAt)};
    }
    const parsed = MeasurementObservationV2Schema.safeParse(row.observation);
    if (!row.siteId || !row.registryId || !row.measurementBindingId || !row.bindingRevisionId || !row.bindingHash || !row.eventId ||
      !Number.isSafeInteger(row.occurredAt) || !parsed.success || parsed.data.measurementKind !== 'occupancy' || parsed.data.objectClass !== 'person' ||
      row.measurementKind !== parsed.data.measurementKind || row.geometryId !== parsed.data.geometryId || row.measurementBindingId !== parsed.data.measurementBindingId ||
      row.bindingRevisionId !== parsed.data.bindingRevisionId || row.bindingHash !== parsed.data.bindingHash) return undefined;
    return {...row,cameraId:row.registryId,perimeterId:`measurement-v2:${encodeURIComponent(row.registryId)}:${encodeURIComponent(row.measurementBindingId)}`,sourceEventId:row.eventId,ts:row.occurredAt};
  }
}
