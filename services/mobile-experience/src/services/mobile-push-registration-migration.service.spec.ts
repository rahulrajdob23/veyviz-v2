import {
  MobilePushRegistrationMigrationService,
  planEmptyPushRegistrationInitialization,
  planPushRegistrationMigration,
  resolvePushRegistrationCutover,
  verifyPushRegistrationReadback,
} from './mobile-push-registration-migration.service';
import { createConnection } from 'mongoose';

jest.mock('mongoose', () => ({
  ...jest.requireActual('mongoose'),
  createConnection: jest.fn(),
}));

const key = Buffer.alloc(32, 17);
const row = {
  tenantId: 'tenant-a',
  principalId: 'principal-a',
  deviceIdHash: 'sha256:device',
  deviceIdMasked: 'devi***vice',
  platform: 'android',
  appVersion: '1.0.0',
  pushTokenHash: 'sha256:token',
  pushTokenCiphertext: 'opaque.ciphertext.bytes',
  pushTokenKeyVersion: 'v1',
  allowedCameraIds: ['camera-a'],
  enabled: true,
  expiresAt: new Date('2026-07-17T02:00:00.000Z'),
  lastSeenAt: new Date('2026-07-17T01:00:00.000Z'),
};

describe('planPushRegistrationMigration', () => {
  it('copies ciphertext unchanged and produces a keyed tenant count/readback digest', () => {
    const plan = planPushRegistrationMigration([row], [], key);
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0].pushTokenCiphertext).toBe(row.pushTokenCiphertext);
    expect(plan.tenantProof).toEqual({
      'tenant-a': { count: 1, digest: expect.stringMatching(/^hmac-sha256:[a-f0-9]{64}$/) },
    });
    expect(JSON.stringify(plan.tenantProof)).not.toContain(row.pushTokenCiphertext);
    expect(planPushRegistrationMigration([row], plan.rows, key).tenantProof).toEqual(
      plan.tenantProof,
    );
  });

  it('stops before a write plan when an existing owner row conflicts', () => {
    expect(() =>
      planPushRegistrationMigration(
        [row],
        [{ ...row, pushTokenCiphertext: 'other-ciphertext' }],
        key,
      ),
    ).toThrow('push registration migration conflict');
  });

  it('requires exact source-keyed readback before recording the switch proof', () => {
    expect(() => verifyPushRegistrationReadback([row], [], key)).toThrow(
      'push registration migration readback count mismatch',
    );
    expect(verifyPushRegistrationReadback([row], [{ ...row }], key)).toEqual(
      planPushRegistrationMigration([row], [], key).tenantProof,
    );
  });
});

describe('push registration authority cutover', () => {
  const proven = {
    sourceAvailable: true,
    conflictFree: true,
    readbackProven: true,
    sourceRetained: true,
  };

  it.each([
    ['source outage', { sourceAvailable: false }, 'source unavailable'],
    ['source conflict', { conflictFree: false }, 'migration conflict'],
    ['failed readback', { readbackProven: false }, 'readback mismatch'],
  ])('fails closed on %s before switching authority', (_name, override, message) => {
    expect(() =>
      resolvePushRegistrationCutover({
        ...proven,
        ...override,
        requestedAuthority: 'mobile-experience',
      }),
    ).toThrow(message);
  });

  it('requires an explicit proven switch and preserves exact rollback parity', () => {
    expect(
      resolvePushRegistrationCutover({ ...proven, requestedAuthority: 'alerts' }),
    ).toEqual({
      authority: 'alerts',
      sourceRetained: true,
      switchEnabled: false,
      state: 'copy_proven',
    });
    expect(
      resolvePushRegistrationCutover({ ...proven, requestedAuthority: 'mobile-experience' }),
    ).toEqual({
      authority: 'mobile-experience',
      sourceRetained: true,
      switchEnabled: true,
      state: 'target_authoritative',
    });
    expect(
      resolvePushRegistrationCutover({ ...proven, requestedAuthority: 'alerts' }),
    ).toEqual({
      authority: 'alerts',
      sourceRetained: true,
      switchEnabled: false,
      state: 'copy_proven',
    });
  });
});

describe('empty-only first-use initialization', () => {
  const envKeys = [
    'MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED',
    'MOBILE_PUSH_REGISTRATION_MIGRATION_EMPTY_ONLY',
    'MOBILE_PUSH_REGISTRATION_AUTHORITY',
    'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI',
    'MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI_FILE',
    'MOBILE_PUSH_REGISTRATION_MIGRATION_PROOF_KEY',
    'MOBILE_PUSH_REGISTRATION_MIGRATION_PROOF_KEY_FILE',
  ];
  let previous: Array<string | undefined>;
  beforeEach(() => {
    previous = envKeys.map((key) => process.env[key]);
    envKeys.forEach((key) => delete process.env[key]);
    process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED = 'true';
    process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_EMPTY_ONLY = 'true';
    process.env.MOBILE_PUSH_REGISTRATION_AUTHORITY = 'mobile-experience';
    process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_SOURCE_URI = 'mongodb://source.invalid/alerts';
    jest.mocked(createConnection).mockReset();
  });
  afterEach(() => {
    envKeys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  });

  function fixture(sourceRows: unknown[][] = [[], []], targetRows: unknown[][] = [[], []]) {
    const sourceRead = jest.fn();
    const targetRead = jest.fn();
    sourceRows.forEach((rows) => sourceRead.mockResolvedValueOnce(rows));
    targetRows.forEach((rows) => targetRead.mockResolvedValueOnce(rows));
    const source = {
      asPromise: jest.fn().mockResolvedValue(undefined),
      collection: jest.fn().mockReturnValue({ find: jest.fn(() => ({ toArray: sourceRead })) }),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const marker = { findOne: jest.fn().mockResolvedValue(null), updateOne: jest.fn().mockResolvedValue({}) };
    const target = {
      collection: { find: jest.fn(() => ({ toArray: targetRead })), bulkWrite: jest.fn() },
      db: { collection: jest.fn().mockReturnValue(marker) },
    };
    jest.mocked(createConnection).mockReturnValue(source as never);
    return { service: new MobilePushRegistrationMigrationService(target as never), source, target, marker, sourceRead, targetRead };
  }

  it('uses canonical cutover and marker only after both empty readbacks, with no copy or proof secret', async () => {
    const f = fixture();
    await expect(f.service.runOnce()).resolves.toEqual({
      authority: 'mobile-experience', sourceRetained: true, switchEnabled: true,
      state: 'target_authoritative', tenantProof: {},
    });
    expect(f.sourceRead).toHaveBeenCalledTimes(2);
    expect(f.targetRead).toHaveBeenCalledTimes(2);
    expect(f.target.collection.bulkWrite).not.toHaveBeenCalled();
    expect(f.marker.updateOne).toHaveBeenCalledTimes(1);
    expect(f.marker.updateOne).toHaveBeenCalledWith(
      { migration: 'alerts-mobile-push-registration-v1' },
      { $set: expect.objectContaining({ previousAuthority: 'alerts', currentAuthority: 'mobile-experience',
        state: 'target_authoritative', sourceRetained: true, switchEnabled: true, tenantProof: {} }) },
      { upsert: true },
    );
    expect(f.source.close).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['source initial', [[row]], [[]]],
    ['target initial', [[]], [[row]]],
    ['source readback', [[], [row]], [[], []]],
    ['target readback', [[], []], [[], [row]]],
  ])('refuses any %s row before any write', async (_name, sourceRows, targetRows) => {
    const f = fixture(sourceRows as unknown[][], targetRows as unknown[][]);
    await expect(f.service.runOnce()).rejects.toThrow('refuses existing registrations');
    expect(f.target.collection.bulkWrite).not.toHaveBeenCalled();
    expect(f.marker.updateOne).not.toHaveBeenCalled();
    expect(f.source.close).toHaveBeenCalledTimes(1);
  });

  it('refuses an existing marker before connecting or writing', async () => {
    const f = fixture();
    f.marker.findOne.mockResolvedValue({ state: 'copy_proven' } as never);
    await expect(f.service.runOnce()).rejects.toThrow('not first use');
    expect(createConnection).not.toHaveBeenCalled();
    expect(f.marker.updateOne).not.toHaveBeenCalled();
  });

  it.each(['MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED', 'MOBILE_PUSH_REGISTRATION_AUTHORITY'])(
    'requires explicit %s before connecting or writing', async (name) => {
      const f = fixture();
      delete process.env[name];
      await expect(f.service.runOnce()).rejects.toThrow('requires explicit target cutover');
      expect(createConnection).not.toHaveBeenCalled();
      expect(f.marker.updateOne).not.toHaveBeenCalled();
    },
  );

  it('fails bootstrap when empty-only is requested without migration enablement', async () => {
    const f = fixture();
    delete process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_ENABLED;
    await expect(f.service.onModuleInit()).rejects.toThrow('requires explicit migration enablement');
    expect(createConnection).not.toHaveBeenCalled();
  });

  it('does not normalize or accept malformed existing rows as empty', () => {
    expect(() => planEmptyPushRegistrationInitialization([{}], [])).toThrow('refuses existing registrations');
    expect(() => planEmptyPushRegistrationInitialization([], [{}])).toThrow('refuses existing registrations');
  });

  it('preserves explicitly enabled ordinary copy and keyed readback when empty-only is off', async () => {
    delete process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_EMPTY_ONLY;
    process.env.MOBILE_PUSH_REGISTRATION_MIGRATION_PROOF_KEY = key.toString('base64');
    const f = fixture([[row]], [[], [row]]);
    await expect(f.service.runOnce()).resolves.toEqual(expect.objectContaining({
      state: 'target_authoritative', tenantProof: planPushRegistrationMigration([row], [], key).tenantProof,
    }));
    expect(f.target.collection.bulkWrite).toHaveBeenCalledTimes(1);
    expect(f.marker.findOne).not.toHaveBeenCalled();
    expect(f.marker.updateOne).toHaveBeenCalledTimes(1);
  });
});
