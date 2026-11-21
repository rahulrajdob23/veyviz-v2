import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import type { Model } from 'mongoose';
import {
  MobilePushDeviceDocument,
  MobilePushDeviceEntity,
} from '../models/mobile-push-device.model';

const PUSH_TOKEN_PATTERN = /^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{16,256}\]$/;
const MAX_DEVICE_LIST = 50;
const MAX_CAMERA_SCOPE = 2_000;
const MAX_TARGET_PRINCIPALS = 500;

export type RegisterMobilePushDeviceInput = {
  tenantId: string;
  principalId: string;
  deviceId: string;
  platform: 'android' | 'ios';
  appVersion: string;
  osVersion?: string;
  pushToken: string;
  sessionId: string;
  sessionExpiresAt?: string;
  allowedCameraIds: string[];
};

@Injectable()
export class MobilePushDeviceService {
  private readonly logger = new Logger(MobilePushDeviceService.name);

  constructor(
    @InjectModel(MobilePushDeviceEntity.name)
    private readonly model: Model<MobilePushDeviceDocument>,
  ) {}

  async register(input: RegisterMobilePushDeviceInput, now = new Date()) {
    const tenantId = required(input.tenantId, 'tenantId', 100);
    const principalId = required(input.principalId, 'principalId', 256);
    const deviceId = required(input.deviceId, 'deviceId', 200);
    const pushToken = required(input.pushToken, 'pushToken', 512);
    if (!PUSH_TOKEN_PATTERN.test(pushToken)) {
      throw new BadRequestException('unsupported mobile push token');
    }
    const deviceIdHash = hash(deviceId);
    const pushTokenHash = hash(pushToken);
    const encryptedToken = encryptPushToken(pushToken);
    const sessionIdHash = hash(required(input.sessionId, 'sessionId', 256));
    const allowedCameraIds = unique(input.allowedCameraIds, MAX_CAMERA_SCOPE);
    const expiresAt = boundedExpiry(input.sessionExpiresAt, now);

    await this.model.updateMany(
      {
        pushTokenHash,
        $or: [
          { tenantId: { $ne: tenantId } },
          { principalId: { $ne: principalId } },
          { deviceIdHash: { $ne: deviceIdHash } },
        ],
      },
      {
        $set: { enabled: false, revokedAt: now, updatedAt: now },
        // A registration rebound to another subject must not retain
        // provider-deliverable material for the old subject.
        $unset: { pushTokenCiphertext: '', pushTokenKeyVersion: '', allowedCameraIds: '' },
      },
    );

    const row = await this.model.findOneAndUpdate(
      { tenantId, principalId, deviceIdHash },
      {
        $set: {
          deviceIdMasked: maskDeviceId(deviceId),
          platform: input.platform,
          appVersion: required(input.appVersion, 'appVersion', 40),
          osVersion: optional(input.osVersion, 80),
          sessionIdHash,
          pushTokenHash,
          pushTokenCiphertext: encryptedToken.ciphertext,
          pushTokenKeyVersion: encryptedToken.keyVersion,
          allowedCameraIds,
          enabled: true,
          expiresAt,
          lastSeenAt: now,
          updatedAt: now,
        },
        $unset: { revokedAt: '' },
        $setOnInsert: { tenantId, principalId, deviceIdHash, createdAt: now },
      },
      { new: true, upsert: true },
    );
    return publicDevice(row);
  }

  async list(tenantId: string, principalId: string, limit = 20) {
    const rows = await this.model
      .find({
        tenantId: required(tenantId, 'tenantId', 100),
        principalId: required(principalId, 'principalId', 256),
        enabled: true,
        expiresAt: { $gt: new Date() },
      })
      .sort({ lastSeenAt: -1 })
      .limit(Math.min(MAX_DEVICE_LIST, Math.max(1, Math.floor(limit))))
      .lean();
    return rows.map(publicDevice);
  }

  async unregister(
    input: { tenantId: string; principalId: string; deviceId: string },
    now = new Date(),
  ) {
    const result = await this.model.updateOne(
      {
        tenantId: required(input.tenantId, 'tenantId', 100),
        principalId: required(input.principalId, 'principalId', 256),
        deviceIdHash: hash(required(input.deviceId, 'deviceId', 200)),
        enabled: true,
      },
      {
        $set: { enabled: false, revokedAt: now, updatedAt: now },
        $unset: { pushTokenCiphertext: '', pushTokenKeyVersion: '', allowedCameraIds: '' },
      },
    );
    return { unregistered: Number(result.modifiedCount ?? 0) > 0 };
  }

  async recipientsForAlert(
    tenantId: string, cameraId: string, now = new Date(), registrationId?: string, targetPrincipalIds?: readonly string[],
  ) {
    const scope = alertEnrollmentFilter(tenantId, cameraId, now);
    const targets = targetPrincipalIds === undefined ? undefined : exactTargetPrincipals(targetPrincipalIds);
    if (targets?.size === 0) return [];
    const limit = Math.max(1, positiveEnv('MOBILE_PUSH_MAX_FANOUT', 1_000, 5_000));
    const rows = await this.model
      .find({
        ...scope,
        ...(registrationId ? { deviceIdHash: required(registrationId, 'registrationId', 100) } : {}),
        ...(targets ? { principalId: { $in: [...targets] } } : {}),
      })
      .select('deviceIdHash principalId')
      .sort({ lastSeenAt: -1 })
      .limit(limit)
      .lean();
    return rows
      .map((row) => ({
        registrationId: String(row.deviceIdHash ?? ''),
        principalId: String(row.principalId ?? ''),
      }))
      .filter((row) => row.registrationId && row.principalId && (!targets || targets.has(row.principalId)));
  }

  // Enrollment only. The delivery owner still checks current authority, preference and session.
  async enrolledTargetPrincipals(
    input: { tenantId: string; cameraId: string; targetPrincipalIds: readonly string[] }, now = new Date(),
  ): Promise<string[]> {
    const scope = alertEnrollmentFilter(input.tenantId, input.cameraId, now);
    const targets = exactTargetPrincipals(input.targetPrincipalIds);
    if (!targets.size) return [];
    const rows = await this.model.distinct('principalId', {
      ...scope,
      principalId: { $in: [...targets] },
      sessionIdHash: { $type: 'string', $ne: '' },
      pushTokenCiphertext: { $type: 'string', $ne: '' },
    }).exec();
    const enrolled = new Set(rows);
    return [...targets].filter((principalId) => enrolled.has(principalId));
  }

  async resolveDeliveryTarget(
    input: { tenantId: string; registrationId: string; cameraId: string },
    now = new Date(),
  ) {
    const row = await this.model
      .findOne({
        tenantId: required(input.tenantId, 'tenantId', 100),
        deviceIdHash: required(input.registrationId, 'registrationId', 100),
        enabled: true,
        expiresAt: { $gt: now },
        allowedCameraIds: required(input.cameraId, 'cameraId', 256),
      })
      .select('+pushTokenCiphertext pushTokenKeyVersion platform sessionIdHash principalId')
      .lean();
    if (!row?.pushTokenCiphertext || !row.sessionIdHash) return null;
    try {
      return {
        pushToken: decryptPushToken(row.pushTokenCiphertext, row.pushTokenKeyVersion),
        platform: row.platform,
        sessionIdHash: row.sessionIdHash,
        principalId: String(row.principalId ?? ''),
      };
    } catch (error) {
      // Null here is read by the delivery adapter as "this registration is no longer
      // authorized" and the notification is dropped as non-retryable. An undecryptable
      // token is not a revocation - it is a key-material fault - so it is logged loudly
      // rather than disappearing behind an authorization-shaped outcome.
      this.logger.error(
        `Mobile push token could not be decrypted for tenant=${input.tenantId} registration=${
          input.registrationId
        } keyVersion=${row.pushTokenKeyVersion ?? 'unset'}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  async revokeRegistration(input: { tenantId: string; registrationId: string }, now = new Date()) {
    await this.model.updateOne(
      {
        tenantId: required(input.tenantId, 'tenantId', 100),
        deviceIdHash: required(input.registrationId, 'registrationId', 100),
        enabled: true,
      },
      {
        $set: { enabled: false, revokedAt: now, updatedAt: now },
        $unset: { pushTokenCiphertext: '', pushTokenKeyVersion: '', allowedCameraIds: '' },
      },
    );
  }

  async revokeSessions(
    input: { tenantId: string; principalId: string; sessionIds: string[] },
    now = new Date(),
  ) {
    const sessionIdHashes = [
      ...new Set(
        input.sessionIds
          .map((value) => value.trim())
          .filter(Boolean)
          .map(hash),
      ),
    ];
    if (!sessionIdHashes.length) return { revoked: 0 };
    const result = await this.model.updateMany(
      {
        tenantId: required(input.tenantId, 'tenantId', 100),
        principalId: required(input.principalId, 'principalId', 256),
        sessionIdHash: { $in: sessionIdHashes },
        enabled: true,
      },
      {
        $set: { enabled: false, revokedAt: now, updatedAt: now },
        $unset: { pushTokenCiphertext: '', pushTokenKeyVersion: '', allowedCameraIds: '' },
      },
    );
    return { revoked: Number(result.modifiedCount ?? 0) };
  }
}

function alertEnrollmentFilter(tenantId: string, cameraId: string, now: Date) {
  return {
    tenantId: required(tenantId, 'tenantId', 100),
    enabled: true,
    expiresAt: { $gt: now },
    allowedCameraIds: required(cameraId, 'cameraId', 256),
  };
}

function exactTargetPrincipals(values: readonly string[]) {
  if (!Array.isArray(values) || values.length > MAX_TARGET_PRINCIPALS) {
    throw new BadRequestException('targetPrincipalIds is invalid');
  }
  const ids = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string' || !value || value.length > 256 || value !== value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) {
      throw new BadRequestException('targetPrincipalIds is invalid');
    }
    ids.add(value);
  }
  return ids;
}

function publicDevice(value: unknown) {
  const row =
    value && typeof value === 'object' && 'toObject' in value
      ? (value as { toObject(): Record<string, unknown> }).toObject()
      : (value as Record<string, unknown> | null);
  return {
    deviceId: typeof row?.deviceIdMasked === 'string' ? row.deviceIdMasked : 'device-***',
    platform: row?.platform,
    appVersion: row?.appVersion,
    osVersion: row?.osVersion,
    enabled: row?.enabled === true,
    lastSeenAt: row?.lastSeenAt,
    expiresAt: row?.expiresAt,
  };
}

function hash(value: string) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

function maskDeviceId(value: string) {
  return `${value.slice(0, 4)}***${value.slice(-4)}`;
}

function required(value: unknown, field: string, max: number) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized.length > max) throw new BadRequestException(`${field} is required`);
  return normalized;
}

function optional(value: unknown, max: number) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized ? normalized.slice(0, max) : undefined;
}

function unique(values: unknown, max: number) {
  if (!Array.isArray(values) || values.length > max) {
    throw new BadRequestException('allowedCameraIds is invalid');
  }
  return [...new Set(values.map((value) => required(value, 'cameraId', 256)))];
}

function boundedExpiry(value: string | undefined, now: Date) {
  const parsed = value ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= now.getTime()) {
    throw new BadRequestException('session is expired');
  }
  // A valid login enrolls the handset; delivery rechecks current IAM and revocation separately.
  return new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
}

function positiveEnv(name: string, fallback: number, maximum: number) {
  const parsed = Number(process.env[name] ?? fallback);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(maximum, Math.floor(parsed)) : fallback;
}

function pushEncryptionKey() {
  const encoded = resolveSecretEnvValue({
    fileKeys: ['MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_FILE'],
    valueKeys: ['MOBILE_PUSH_TOKEN_ENCRYPTION_KEY'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });
  if (!encoded) throw new BadRequestException('mobile push token encryption is not configured');
  const key = Buffer.from(encoded.trim(), 'base64');
  if (key.length !== 32)
    throw new BadRequestException('mobile push token encryption key is invalid');
  return key;
}

function encryptPushToken(value: string) {
  const key = pushEncryptionKey();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: [nonce, tag, encrypted].map((part) => part.toString('base64url')).join('.'),
    keyVersion: process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_VERSION?.trim() || 'v1',
  };
}

function decryptPushToken(value: string, keyVersion?: string) {
  const expectedVersion = process.env.MOBILE_PUSH_TOKEN_ENCRYPTION_KEY_VERSION?.trim() || 'v1';
  if ((keyVersion?.trim() || 'v1') !== expectedVersion)
    throw new Error('unsupported push token key version');
  const parts = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  if (parts.length !== 3 || parts[0].length !== 12 || parts[1].length !== 16)
    throw new Error('invalid push token ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', pushEncryptionKey(), parts[0]);
  decipher.setAuthTag(parts[1]);
  return Buffer.concat([decipher.update(parts[2]), decipher.final()]).toString('utf8');
}
