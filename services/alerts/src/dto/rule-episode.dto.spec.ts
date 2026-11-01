import { AlertsDomainService } from '../domains/alerts/alerts.service';
import { RuleEpisodeOpenSchema, RuleEpisodeObserveSchema, RuleEpisodeCloseSchema, ruleEpisodeHash, ruleEpisodeEventId } from './rule-episode.dto';

describe('canonical rule episode request boundary', () => {
  const identity = { tenantId: 'tenant-a', ruleId: 'rule-a', episodeId: 'episode-a' };
  const input = { ...identity, ruleRevisionId: 'revision-a', ruleHash: 'hash-a', registryId: 'registry-a',
    cameraId: 'local-a', siteId: 'site-a', calibrationVersion: 1, geometryId: 'geometry-a',
    geometryRevisionId: 'geometry-revision-a', geometryHash: 'geometry-hash-a', alertTypeKey: 'crowd',
    openedAt: '2026-10-02T01:00:00Z', sourceEventId: 'source-a', measurementBindingIds: ['binding-a'],
    measuredEvidence: { occupancy: 5, nested: { count: 2, complete: true } } };
  const originalEnv = { ...process.env };
  afterEach(() => { process.env = { ...originalEnv }; });

  it('accepts optional canonical camera on observe/close while preserving legacy hashes and event identities', () => {
    const observation = { ...identity, sourceEventId: 'source-b', occurredAt: '2026-10-02T01:01:00.000Z', measuredEvidence: {} };
    expect(RuleEpisodeObserveSchema.parse(observation)).toEqual(observation);
    expect(RuleEpisodeObserveSchema.parse({ ...observation, registryId: 'registry-a' }).registryId).toBe('registry-a');
    expect(RuleEpisodeCloseSchema.parse({ ...identity, closedAt: observation.occurredAt, reason: 'condition_cleared', registryId: 'registry-a' }).registryId).toBe('registry-a');
    expect(ruleEpisodeEventId(identity, 'open')).toBe(`rule-episode:${ruleEpisodeHash(['tenant-a', 'rule-a', 'episode-a', 'open', null])}`);
    expect(ruleEpisodeEventId({ ...identity, registryId: 'registry-a' }, 'open')).toBe(ruleEpisodeEventId(identity, 'open'));
    expect(ruleEpisodeEventId({ ...identity, episodeId: 'ep-camera-same', registryId: 'registry-a' }, 'open')).not.toBe(ruleEpisodeEventId({ ...identity, episodeId: 'ep-camera-same', registryId: 'registry-b' }, 'open'));
    expect(ruleEpisodeHash(RuleEpisodeObserveSchema.parse(observation))).toBe(ruleEpisodeHash(observation));
  });

  it('hashes parsed canonical facts independently of object key order and ISO timezone spelling', () => {
    const first = RuleEpisodeOpenSchema.parse(input);
    const second = RuleEpisodeOpenSchema.parse({ ...input, openedAt: '2026-10-02T02:00:00+01:00',
      measuredEvidence: { nested: { complete: true, count: 2 }, occupancy: 5 } });
    expect(ruleEpisodeHash(first)).toBe(ruleEpisodeHash(second));
    expect(ruleEpisodeHash(first)).not.toBe(ruleEpisodeHash({ ...second, measuredEvidence: { occupancy: 6 } }));
  });

  it('rejects unbounded/non-JSON evidence, ambiguous binding IDs and unapproved fields', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 14; i++) deep = { child: deep };
    for (const invalid of [
      { ...input, measuredEvidence: { value: Number.NaN } },
      { ...input, measuredEvidence: { value: new Date() } },
      { ...input, measuredEvidence: { value: 'x'.repeat(8193) } },
      { ...input, measuredEvidence: { value: Array.from({ length: 257 }, () => 1) } },
      { ...input, measuredEvidence: { deep } },
      { ...input, measuredEvidence: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`key${i}`, 'x'.repeat(8000)])) },
      { ...input, measurementBindingIds: ['binding-a', 'binding-a'] },
      { ...input, severityOverride: 'unknown' },
      { ...input, calibrationVersion: 0 },
      { ...input, lifecycle: 'rule_episode' },
    ]) expect(RuleEpisodeOpenSchema.safeParse(invalid).success).toBe(false);
    expect(RuleEpisodeCloseSchema.safeParse({ ...identity, closedAt: input.openedAt, reason: 'evidence_lost' }).success).toBe(false);
    expect(RuleEpisodeObserveSchema.safeParse({ ...identity, occurredAt: input.openedAt, measuredEvidence: {} }).success).toBe(false);
  });

  it('authenticates before parsing and forwards only frozen facts without transport credentials', () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const openRuleEpisode = jest.fn(() => ({ data: {} }));
    const service = new AlertsDomainService({ openRuleEpisode } as never, {} as never,
      {} as never, {} as never, {} as never);
    expect(() => service.openRuleEpisode({ ...input, internalToken: 'wrong' })).toThrow(/invalid internal token/);
    expect(() => service.openRuleEpisode({ ...input, internalToken: 'test-internal-token', unexpected: true })).toThrow(/Invalid canonical/);
    service.openRuleEpisode({ ...input, internalToken: 'test-internal-token' });
    expect(openRuleEpisode).toHaveBeenCalledTimes(1);
    expect(openRuleEpisode).toHaveBeenCalledWith(RuleEpisodeOpenSchema.parse(input));
  });
});
