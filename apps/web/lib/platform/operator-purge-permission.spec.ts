import {
  LIFECYCLE_ACTION_PERMISSIONS,
  LIFECYCLE_ACTION_REFUSED_KEYS,
  actionCarriesIdempotencyKey,
  buildActionBody,
  canRunLifecycleAction,
  lifecycleActionAlwaysConfirms,
  lifecycleActionTakesReason,
  nextWriteAttempt,
  platformActionBodySchemas,
  reopenKeepsRequest,
} from '@/lib/platform/operator-portal';

describe('operator purge permission and confirmation', () => {
  const input = { idempotencyKey: 'purge-approval-1', reason: 'customer requested erasure', confirmSlug: 'acme-corp' };

  it('names purge separately from offboarding without changing other lifecycle permissions', () => {
    expect(LIFECYCLE_ACTION_PERMISSIONS).toEqual({
      approve: 'platform.tenants.approve',
      suspend: 'platform.tenants.suspend',
      reactivate: 'platform.tenants.suspend',
      retry: 'platform.operations.retry',
      delete: 'platform.tenants.delete',
      purge: 'platform.tenants.purge',
      'accept-verification': 'platform.tenants.verify',
    });
    expect(LIFECYCLE_ACTION_REFUSED_KEYS.purge).toBe('refusedPurge');
    expect(LIFECYCLE_ACTION_REFUSED_KEYS.purge).not.toBe(LIFECYCLE_ACTION_REFUSED_KEYS.delete);
  });

  it('continues to require the typed customer slug and a reason before every purge', () => {
    expect(lifecycleActionAlwaysConfirms('purge')).toBe(true);
    expect(lifecycleActionTakesReason('purge')).toBe(true);
    expect(lifecycleActionAlwaysConfirms('delete')).toBe(false);
    expect(platformActionBodySchemas.purge.safeParse(buildActionBody('purge', input)).success).toBe(true);
    for (const field of ['confirmSlug', 'reason', 'idempotencyKey'] as const) {
      expect(platformActionBodySchemas.purge.safeParse(buildActionBody('purge', { ...input, [field]: '' })).success).toBe(false);
    }
  });

  it('sends only confirmation and decision fields, keeping actor and grant provenance server-owned', () => {
    const supplied = { ...input, actorId: 'forged-operator', permission: 'platform.tenants.delete', explicitGrant: true };
    expect(buildActionBody('purge', supplied)).toEqual(input);
    expect(platformActionBodySchemas.purge.safeParse(supplied).success).toBe(false);
  });

  it('retains the idempotency key after an unknown outcome, including closing and reopening', () => {
    expect(actionCarriesIdempotencyKey('purge')).toBe(true);
    expect(nextWriteAttempt('unavailable')).toBe('sameRequest');
    expect(reopenKeepsRequest({ status: 'unavailable' })).toBe(true);
    expect(reopenKeepsRequest({ status: 'refused' })).toBe(false);
    expect(buildActionBody('purge', input)).toMatchObject({ idempotencyKey: input.idempotencyKey });
  });

  it('keeps purge on the deletion chain and requires offboarding before a live customer can be purged', () => {
    expect(canRunLifecycleAction('purge', 'DELETION_REQUESTED')).toBe(true);
    expect(canRunLifecycleAction('purge', 'FROZEN')).toBe(true);
    expect(canRunLifecycleAction('purge', 'ACTIVE')).toBe(false);
    expect(canRunLifecycleAction('delete', 'ACTIVE')).toBe(true);
  });
});
