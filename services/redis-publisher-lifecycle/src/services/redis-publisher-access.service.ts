import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'crypto';
import { readFile } from 'fs/promises';
import Redis from 'ioredis';
import type { Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  REDIS_PUBLISHER_ALLOWED_STREAMS,
  REDIS_PUBLISHER_DEFAULT_COMMANDS,
  RedisPublisherAccess,
  RedisPublisherAclFragment,
  RedisPublisherAllowedCommand,
  RedisPublisherAllowedStream,
  RedisPublisherCaCertificate,
  RedisPublisherCanaryResult,
  RedisPublisherCreateResponse,
  RedisPublisherHandoff,
  RedisPublisherLifecycleResponse,
  RedisPublisherRuntimeStatus,
  RedisPublisherRuntimeStatusCollection,
  RedisPublisherRotatePasswordResponse,
  RedisPublisherRuntimeRegistry,
} from '@veyviz/shared/dist/domain/redis-publisher';
import { RedisPublisherAccessEntity } from '../models/redis-publisher-access.model';
import { PolicyAuditClient } from './policy-audit.client';

type RedisPublisherRecord = RedisPublisherAccessEntity & {
  createdAt?: Date;
  updatedAt?: Date;
};

type RedisPublisherRuntimeRegistryWithRevision = RedisPublisherRuntimeRegistry & {
  data: RedisPublisherRuntimeRegistry['data'] & {
    revision: string;
  };
};

const ALLOWED_STREAMS = new Set<string>(REDIS_PUBLISHER_ALLOWED_STREAMS);
const DEFAULT_COMMANDS = [...REDIS_PUBLISHER_DEFAULT_COMMANDS];
const DEFAULT_REDIS_CA_CERT_FILE = '/run/internal-http-pki/internal-http-ca.crt';
const DEFAULT_REDIS_CA_CERT_FILENAME = 'veyviz-redis-ca.crt';
const MAX_CA_CERT_BYTES = 64 * 1024;

@Injectable()
export class RedisPublisherAccessService {
  constructor(
    @InjectModel(RedisPublisherAccessEntity.name)
    private readonly model: Model<RedisPublisherAccessEntity>,
    private readonly audit: PolicyAuditClient,
  ) {}

  async list(tenantId: string) {
    const rows = (await this.model
      .find({ tenantId: this.requireTenant(tenantId) })
      .sort({ displayName: 1, publisherId: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];
    return { data: rows.map((row) => this.toResponse(row)) };
  }

  async get(tenantId: string, publisherId: string): Promise<RedisPublisherLifecycleResponse> {
    const row = await this.requirePublisher(tenantId, publisherId);
    return { data: this.toResponse(row) };
  }

  async create(
    tenantId: string,
    body: Record<string, unknown>,
    actorId = 'system',
  ): Promise<RedisPublisherCreateResponse> {
    const resolvedTenantId = this.requireTenant(tenantId);
    const publisherId = this.requireNonEmptyString(body.publisherId, 'publisherId');
    const existing = await this.findPublisher(resolvedTenantId, publisherId);
    if (existing) {
      throw new ConflictException('redis publisher already exists');
    }

    const oneTimePassword = this.generatePassword();
    const passwordSha256Hex = this.hashRedisPassword(oneTimePassword);
    const now = new Date();
    const record = {
      tenantId: resolvedTenantId,
      publisherId,
      displayName: this.requireNonEmptyString(body.displayName, 'displayName'),
      vendor: this.optionalString(body.vendor),
      owner: this.optionalString(body.owner),
      contactEmail: this.optionalString(body.contactEmail),
      environment: this.optionalString(body.environment),
      status: 'active',
      username: this.toRedisUsername(resolvedTenantId, publisherId),
      passwordSha256Hex,
      allowedStreams: this.normalizeAllowedStreams(body.allowedStreams),
      allowedCommands: DEFAULT_COMMANDS,
      redisDb: this.normalizeRedisDb(body.redisDb),
      expiresAt: this.optionalDate(body.expiresAt),
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = (await this.model.create(record)) as RedisPublisherRecord;
      await this.auditLifecycle(resolvedTenantId, actorId, 'create', publisherId);
      return {
        data: {
          publisher: this.toResponse(created),
          oneTimePassword,
        },
      };
    } catch (error) {
      if (this.isDuplicateKeyError(error)) {
        throw new ConflictException('redis publisher already exists');
      }
      throw error;
    }
  }

  async rotatePassword(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherRotatePasswordResponse> {
    const existing = await this.requirePublisher(tenantId, publisherId);
    const oneTimePassword = this.generatePassword();
    const now = new Date();
    const updated = (await this.model
      .findOneAndUpdate(
        { tenantId: existing.tenantId, publisherId: existing.publisherId },
        {
          $set: {
            passwordSha256Hex: this.hashRedisPassword(oneTimePassword),
            lastRotatedAt: now,
            lastRotatedBy: actorId,
            updatedAt: now,
            updatedBy: actorId,
          },
        },
        { new: true },
      )
      .lean()
      .exec()) as RedisPublisherRecord | null;
    if (!updated) {
      throw new NotFoundException('redis publisher not found');
    }
    await this.auditLifecycle(existing.tenantId, actorId, 'rotate-password', existing.publisherId);
    return {
      data: {
        publisher: this.toResponse(updated),
        oneTimePassword,
      },
    };
  }

  async revoke(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherLifecycleResponse> {
    const row = await this.updateStatus(tenantId, publisherId, 'revoked', actorId);
    return { data: row };
  }

  async reactivate(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherLifecycleResponse> {
    const row = await this.updateStatus(tenantId, publisherId, 'active', actorId);
    return { data: row };
  }

  async delete(
    tenantId: string,
    publisherId: string,
    actorId = 'system',
  ): Promise<RedisPublisherLifecycleResponse> {
    const existing = await this.requirePublisher(tenantId, publisherId);
    const result = await this.model
      .deleteOne({ tenantId: existing.tenantId, publisherId: existing.publisherId })
      .exec();
    if (!result?.deletedCount) {
      throw new NotFoundException('redis publisher not found');
    }
    await this.auditLifecycle(existing.tenantId, actorId, 'delete', existing.publisherId);
    return { data: this.toResponse(existing) };
  }

  async getHandoffMetadata(tenantId: string, publisherId: string) {
    const row = await this.requirePublisher(tenantId, publisherId);
    const runtimeStatus = this.toRuntimeStatus(row);
    const redisHost = this.readRedisHost();
    const redisPort = this.readRedisPort();
    const data: RedisPublisherHandoff = {
      tenantId: row.tenantId,
      publisherId: row.publisherId,
      username: row.username,
      redisHost,
      redisPort,
      redisDb: row.redisDb ?? 0,
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
      tlsRequired: true,
      caCertificateRecommended: true,
      redisUrlExample: `rediss://${encodeURIComponent(row.username)}:<shown-once-password>@${redisHost}:${redisPort}/${row.redisDb ?? 0}`,
      runtimeStatus,
    };
    return { data };
  }

  async getRuntimeStatus(
    tenantId: string,
    publisherId?: string,
  ): Promise<RedisPublisherRuntimeStatusCollection | { data: RedisPublisherRuntimeStatus }> {
    const resolvedTenantId = this.requireTenant(tenantId);
    if (publisherId?.trim()) {
      const row = await this.requirePublisher(resolvedTenantId, publisherId);
      return { data: this.toRuntimeStatus(row) };
    }
    const rows = (await this.model
      .find({ tenantId: resolvedTenantId })
      .sort({ displayName: 1, publisherId: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];
    return { data: rows.map((row) => this.toRuntimeStatus(row)) };
  }

  async runCanary(
    tenantId: string,
    publisherId: string,
    body: Record<string, unknown> = {},
  ): Promise<RedisPublisherCanaryResult> {
    const row = await this.requirePublisher(tenantId, publisherId);
    const runtimeStatus = this.toRuntimeStatus(row);
    const checkedAt = new Date().toISOString();
    if (runtimeStatus.state !== 'ready') {
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: 'blocked',
          reasonCode: runtimeStatus.reasonCode,
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    }
    const redisUrl = this.optionalString(body.redisUrl);
    if (!redisUrl) {
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: 'blocked',
          reasonCode: 'redis_publisher_canary_writer_not_configured',
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    }

    const internalRedisUrl = this.toInternalGatewayRedisUrl(row, runtimeStatus, redisUrl);
    const ca = await this.readCaCertificatePem();
    const client = new Redis(internalRedisUrl, {
      lazyConnect: true,
      connectTimeout: 5000,
      commandTimeout: 5000,
      tls: {
        ca,
        servername: this.readInternalGatewayTlsServername(),
      },
    });
    try {
      await client.connect();
      const pong = await client.ping();
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: pong === 'PONG' ? 'passed' : 'failed',
          reasonCode:
            pong === 'PONG'
              ? 'redis_publisher_canary_ping_passed'
              : 'redis_publisher_canary_ping_failed',
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    } catch {
      return {
        data: {
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          status: 'failed',
          reasonCode: 'redis_publisher_canary_ping_failed',
          customerVisibleWrite: false,
          checkedAt,
        },
      };
    } finally {
      client.disconnect();
    }
  }

  async buildAclUsers(tenantId: string) {
    const rows = (await this.model
      .find({ tenantId: this.requireTenant(tenantId) })
      .sort({ username: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];

    const now = new Date();
    const activeRows = rows.filter(
      (row) => row.status === 'active' && !this.isExpired(row.expiresAt, now),
    );
    const users = activeRows.map((row) => ({
      publisherId: row.publisherId,
      username: row.username,
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
      allowedCommands: this.normalizeAllowedCommands(row.allowedCommands),
    }));
    const aclFragment = activeRows.map((row) => this.toAclLine(row)).join('\n');
    const data: RedisPublisherAclFragment = {
      aclFragment: aclFragment ? `${aclFragment}\n` : '',
      users,
    };
    return { data };
  }

  async buildRuntimeRegistry(): Promise<RedisPublisherRuntimeRegistryWithRevision> {
    const rows = (await this.model
      .find({})
      .sort({ tenantId: 1, username: 1 })
      .lean()
      .exec()) as RedisPublisherRecord[];
    const activeRows = this.filterActiveRows(rows);
    const aclFragment = this.buildAclFragment(activeRows);
    return {
      data: {
        aclFragment,
        revision: createHash('sha256').update(aclFragment, 'utf8').digest('hex'),
        publishers: activeRows.map((row) => ({
          tenantId: row.tenantId,
          publisherId: row.publisherId,
          username: row.username,
          status: row.status,
          allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
        })),
      },
    };
  }

  private isExpired(value: Date | string | undefined, now = new Date()) {
    if (!value) {
      return false;
    }
    const expiresAt = value instanceof Date ? value : new Date(value);
    return Number.isFinite(expiresAt.getTime()) && expiresAt <= now;
  }

  private filterActiveRows(rows: RedisPublisherRecord[], now = new Date()) {
    return rows.filter((row) => row.status === 'active' && !this.isExpired(row.expiresAt, now));
  }

  private buildAclFragment(rows: RedisPublisherRecord[]) {
    const aclFragment = rows.map((row) => this.toAclLine(row)).join('\n');
    return aclFragment ? `${aclFragment}\n` : '';
  }

  async getCaCertificate(tenantId: string) {
    this.requireTenant(tenantId);
    const pem = await this.readCaCertificatePem();
    const data: RedisPublisherCaCertificate = {
      filename: this.readCaCertificateFilename(),
      pem,
      sha256Hex: createHash('sha256').update(pem, 'utf8').digest('hex'),
    };
    return { data };
  }

  private async updateStatus(
    tenantId: string,
    publisherId: string,
    status: 'active' | 'revoked',
    actorId: string,
  ) {
    const existing = await this.requirePublisher(tenantId, publisherId);
    const now = new Date();
    const patch =
      status === 'revoked'
        ? {
            $set: {
              status,
              revokedAt: now,
              revokedBy: actorId,
              updatedAt: now,
              updatedBy: actorId,
            },
          }
        : {
            $set: {
              status,
              updatedAt: now,
              updatedBy: actorId,
            },
            $unset: {
              revokedAt: '',
              revokedBy: '',
            },
          };
    const updated = (await this.model
      .findOneAndUpdate({ tenantId: existing.tenantId, publisherId: existing.publisherId }, patch, {
        new: true,
      })
      .lean()
      .exec()) as RedisPublisherRecord | null;
    if (!updated) {
      throw new NotFoundException('redis publisher not found');
    }
    await this.auditLifecycle(existing.tenantId, actorId, status, existing.publisherId);
    return this.toResponse(updated);
  }

  private async requirePublisher(tenantId: string, publisherId: string) {
    const row = await this.findPublisher(
      this.requireTenant(tenantId),
      this.requireNonEmptyString(publisherId, 'publisherId'),
    );
    if (!row) {
      throw new NotFoundException('redis publisher not found');
    }
    return row;
  }

  private async findPublisher(tenantId: string, publisherId: string) {
    return (await this.model
      .findOne({ tenantId, publisherId })
      .lean()
      .exec()) as RedisPublisherRecord | null;
  }

  private toResponse(row: RedisPublisherRecord): RedisPublisherAccess {
    return {
      tenantId: row.tenantId,
      publisherId: row.publisherId,
      displayName: row.displayName,
      vendor: row.vendor,
      owner: row.owner,
      contactEmail: row.contactEmail,
      environment: row.environment,
      status: row.status,
      username: row.username,
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
      allowedCommands: this.normalizeAllowedCommands(row.allowedCommands),
      redisDb: row.redisDb ?? 0,
      expiresAt: this.toIsoString(row.expiresAt),
      createdAt: this.toIsoString(row.createdAt),
      createdBy: row.createdBy,
      updatedAt: this.toIsoString(row.updatedAt),
      updatedBy: row.updatedBy,
      revokedAt: this.toIsoString(row.revokedAt),
      revokedBy: row.revokedBy,
      lastRotatedAt: this.toIsoString(row.lastRotatedAt),
      lastRotatedBy: row.lastRotatedBy,
    };
  }

  private toRuntimeStatus(row: RedisPublisherRecord): RedisPublisherRuntimeStatus {
    const dataPlaneEnabled = this.readBooleanEnv('REDIS_PUBLISHER_DATA_PLANE_ACTIVE');
    const gatewayReachable = this.readBooleanEnv('REDIS_PUBLISHER_GATEWAY_REACHABLE');
    const aclStatus = this.readAclStatus();
    const expired = this.isExpired(row.expiresAt);
    const state = this.resolveRuntimeState(
      row,
      expired,
      dataPlaneEnabled,
      gatewayReachable,
      aclStatus,
    );
    const reasonCode = this.resolveRuntimeReason(
      row,
      expired,
      dataPlaneEnabled,
      gatewayReachable,
      aclStatus,
    );
    const status: RedisPublisherRuntimeStatus = {
      tenantId: row.tenantId,
      publisherId: row.publisherId,
      username: row.username,
      state,
      reasonCode,
      dataPlaneEnabled,
      gatewayReachable,
      aclStatus,
      allowedStreams: this.normalizeAllowedStreams(row.allowedStreams),
    };
    const gatewayHost = this.optionalString(
      process.env.REDIS_EXTERNAL_HOST ?? process.env.REDIS_PUBLISHER_GATEWAY_HOST,
    );
    if (gatewayHost) {
      status.gatewayHost = gatewayHost;
      status.gatewayPort = this.readRedisPort();
    }
    const lastAclRevision = this.optionalString(process.env.REDIS_PUBLISHER_LAST_ACL_REVISION);
    if (lastAclRevision) {
      status.lastAclRevision = lastAclRevision;
    }
    const deadLetterCount = Number(process.env.REDIS_PUBLISHER_DEAD_LETTER_COUNT ?? '');
    if (Number.isInteger(deadLetterCount) && deadLetterCount >= 0) {
      status.deadLetterCount = deadLetterCount;
    }
    return status;
  }

  private resolveRuntimeState(
    row: RedisPublisherRecord,
    expired: boolean,
    dataPlaneEnabled: boolean,
    gatewayReachable: boolean,
    aclStatus: RedisPublisherRuntimeStatus['aclStatus'],
  ): RedisPublisherRuntimeStatus['state'] {
    if (row.status === 'revoked') return 'revoked';
    if (expired) return 'expired';
    if (!dataPlaneEnabled) return 'registered_inactive';
    if (aclStatus === 'failed') return 'failed';
    if (aclStatus !== 'applied') return 'pending';
    if (!gatewayReachable) return 'pending';
    return 'ready';
  }

  private resolveRuntimeReason(
    row: RedisPublisherRecord,
    expired: boolean,
    dataPlaneEnabled: boolean,
    gatewayReachable: boolean,
    aclStatus: RedisPublisherRuntimeStatus['aclStatus'],
  ) {
    if (row.status === 'revoked') return 'publisher_revoked';
    if (expired) return 'publisher_expired';
    if (!dataPlaneEnabled) return 'redis_publisher_data_plane_inactive';
    if (aclStatus === 'failed') return 'redis_acl_apply_failed';
    if (aclStatus !== 'applied') return 'redis_acl_not_applied';
    if (!gatewayReachable) return 'redis_gateway_not_reachable';
    return 'redis_publisher_ready';
  }

  private readAclStatus(): RedisPublisherRuntimeStatus['aclStatus'] {
    const raw = process.env.REDIS_PUBLISHER_ACL_STATUS?.trim().toLowerCase();
    if (raw === 'applied' || raw === 'pending' || raw === 'failed') {
      return raw;
    }
    return this.readBooleanEnv('REDIS_PUBLISHER_DATA_PLANE_ACTIVE') ? 'pending' : 'not_applicable';
  }

  private readBooleanEnv(name: string) {
    const value = process.env[name]?.trim().toLowerCase();
    return value === 'true' || value === '1' || value === 'yes';
  }

  private toAclLine(row: RedisPublisherRecord) {
    const streams = this.normalizeAllowedStreams(row.allowedStreams)
      .map((stream) => `~${this.toTenantScopedStream(row.tenantId, stream)}`)
      .join(' ');
    const commands = this.normalizeAllowedCommands(row.allowedCommands).join(' ');
    const username = this.normalizeStoredUsername(row.username);
    const passwordHash = this.normalizeStoredPasswordHash(row.passwordSha256Hex);
    return `user ${username} on #${passwordHash} ${streams} ${commands}`;
  }

  private toTenantScopedStream(tenantId: string, stream: string) {
    return `tenant:${this.requireTenant(tenantId)}:${stream}`;
  }

  private normalizeAllowedStreams(value: unknown): RedisPublisherAllowedStream[] {
    const values = Array.isArray(value) ? value : [];
    const normalized = Array.from(
      new Set(values.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)),
    );
    if (!normalized.length) {
      throw new BadRequestException('allowedStreams is required');
    }
    const unsupported = normalized.filter((stream) => !ALLOWED_STREAMS.has(stream));
    if (unsupported.length) {
      throw new BadRequestException(
        `allowedStreams contains unsupported stream(s): ${unsupported.join(', ')}`,
      );
    }
    return normalized as RedisPublisherAllowedStream[];
  }

  private normalizeAllowedCommands(value: unknown): RedisPublisherAllowedCommand[] {
    const values = Array.isArray(value) && value.length ? value : DEFAULT_COMMANDS;
    const normalized = Array.from(
      new Set(values.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)),
    );
    const allowed = new Set<string>(DEFAULT_COMMANDS);
    const unsupported = normalized.filter((command) => !allowed.has(command));
    if (unsupported.length) {
      throw new BadRequestException(
        `allowedCommands contains unsupported command(s): ${unsupported.join(', ')}`,
      );
    }
    return normalized as RedisPublisherAllowedCommand[];
  }

  private toRedisUsername(tenantId: string, publisherId: string) {
    const slug = `${tenantId}_${publisherId}`
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/_+/g, '_');
    const suffix =
      slug || createHash('sha256').update(`${tenantId}:${publisherId}`).digest('hex').slice(0, 12);
    return `redis_${suffix}_writer`;
  }

  private generatePassword() {
    return randomBytes(32).toString('base64url');
  }

  private hashRedisPassword(password: string) {
    return createHash('sha256').update(password, 'utf8').digest('hex');
  }

  private normalizeStoredUsername(value: unknown) {
    const username = this.requireNonEmptyString(value, 'username');
    if (!/^redis_[a-z0-9_]+_writer$/.test(username)) {
      throw new BadRequestException('stored Redis publisher username is invalid');
    }
    return username;
  }

  private normalizeStoredPasswordHash(value: unknown) {
    const hash = this.requireNonEmptyString(value, 'passwordSha256Hex').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      throw new BadRequestException('stored Redis publisher password hash is invalid');
    }
    return hash;
  }

  private requireTenant(tenantId: string) {
    const normalized = tenantId?.trim();
    if (!normalized) {
      throw new BadRequestException('tenantId is required');
    }
    return normalized;
  }

  private requireNonEmptyString(value: unknown, fieldName: string) {
    const normalized = this.optionalString(value);
    if (!normalized) {
      throw new BadRequestException(`${fieldName} is required`);
    }
    return normalized;
  }

  private optionalString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private optionalDate(value: unknown) {
    const raw = this.optionalString(value);
    if (!raw) return undefined;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('expiresAt must be an ISO date');
    }
    return parsed;
  }

  private normalizeRedisDb(value: unknown) {
    if (value === undefined || value === null || value === '') {
      return 0;
    }
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new BadRequestException('redisDb must be a non-negative integer');
    }
    return parsed;
  }

  private toIsoString(value: Date | string | undefined | null) {
    if (!value) return undefined;
    if (typeof value === 'string') return value;
    return value.toISOString();
  }

  private readRedisHost() {
    return (
      process.env.REDIS_EXTERNAL_HOST?.trim() ||
      process.env.REDIS_HOST?.trim() ||
      'redis.example.test'
    );
  }

  private readRedisPort() {
    const parsed = Number(
      process.env.REDIS_EXTERNAL_PORT?.trim() || process.env.REDIS_TLS_PORT?.trim() || '16379',
    );
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 16379;
  }

  private readInternalGatewayTlsServername() {
    return process.env.REDIS_PUBLISHER_GATEWAY_TLS_SERVERNAME?.trim() || 'redis-publisher-gateway';
  }

  private readInternalGatewayHost() {
    return process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_HOST?.trim() || 'redis-publisher-gateway';
  }

  private readInternalGatewayPort() {
    const parsed = Number(
      process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_PORT_REDIS?.trim() ||
        process.env.REDIS_PUBLISHER_GATEWAY_SERVICE_PORT?.trim() ||
        '6379',
    );
    return Number.isInteger(parsed) && parsed > 0 ? String(parsed) : '6379';
  }

  private toInternalGatewayRedisUrl(
    row: RedisPublisherRecord,
    runtimeStatus: RedisPublisherRuntimeStatus,
    rawRedisUrl: string,
  ) {
    let parsed: URL;
    try {
      parsed = new URL(rawRedisUrl);
    } catch {
      throw new BadRequestException('redisUrl must be a valid rediss URL');
    }
    if (parsed.protocol !== 'rediss:') {
      throw new BadRequestException('redisUrl must use rediss://');
    }
    const username = decodeURIComponent(parsed.username || '').trim();
    if (username !== row.username) {
      throw new BadRequestException('redisUrl username must match the selected publisher');
    }
    if (!parsed.password) {
      throw new BadRequestException('redisUrl must include the one-time publisher password');
    }
    const expectedHost = runtimeStatus.gatewayHost?.trim().toLowerCase();
    if (expectedHost && parsed.hostname.toLowerCase() !== expectedHost) {
      throw new BadRequestException('redisUrl host must match the publisher handoff host');
    }
    const expectedPort = runtimeStatus.gatewayPort ?? 16379;
    const actualPort = Number(parsed.port || '6379');
    if (actualPort !== expectedPort) {
      throw new BadRequestException('redisUrl port must match the publisher handoff port');
    }
    const redisDb = Number(parsed.pathname.replace(/^\//u, '') || '0');
    if (!Number.isInteger(redisDb) || redisDb !== (row.redisDb ?? 0)) {
      throw new BadRequestException('redisUrl database must match the selected publisher');
    }
    parsed.hostname = this.readInternalGatewayHost();
    parsed.port = this.readInternalGatewayPort();
    return parsed.toString();
  }

  private readCaCertificatePath() {
    return (
      process.env.REDIS_EXTERNAL_CA_CERT_FILE?.trim() ||
      process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
      DEFAULT_REDIS_CA_CERT_FILE
    );
  }

  private readCaCertificateFilename() {
    const filename =
      process.env.REDIS_EXTERNAL_CA_CERT_FILENAME?.trim() || DEFAULT_REDIS_CA_CERT_FILENAME;
    return /^[a-zA-Z0-9._-]+$/.test(filename) ? filename : DEFAULT_REDIS_CA_CERT_FILENAME;
  }

  private async readCaCertificatePem() {
    const caPath = this.readCaCertificatePath();
    let content: string;
    try {
      content = await readFile(caPath, 'utf8');
    } catch {
      throw new NotFoundException('redis CA certificate is not available');
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_CA_CERT_BYTES) {
      throw new BadRequestException('redis CA certificate is unexpectedly large');
    }
    const pem = content.trim();
    if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
      throw new BadRequestException('redis CA certificate is not a PEM certificate');
    }
    if (/PRIVATE KEY/i.test(pem)) {
      throw new BadRequestException('redis CA certificate file contains private key material');
    }
    return `${pem}\n`;
  }

  private async auditLifecycle(
    tenantId: string,
    actorId: string,
    action: string,
    publisherId: string,
  ) {
    await this.audit.record({
      tenantId,
      actorId,
      action: `redis-publisher.${action}`,
      decision: 'allow',
      context: { publisherId },
    });
  }

  private isDuplicateKeyError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return /duplicate key/i.test(message);
  }
}
