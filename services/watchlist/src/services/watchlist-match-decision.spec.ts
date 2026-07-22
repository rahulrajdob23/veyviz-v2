import { decideWatchlistMatch, resolveWatchlistPolicy } from './watchlist-match-decision';

const at = '2026-07-21T00:00:00.000Z';

describe('watchlist closure decision and policy matrix', () => {
  it.each([
    ['inherit', 1],
    ['add', 2],
    ['replace', 1],
    ['mute', 0],
  ] as const)('resolves %s precedence', (mode, count) => {
    const result = resolveWatchlistPolicy({
      tenantId: 'tenant-a',
      watchlistPersonId: 'person-1',
      policyRevision: '7',
      mode,
      notificationsEnabled: true,
      globalNotifications: { email: ['global@example.com'] },
      personNotifications: { email: ['person@example.com'] },
      resolvedAt: at,
    });
    expect(result.recipients).toHaveLength(count);
    expect(result.recipients.every((entry) => entry.recipientId.startsWith('recipient:'))).toBe(
      true,
    );
    expect(new Set(result.recipients.map((entry) => entry.recipientId)).size).toBe(count);
    expect(JSON.stringify(result)).not.toContain('global@example.com');
    expect(
      result.recipients.every((entry) => !entry.maskedDestination.includes('person@example.com')),
    ).toBe(true);
  });

  it('disables all recipients regardless of precedence', () => {
    expect(
      resolveWatchlistPolicy({
        tenantId: 'tenant-a',
        watchlistPersonId: 'p',
        policyRevision: '1',
        mode: 'add',
        notificationsEnabled: false,
        globalNotifications: { email: ['a@x.test'] },
        personNotifications: { email: ['b@x.test'] },
        resolvedAt: at,
      }).recipients,
    ).toEqual([]);
  });

  it('rejects 0.413 below historical 0.60 and preserves evidence', () => {
    expect(
      decideWatchlistMatch({
        tenantId: 'tenant-a',
        alertId: 'a1',
        watchlistPersonId: 'p1',
        score: 0.413,
        threshold: 0.6,
        thresholdRevision: 'person:p1:2026-07-21',
        decidedAt: at,
      }),
    ).toMatchObject({ decision: 'below_threshold', score: 0.413, appliedThreshold: 0.6 });
  });

  it.each([
    [0, 0, 'accepted'],
    [0.6, 0.6, 'accepted'],
    [1, 1, 'accepted'],
    [0.599999, 0.6, 'below_threshold'],
  ] as const)('decides normalized score %s against threshold %s', (score, threshold, decision) => {
    expect(
      decideWatchlistMatch({
        tenantId: 'tenant-a',
        alertId: `alert-${score}`,
        watchlistPersonId: 'p1',
        score,
        threshold,
        thresholdRevision: 'revision-1',
        decidedAt: at,
      }).decision,
    ).toBe(decision);
  });

  it('is indeterminate without historical threshold and rejects non-normalized scores', () => {
    expect(
      decideWatchlistMatch({
        tenantId: 'tenant-a',
        alertId: 'a1',
        watchlistPersonId: 'p1',
        score: 0.8,
        decidedAt: at,
      }),
    ).toMatchObject({ decision: 'indeterminate', reasonCode: 'historical_threshold_unavailable' });
    expect(() =>
      decideWatchlistMatch({
        tenantId: 'tenant-a',
        alertId: 'a1',
        watchlistPersonId: 'p1',
        score: 41.3,
        threshold: 0.6,
        thresholdRevision: '1',
        decidedAt: at,
      }),
    ).toThrow('watchlist_score_not_normalized');
  });

  it('binds recipient identities to the requested tenant', () => {
    const result = resolveWatchlistPolicy({
      tenantId: 'tenant-b',
      watchlistPersonId: 'p',
      policyRevision: '1',
      notificationsEnabled: true,
      globalNotifications: { whatsapp: ['+919999000000'] },
      resolvedAt: at,
    });
    expect(JSON.stringify(result)).not.toContain('+919999000000');
    const otherTenant = resolveWatchlistPolicy({
      tenantId: 'tenant-a',
      watchlistPersonId: 'p',
      policyRevision: '1',
      notificationsEnabled: true,
      globalNotifications: { whatsapp: ['+919999000000'] },
      resolvedAt: at,
    });
    expect(result.recipients[0].recipientId).not.toBe(otherTenant.recipients[0].recipientId);
  });
});
