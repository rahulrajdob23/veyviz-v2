import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import Redis from 'ioredis';
import type { ClientSession, Model } from 'mongoose';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { SessionRevocationEntity } from '../models/session-revocation.model';
import { LiveReaderSecurityOutboxService } from './live-reader-security-outbox.service';
import { opaqueSecurityHash, type LiveReaderSecurityEvent } from './live-reader-security-event';

const resolveIamRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE', 'WATCHLIST_REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL', 'WATCHLIST_REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });

@Injectable()
export class SessionRevocationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionRevocationsService.name);
  private readonly redisUrl = resolveIamRedisUrl();
  private readonly revocationChannel =
    process.env.IAM_REVOCATION_CHANNEL?.trim() || 'iam:revocations';
  private publisher: Redis | null = null;

  constructor(
    @InjectModel(SessionRevocationEntity.name)
    private readonly revocationModel: Model<SessionRevocationEntity>,
    private readonly securityOutbox: LiveReaderSecurityOutboxService,
  ) {}

  async onModuleInit() {
    if (!this.redisUrl) return;
    try {
      this.publisher = new Redis(this.redisUrl, { lazyConnect: true });
      await this.publisher.connect();
    } catch (error) {
      this.logger.warn(`Revocation pubsub disabled: ${(error as Error).message}`);
      this.publisher = null;
    }
  }

  async onModuleDestroy() {
    await this.publisher?.quit();
    this.publisher = null;
  }

  async revoke(input: {
    tenantId: string;
    sid?: string;
    jti?: string;
    revokedBy?: string;
    reason?: string;
    expiresAt?: Date;
  }) {
    const sid = input.sid?.trim();
    const jti = input.jti?.trim();
    if (!sid && !jti) {
      throw new Error('sid or jti is required');
    }
    const result = await this.securityOutbox.withSecurityTransaction('session_revoked', (session) =>
      this.persistRevocation(session, { ...input, sid, jti }),
    );
    await this.publishAccelerationHint(result.event);
    return result.doc;
  }

  async revokeMany(input: {
    tenantId: string;
    sessionIds: string[];
    revokedBy?: string;
    reason?: string;
    expiresAt?: Date;
  }) {
    const sessionIds = [...new Set(input.sessionIds.map((value) => value.trim()).filter(Boolean))];
    const results = await this.securityOutbox.withSecurityTransaction(
      'sessions_revoked',
      (session) =>
        Promise.all(
          sessionIds.map((sid) =>
            this.persistRevocation(session, {
              ...input,
              sid,
            }),
          ),
        ),
    );
    await Promise.all(results.map(({ event }) => this.publishAccelerationHint(event)));
    return { revokedSessionCount: sessionIds.length };
  }

  async invalidatePrincipal(input: {
    tenantId: string;
    principalType: 'user' | 'client' | 'device';
    principalId: string;
    reason: string;
  }) {
    const event = await this.securityOutbox.enqueuePrincipalInvalidation(input);
    await this.publishAccelerationHint(event);
    return { eventId: event.eventId, enforcement: 'durable' as const };
  }

  async revokeTenantSessions(input: { tenantId: string; reason: string }) {
    const event = await this.securityOutbox.enqueueTenantSessionsRevoked(input);
    await this.publishAccelerationHint(event);
    return { eventId: event.eventId, enforcement: 'durable' as const };
  }

  async isSessionHashRevoked(tenantId: string, sidHash: string) {
    const normalizedTenant = tenantId.trim();
    const normalizedHash = sidHash.trim();
    if (!normalizedTenant || !/^sha256:[a-f0-9]{64}$/.test(normalizedHash)) return false;
    const now = new Date();
    const found = await this.revocationModel
      .findOne({
        tenantId: normalizedTenant,
        sidHash: normalizedHash,
        $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }],
      })
      .select('_id')
      .lean();
    return Boolean(found);
  }

  async isRevoked(tenantId: string, sid?: string, jti?: string) {
    const now = new Date();
    const conditions: Array<{ sid?: string; jti?: string }> = [];
    if (sid?.trim()) {
      conditions.push({ sidHash: opaqueSecurityHash(sid.trim()) } as {
        sid?: string;
        jti?: string;
      });
      conditions.push({ sid: sid.trim() });
    }
    if (jti?.trim()) {
      conditions.push({ jtiHash: opaqueSecurityHash(jti.trim()) } as {
        sid?: string;
        jti?: string;
      });
      conditions.push({ jti: jti.trim() });
    }
    if (!conditions.length) return false;

    const found = await this.revocationModel
      .findOne({
        tenantId,
        $and: [
          { $or: conditions },
          {
            $or: [
              { expiresAt: { $exists: false } },
              { expiresAt: null },
              { expiresAt: { $gt: now } },
            ],
          },
        ],
      })
      .lean()
      .exec();

    return Boolean(found);
  }

  async list(tenantId: string) {
    const docs = (await this.revocationModel
      .find({ tenantId })
      .sort({ revokedAt: -1 })
      .lean()
      .exec()) as Array<SessionRevocationEntity>;
    return { data: docs };
  }

  private async persistRevocation(
    session: ClientSession,
    input: {
      tenantId: string;
      sid?: string;
      jti?: string;
      revokedBy?: string;
      reason?: string;
      expiresAt?: Date;
    },
  ) {
    const tenantId = input.tenantId.trim();
    if (!tenantId) throw new Error('tenantId is required');
    const sidHash = input.sid ? opaqueSecurityHash(input.sid) : undefined;
    const jtiHash = input.jti ? opaqueSecurityHash(input.jti) : undefined;
    const query = {
      tenantId,
      ...(sidHash ? { sidHash } : {}),
      ...(jtiHash ? { jtiHash } : {}),
    };
    const revokedAt = new Date();
    const payload = {
      ...query,
      revokedAt,
      revokedByHash: input.revokedBy ? opaqueSecurityHash(input.revokedBy) : undefined,
      reason: normalizeReason(input.reason, 'session_revoked'),
      expiresAt: input.expiresAt,
    };
    const doc = await this.revocationModel
      .findOneAndUpdate(query, payload, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
        session,
      })
      .lean()
      .exec();
    const event = await this.securityOutbox.append(session, {
      type: 'iam.live-reader.session-revoked.v1',
      tenantId,
      sidHash,
      jtiHash,
      reason: payload.reason,
      occurredAt: revokedAt,
    });
    return { doc, event };
  }

  private async publishAccelerationHint(event: LiveReaderSecurityEvent) {
    if (!this.publisher) return;
    try {
      await this.publisher.publish(this.revocationChannel, JSON.stringify(event));
    } catch (error) {
      this.logger.warn(
        `Revocation acceleration hint failed: ${
          error instanceof Error ? error.name : 'redis_publish_failed'
        }`,
      );
    }
  }
}

function normalizeReason(value: string | undefined, fallback: string) {
  const normalized = value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '_')
    .slice(0, 96);
  return normalized || fallback;
}
