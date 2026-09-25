import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import Redis from 'ioredis';
import { mongo, type Connection } from 'mongoose';

export const DASHBOARD_ANALYTICS_STREAM = 'dashboard:analytics:changes:v1';
export const DASHBOARD_ANALYTICS_EPOCH = 'dashboard:analytics:epoch:v1';
export const DASHBOARD_ANALYTICS_READY = 'dashboard:analytics:relay-ready:v1';
const TOKEN = 'dashboard:analytics:resume-token:v1';
const LEASE = 'dashboard:analytics:relay-lease:v1';

const CHECKPOINT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('XADD', KEYS[2], 'MAXLEN', '~', 100000, '*',
  'epoch', ARGV[2], 'changeId', ARGV[3], 'tenantId', ARGV[4],
  'siteId', ARGV[5], 'cameraId', ARGV[6], 'perimeterId', ARGV[7],
  'sourceEventId', ARGV[8], 'observedAt', ARGV[9], 'section', ARGV[11])
redis.call('SET', KEYS[3], ARGV[10])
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
};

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
        const row = change.fullDocument as CountHistoryRow | undefined;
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
          siteEstimate ? 'site-estimate-history' : 'areas',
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
}
