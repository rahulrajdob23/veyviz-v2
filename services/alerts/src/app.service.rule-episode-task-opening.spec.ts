import { AppService } from './app.service';
import { RuleEpisodeOpenSchema, ruleEpisodeEventId, ruleEpisodeHash } from './dto/rule-episode.dto';

it('validates the stored canonical opening and its incident before issuing a task reference', async () => {
  const source = RuleEpisodeOpenSchema.parse({ tenantId: 'tenant-a', registryId: 'camera-a', ruleId: 'rule-a',
    episodeId: 'episode-a', cameraId: 'display-a', siteId: 'site-a', ruleRevisionId: 'revision-a',
    ruleHash: 'hash-a', calibrationVersion: 1, geometryId: 'geometry-a', geometryRevisionId: 'geometry-revision',
    geometryHash: 'geometry-hash', alertTypeKey: 'fixture', openedAt: '2026-11-04T02:00:00.000Z',
    sourceEventId: 'source-a', measurementBindingIds: ['count'], measuredEvidence: { occupancy: 10 } });
  const hash = ruleEpisodeHash(source), session = {};
  const opening = { id: ruleEpisodeEventId(source, 'open'), incidentId: 'incident-a', cameraId: source.registryId,
    siteId: source.siteId, ts: Date.parse(source.openedAt), ruleEpisodeSourceEventId: source.sourceEventId,
    ruleEpisodePayloadHash: hash, payload: { aiRule: { ...source, eventId: source.sourceEventId,
      ruleVersion: source.ruleRevisionId, metrics: source.measuredEvidence } } };
  const incident = { cameraId: source.registryId, registryId: source.registryId, ruleEpisodeOpenHash: hash };
  const query = (result: unknown) => ({ limit() { return this; }, session(value: unknown) { expect(value).toBe(session); return this; },
    lean() { return this; }, exec: async () => result });
  const owner = Object.assign(Object.create(AppService.prototype), {
    alertModel: { db: { startSession() {} }, find: () => query([opening]) },
    incidentModel: { findOne: () => query(incident) }, incidentJournal: {}, incidentChanges: {},
  }) as AppService;
  const input = { tenantId: source.tenantId, ruleId: source.ruleId, episodeId: source.episodeId,
    registryId: source.registryId, incidentId: 'incident-a' };
  await expect(owner.verifiedRuleEpisodeTaskOpening(input, session as never)).resolves.toMatchObject({
    incidentId: 'incident-a', sourceEventId: source.sourceEventId, openingHash: hash });
  await expect(owner.verifiedRuleEpisodeTaskOpening({ ...input, incidentId: 'other' }, session as never))
    .rejects.toThrow('Canonical rule episode incident does not match');
  opening.ruleEpisodePayloadHash = 'wrong';
  await expect(owner.verifiedRuleEpisodeTaskOpening(input, session as never)).rejects.toThrow('provenance conflicts');
});
