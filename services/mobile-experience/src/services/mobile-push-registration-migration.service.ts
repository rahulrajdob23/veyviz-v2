import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createConnection, type Model } from 'mongoose';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import {
  MobilePushDeviceEntity,
  type MobilePushDeviceDocument,
} from '../models/mobile-push-device.model';

type PushRegistration = Record<string, unknown>;

export type PushRegistrationMigrationPlan = {
  rows: PushRegistration[];
  tenantProof: Record<string, { count: number; digest: string }>;
};

export type PushRegistrationAuthority = 'alerts' | 'mobile-experience';

export type PushRegistrationCutoverDecision = {
  authority: PushRegistrationAuthority;
  sourceRetained: true;
  switchEnabled: boolean;
  state: 'copy_proven' | 'target_authoritative';
};

/**
 * Explicit, opt-in migration from the historical Alerts collection. It copies
 * encrypted values as opaque bytes, records only keyed per-tenant readback
 * digests, and intentionally never deletes or switches the Alerts source.
 */
@Injectable()
export class MobilePushRegistrationMigrationService implements OnModuleInit {
  private readonly logger = new Logger(MobilePushRegistrationMigrationService.name);

  constructor(
    @InjectModel(MobilePushDeviceEntity.name)
    private readonly target: Model<MobilePushDeviceDocument>,
  ) {}

  async onModuleInit() {
    if (emptyOnly() && !enabled()) {
      throw new Error('empty push registration initialization requires explicit migration enablement');
    }
    // An enabled copy or requested target cutover is a bootstrap gate, not a
    // best-effort background task. Source outage, conflict, or failed readback
    // must keep the proven Alerts authority in place and stop this candidate.
    if (enabled()) await this.runOnce();
    if (requestedAuthority() === 'mobile-experience') {
      await this.assertTargetAuthorityReady();
    }
  }

  async runOnce() {
    const initializeEmpty = emptyOnly();
    if (initializeEmpty) {
      if (!enabled() || requestedAuthority() !== 'mobile-experience') {
        throw new Error('empty push registration initialization requires explicit target cutover');
      }
      const marker = await this.target.db.collection('_veyviz_migrations').findOne({
        migration: 'alerts-mobile-push-registration-v1',
      });
      if (marker) throw new Error('push registration initialization is not first use');
    }
    const source = createConnection(sourceUri(), { serverSelectionTimeoutMS: 10_000 });
    try {
      const key = initializeEmpty ? undefined : proofKey();
      await source.asPromise();
      const sourceRows = await source.collection('mobile_push_devices').find({}).toArray();
      const targetRows = await this.target.collection.find({}).toArray();
      const plan = initializeEmpty
        ? planEmptyPushRegistrationInitialization(sourceRows, targetRows)
        : planPushRegistrationMigration(sourceRows, targetRows, key!);

      // Conflict detection happens before any write. Matching rows are safe to
      // replay; a mismatch stops this run and retains the source unchanged.
      if (plan.rows.length) {
        await this.target.collection.bulkWrite(
          plan.rows.map((row) => ({
            updateOne: {
              filter: identity(row),
              update: { $setOnInsert: row },
              upsert: true,
            },
          })),
          { ordered: true },
        );
      }
      const readback = plan.rows.length
        ? await this.target.collection.find({ $or: plan.rows.map(identity) }).toArray()
        : [];
      // The release must exclude parallel bootstraps; public target writes stay
      // gated by the absent marker and qualified Alerts has no legacy writer.
      const proof = initializeEmpty
        ? planEmptyPushRegistrationInitialization(
            await source.collection('mobile_push_devices').find({}).toArray(),
            await this.target.collection.find({}).toArray(),
          ).tenantProof
        : verifyPushRegistrationReadback(plan.rows, readback, key!);
      if (JSON.stringify(plan.tenantProof) !== JSON.stringify(proof)) {
        throw new Error('push registration migration readback mismatch');
      }
      const cutover = resolvePushRegistrationCutover({
        requestedAuthority: requestedAuthority(),
        sourceAvailable: true,
        conflictFree: true,
        readbackProven: true,
        sourceRetained: true,
      });
      await this.target.db.collection('_veyviz_migrations').updateOne(
        { migration: 'alerts-mobile-push-registration-v1' },
        {
          $set: {
            migration: 'alerts-mobile-push-registration-v1',
            completedAt: new Date(),
            sourceRetained: cutover.sourceRetained,
            previousAuthority: 'alerts',
            currentAuthority: cutover.authority,
            switchEnabled: cutover.switchEnabled,
            state: cutover.state,
            tenantProof: plan.tenantProof,
          },
        },
        { upsert: true },
      );
      return { ...cutover, tenantProof: plan.tenantProof };
    } finally {
      await source.close();
    }
  }

  async assertTargetAuthorityReady() {
    if (requestedAuthority() !== 'mobile-experience') {
      throw new Error('legacy Alerts push registration authority remains active');
    }
    const marker = await this.target.db.collection('_veyviz_migrations').findOne({
      migration: 'alerts-mobile-push-registration-v1',
    });
    if (
      !marker ||
      marker.state !== 'target_authoritative' ||
      marker.currentAuthority !== 'mobile-experience' ||
      marker.previousAuthority !== 'alerts' ||
      marker.sourceRetained !== true ||
      marker.switchEnabled !== true ||
      !marker.tenantProof ||
      typeof marker.tenantProof !== 'object'
    ) {
      throw new Error('mobile push registration target authority is not proven');
    }
  }
}

export function planEmptyPushRegistrationInitialization(
  sourceRows: PushRegistration[],
  targetRows: PushRegistration[],
): PushRegistrationMigrationPlan {
  if (sourceRows.length || targetRows.length) {
    throw new Error('empty push registration initialization refuses existing registrations');
  }
  return { rows: [], tenantProof: {} };
}

export function resolvePushRegistrationCutover(input: {
  requestedAuthority: PushRegistrationAuthority;
  sourceAvailable: boolean;
  conflictFree: boolean;
  readbackProven: boolean;
  sourceRetained: boolean;
}): PushRegistrationCutoverDecision {
  if (!input.sourceAvailable) throw new Error('push registration migration source unavailable');
  if (!input.conflictFree) throw new Error('push registration migration conflict');
  if (!input.readbackProven) throw new Error('push registration migration readback mismatch');
  if (!input.sourceRetained) throw new Error('legacy Alerts rollback source must be retained');
  return input.requestedAuthority === 'mobile-experience'
    ? {
        authority: 'mobile-experience',
        sourceRetained: true,
        switchEnabled: true,
        state: 'target_authoritative',
      }
    : {
        authority: 'alerts',
        sourceRetained: true,
        switchEnabled: false,
        state: 'copy_proven',
      };
}

export function planPushRegistrationMigration(
  sourceRows: PushRegistration[],
  targetRows: PushRegistration[],
  key: Buffer,
): PushRegistrationMigrationPlan {
  if (key.length < 32) throw new Error('push registration migration proof key is invalid');
  const source = sourceRows.map(normalize);
  const target = new Map(
    targetRows.map((row) => {
      const normalized = normalize(row);
      return [identityKey(normalized), normalized] as const;
    }),
  );
  for (const row of source) {
    const existing = target.get(identityKey(row));
    if (existing && canonical(existing) !== canonical(row)) {
      throw new Error('push registration migration conflict');
    }
  }
  const byTenant = new Map<string, PushRegistration[]>();
  for (const row of source) {
    const tenantId = String(row.tenantId);
    byTenant.set(tenantId, [...(byTenant.get(tenantId) ?? []), row]);
  }
  const tenantProof = Object.fromEntries(
    [...byTenant.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([tenantId, rows]) => [
        tenantId,
        {
          count: rows.length,
          digest: `hmac-sha256:${createHmac('sha256', key)
            .update(rows.map(canonical).sort().join('\n'))
            .digest('hex')}`,
        },
      ]),
  );
  return { rows: source, tenantProof };
}

export function verifyPushRegistrationReadback(
  sourceRows: PushRegistration[],
  targetRows: PushRegistration[],
  key: Buffer,
) {
  const source = sourceRows.map(normalize);
  const target = new Map(
    targetRows.map((value) => {
      const row = normalize(value);
      return [identityKey(row), row] as const;
    }),
  );
  if (target.size !== source.length) {
    throw new Error('push registration migration readback count mismatch');
  }
  for (const row of source) {
    const copied = target.get(identityKey(row));
    if (!copied || canonical(copied) !== canonical(row)) {
      throw new Error('push registration migration readback mismatch');
    }
  }
  return planPushRegistrationMigration(source, targetRows, key).tenantProof;
}

function normalize(value: PushRegistration): PushRegistration {
  const string = (name: string, max = 512) => {
    const result = typeof value[name] === 'string' ? value[name].trim() : '';
    if (!result || result.length > max)
      throw new Error('push registration migration source row is invalid');
    return result;
  };
  const platform = string('platform', 16);
  if (platform !== 'android' && platform !== 'ios')
    throw new Error('push registration migration platform is invalid');
  const ciphertext = typeof value.pushTokenCiphertext === 'string' ? value.pushTokenCiphertext : '';
  if (!ciphertext) throw new Error('push registration migration source row is invalid');
  const row: PushRegistration = {
    tenantId: string('tenantId', 100),
    principalId: string('principalId', 256),
    deviceIdHash: string('deviceIdHash', 128),
    deviceIdMasked: string('deviceIdMasked', 256),
    platform,
    appVersion: string('appVersion', 40),
    pushTokenHash: string('pushTokenHash', 128),
    // No trim/decrypt/re-encrypt: source ciphertext is byte-for-byte retained.
    pushTokenCiphertext: ciphertext,
    pushTokenKeyVersion: string('pushTokenKeyVersion', 64),
    allowedCameraIds: cameras(value.allowedCameraIds),
    enabled: value.enabled === true,
    expiresAt: date(value.expiresAt),
    lastSeenAt: date(value.lastSeenAt),
  };
  if (typeof value.osVersion === 'string' && value.osVersion.trim())
    row.osVersion = value.osVersion.trim().slice(0, 80);
  if (typeof value.sessionIdHash === 'string' && value.sessionIdHash.trim())
    row.sessionIdHash = value.sessionIdHash.trim();
  if (value.revokedAt) row.revokedAt = date(value.revokedAt);
  return row;
}

function cameras(value: unknown) {
  if (!Array.isArray(value) || value.length > 2_000)
    throw new Error('push registration migration camera scope is invalid');
  return [
    ...new Set(value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)),
  ].sort();
}
function date(value: unknown) {
  const result = new Date(value as string);
  if (!Number.isFinite(result.getTime()))
    throw new Error('push registration migration date is invalid');
  return result;
}
function identity(row: PushRegistration) {
  return { tenantId: row.tenantId, principalId: row.principalId, deviceIdHash: row.deviceIdHash };
}
function identityKey(row: PushRegistration) {
  return `${row.tenantId}\u0000${row.principalId}\u0000${row.deviceIdHash}`;
}
function canonical(row: PushRegistration) {
  return JSON.stringify({
    ...row,
    expiresAt: date(row.expiresAt).toISOString(),
    lastSeenAt: date(row.lastSeenAt).toISOString(),
    ...(row.revokedAt ? { revokedAt: date(row.revokedAt).toISOString() } : {}),
  });
}
function enabled() {
  return process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED?.trim().toLowerCase() === 'true';
}
function emptyOnly() {
  return process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_EMPTY_ONLY?.trim().toLowerCase() === 'true';
}
function requestedAuthority(): PushRegistrationAuthority {
  const value = process.env.MOBILE_PUSH_REGISTRATION_AUTHORITY?.trim().toLowerCase() || 'alerts';
  if (value !== 'alerts' && value !== 'mobile-experience') {
    throw new Error('mobile push registration authority is invalid');
  }
  return value;
}
function sourceUri() {
  const value = resolveSecretEnvValue({
    fileKeys: ['MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI_FILE'],
    valueKeys: ['MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  if (!value?.trim())
    throw new Error('mobile push registration migration source is not configured');
  return value.trim();
}
function proofKey() {
  const value = resolveSecretEnvValue({
    fileKeys: ['MOBILE_PUSH_REGISTRATION_MIGRATION_PROOF_KEY_FILE'],
    valueKeys: ['MOBILE_PUSH_REGISTRATION_MIGRATION_PROOF_KEY'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  const key = value ? Buffer.from(value.trim(), 'base64') : Buffer.alloc(0);
  if (key.length < 32)
    throw new Error('mobile push registration migration proof key is not configured');
  return key;
}
