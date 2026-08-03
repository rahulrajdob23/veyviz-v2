import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import { existsSync, readFileSync } from 'node:fs';
import { PermissionsResolverService } from './permissions-resolver.service';

const STREAM = 'iam:security-events:v1';
const RECONNECT_DELAY_MS = 1_000;
let streamHealthy = false;

export function iamAuthorizationRevocationStreamHealthy() {
  return streamHealthy;
}

@Injectable()
export class IamAuthorizationRevocationSubscriber
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    IamAuthorizationRevocationSubscriber.name,
  );
  private redis?: Redis;
  private stopped = false;
  private cursor = '$';

  constructor(private readonly permissions: PermissionsResolverService) {}

  onModuleInit() {
    if (process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED !== 'true') {
      this.setHealthy(false);
      return;
    }
    const url = readRedisUrl();
    if (!url) {
      this.setHealthy(false);
      return;
    }
    this.redis = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
    this.redis.on('ready', () => this.setHealthy(true));
    this.redis.on('close', () => this.setHealthy(false));
    this.redis.on('end', () => this.setHealthy(false));
    this.redis.on('error', (error: unknown) => {
      this.setHealthy(false);
      this.logger.warn(
        `authorization revocation stream connection error: ${describeError(error)}`,
      );
    });
    void this.consume();
  }

  async onModuleDestroy() {
    this.stopped = true;
    this.setHealthy(false);
    this.redis?.disconnect(false);
  }

  private async consume() {
    const redis = this.redis;
    if (!redis) return;
    // The try/catch is INSIDE the loop deliberately. It used to wrap the whole
    // loop, so the first Redis blip ended this consumer for the life of the
    // pod - while ioredis reconnected underneath and the 'ready' handler flipped
    // the stream back to healthy. The gateway then reported the authorization
    // cache as healthy and kept serving cached permission snapshots with nothing
    // left reading revocations off the stream. A revoked operator kept their
    // access and every health probe said the system was fine.
    try {
      while (!this.stopped) {
        try {
          await this.ensureConnected(redis);
          const batches = (await redis.xread(
            'COUNT',
            100,
            'BLOCK',
            1_000,
            'STREAMS',
            STREAM,
            this.cursor,
          )) as Array<[string, Array<[string, string[]]>]> | null;
          for (const [, entries] of batches ?? []) {
            for (const [id, fields] of entries) {
              this.cursor = id;
              const eventIndex = fields.indexOf('event');
              if (eventIndex < 0 || eventIndex + 1 >= fields.length) {
                this.logger.warn(
                  `authorization revocation event ${id} has no event field; treating the stream as unhealthy`,
                );
                this.setHealthy(false);
                continue;
              }
              try {
                const accepted =
                  this.permissions.applySignedAuthorizationRevocation(
                    JSON.parse(fields[eventIndex + 1]),
                  );
                if (!accepted) {
                  this.logger.warn(
                    `authorization revocation event ${id} was rejected by the snapshot cache`,
                  );
                }
                this.setHealthy(accepted);
              } catch (error) {
                this.logger.warn(
                  `authorization revocation event ${id} could not be applied: ${describeError(error)}`,
                );
                this.setHealthy(false);
              }
            }
          }
        } catch (error) {
          if (this.stopped) break;
          this.setHealthy(false);
          this.logger.warn(
            `authorization revocation stream read failed; retrying: ${describeError(error)}`,
          );
          await delay(RECONNECT_DELAY_MS);
        }
      }
    } finally {
      // Whatever ends this loop, the stream is no longer being consumed. Leaving
      // health true here is what let a later 'ready' event advertise a consumer
      // that no longer exists.
      this.setHealthy(false);
    }
  }

  private async ensureConnected(redis: Redis) {
    const status = redis.status;
    if (status === 'wait' || status === 'end' || status === 'close') {
      await redis.connect();
    }
  }

  private setHealthy(healthy: boolean) {
    streamHealthy = healthy;
    this.permissions.setAuthorizationRevocationStreamHealthy(healthy);
  }
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function readRedisUrl() {
  const filePath =
    process.env.IAM_AUTHORIZATION_REVOCATION_REDIS_URL_FILE?.trim() ||
    process.env.REDIS_URL_FILE?.trim();
  if (filePath) {
    return existsSync(filePath) ? readFileSync(filePath, 'utf8').trim() : '';
  }
  return (
    process.env.IAM_AUTHORIZATION_REVOCATION_REDIS_URL?.trim() ||
    process.env.REDIS_URL?.trim() ||
    ''
  );
}
