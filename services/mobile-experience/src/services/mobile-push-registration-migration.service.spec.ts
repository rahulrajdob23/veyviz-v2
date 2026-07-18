import {
  planPushRegistrationMigration,
  resolvePushRegistrationCutover,
  verifyPushRegistrationReadback,
} from './mobile-push-registration-migration.service';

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
