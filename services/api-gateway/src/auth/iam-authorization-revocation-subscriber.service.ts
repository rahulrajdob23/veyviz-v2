import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { existsSync, readFileSync } from 'node:fs';
import { PermissionsResolverService } from './permissions-resolver.service';

const STREAM = 'iam:security-events:v1';
let streamHealthy = false;

export function iamAuthorizationRevocationStreamHealthy() {
  return streamHealthy;
}

@Injectable()
export class IamAuthorizationRevocationSubscriber
  implements OnModuleInit, OnModuleDestroy
{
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
    this.redis.on('error', () => this.setHealthy(false));
    void this.consume();
  }

  async onModuleDestroy() {
    this.stopped = true;
    this.setHealthy(false);
    this.redis?.disconnect(false);
  }

  private async consume() {
    if (!this.redis) return;
    try {
      await this.redis.connect();
      while (!this.stopped) {
        const batches = (await this.redis.xread(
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
              this.setHealthy(false);
              continue;
            }
            try {
              const accepted =
                this.permissions.applySignedAuthorizationRevocation(
                  JSON.parse(fields[eventIndex + 1]),
                );
              this.setHealthy(accepted);
            } catch {
              this.setHealthy(false);
            }
          }
        }
      }
    } catch {
      this.setHealthy(false);
    }
  }

  private setHealthy(healthy: boolean) {
    streamHealthy = healthy;
    this.permissions.setAuthorizationRevocationStreamHealthy(healthy);
  }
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
