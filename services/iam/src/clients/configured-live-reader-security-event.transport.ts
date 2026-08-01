import { readFileSync } from 'node:fs';
import Redis from 'ioredis';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import type { LiveReaderSecurityEvent } from '../domain/live-reader-security-event';
import type { LiveReaderSecurityEventTransport } from '../domain/live-reader-security-outbox.dispatcher';
import {
  HttpSignalingSecurityDrainClient,
  SignedLiveReaderSecurityEventTransport,
  type RedisSecurityStreamWriter,
} from './live-reader-security-event.transport';

export class ConfiguredLiveReaderSecurityEventTransport
  implements LiveReaderSecurityEventTransport
{
  private readonly redis: Redis | null;
  private readonly delegate: SignedLiveReaderSecurityEventTransport | null;
  private readonly unavailableReason: string | null;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const redisUrl = secret(env, ['REDIS_URL_FILE'], ['REDIS_URL']);
    const signingSecret = secret(
      env,
      ['IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE'],
      ['IAM_LIVE_READER_SECURITY_SIGNING_SECRET'],
    );
    const internalToken = secret(
      env,
      ['SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE'],
      ['SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN'],
    );
    const baseUrl = resolveAllowedSignalingBaseUrl(env);
    const missing = [
      !redisUrl && 'redis_url_missing',
      !signingSecret && 'signing_secret_missing',
      !internalToken && 'signaling_token_missing',
      !baseUrl && 'signaling_base_url_missing_or_disallowed',
    ].filter(Boolean) as string[];
    if (missing.length > 0) {
      this.redis = null;
      this.delegate = null;
      this.unavailableReason = missing.join('__');
      return;
    }

    this.redis = new Redis(redisUrl as string, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 1_000,
    });
    const writer: RedisSecurityStreamWriter = {
      append: async (stream, fields) => {
        await this.ensureRedisConnected();
        await this.redis!.xadd(stream, '*', 'event', fields.event);
      },
    };
    this.delegate = new SignedLiveReaderSecurityEventTransport(
      writer,
      new HttpSignalingSecurityDrainClient({
        baseUrl: baseUrl as string,
        internalToken: internalToken as string,
      }),
      signingSecret as string,
    );
    this.unavailableReason = null;
  }

  async appendDurableRedisStream(event: LiveReaderSecurityEvent): Promise<void> {
    if (!this.delegate) throw new Error(this.unavailableReason ?? 'security_transport_unavailable');
    await this.delegate.appendDurableRedisStream(event);
  }

  async drainSignalingReaders(event: LiveReaderSecurityEvent): Promise<void> {
    if (!this.delegate) throw new Error(this.unavailableReason ?? 'security_transport_unavailable');
    await this.delegate.drainSignalingReaders(event);
  }

  async close(): Promise<void> {
    if (!this.redis) return;
    if (this.redis.status === 'ready' || this.redis.status === 'connecting') {
      await this.redis.quit();
    } else {
      this.redis.disconnect(false);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  private async ensureRedisConnected() {
    if (!this.redis) throw new Error('redis_security_stream_unavailable');
    if (this.redis.status === 'wait') await this.redis.connect();
    if (this.redis.status !== 'ready') throw new Error('redis_security_stream_not_ready');
  }
}

function secret(env: NodeJS.ProcessEnv, fileKeys: string[], valueKeys: string[]) {
  return resolveSecretEnvValue({
    env,
    fileKeys,
    valueKeys,
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });
}

function resolveAllowedSignalingBaseUrl(env: NodeJS.ProcessEnv): string | null {
  const configured = env.SIGNALING_INTERNAL_BASE_URL?.trim();
  if (!configured) return null;
  let candidate: URL;
  try {
    candidate = new URL(configured);
  } catch {
    return null;
  }
  if (
    !['http:', 'https:'].includes(candidate.protocol) ||
    candidate.username ||
    candidate.password
  ) {
    return null;
  }
  const allowed = (env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS ?? configured)
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return allowed.some((value) => {
    try {
      return new URL(value).origin === candidate.origin;
    } catch {
      return false;
    }
  })
    ? candidate.toString()
    : null;
}
