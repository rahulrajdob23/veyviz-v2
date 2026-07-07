import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import Redis from 'ioredis';
import type { Model } from 'mongoose';
import { readFileSync } from 'node:fs';
import { resolveSecretEnvValue } from '@veyviz/shared';
import { SessionRevocationEntity } from '../models/session-revocation.model';

const resolveTopologyRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE', 'WATCHLIST_REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL', 'WATCHLIST_REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });

@Injectable()
export class SessionRevocationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionRevocationsService.name);
  private readonly redisUrl = resolveTopologyRedisUrl();
  private readonly revocationChannel =
    process.env.IAM_REVOCATION_CHANNEL?.trim() || 'iam:revocations';
  private publisher: Redis | null = null;

  constructor(
    @InjectModel(SessionRevocationEntity.name)
    private readonly revocationModel: Model<SessionRevocationEntity>,
  ) {}

  async onModuleInit() {
    if (!this.redisUrl) return;
    try {
      this.publisher = new Redis(this.redisUrl, { lazyConnect: true });
      await this.publisher.connect();
    } catch (error) {
      this.logger.warn(
        `Revocation pubsub disabled: ${(error as Error).message}`,
      );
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

    const query = {
      tenantId: input.tenantId,
      ...(sid ? { sid } : {}),
      ...(jti ? { jti } : {}),
    };
    const payload = {
      ...query,
      revokedAt: new Date(),
      revokedBy: input.revokedBy,
      reason: input.reason,
      expiresAt: input.expiresAt,
    };

    const doc = await this.revocationModel
      .findOneAndUpdate(query, payload, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      })
      .lean()
      .exec();

    if (this.publisher) {
      await this.publisher.publish(
        this.revocationChannel,
        JSON.stringify({
          kind: 'revocation',
          tenantId: input.tenantId,
          sid: sid ?? null,
          jti: jti ?? null,
          revokedAt: new Date().toISOString(),
        }),
      );
    }

    return doc;
  }

  async isRevoked(tenantId: string, sid?: string, jti?: string) {
    const now = new Date();
    const conditions: Array<{ sid?: string; jti?: string }> = [];
    if (sid?.trim()) conditions.push({ sid: sid.trim() });
    if (jti?.trim()) conditions.push({ jti: jti.trim() });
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
}
