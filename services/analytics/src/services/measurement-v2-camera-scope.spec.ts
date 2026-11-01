import { MeasurementV2Service } from './measurement-v2.service';
import { projectionFixture } from './__fixtures__/measurement-config.fixture';

it('uses canonical registry in active/predecessor lookups and new episode identity even with identical source material', async () => {
  const findOne = jest.fn(() => ({ sort: jest.fn().mockReturnThis(), session: jest.fn().mockReturnThis(), lean: async () => null }));
  const create = jest.fn().mockResolvedValue(undefined);
  const service = new MeasurementV2Service({ model: () => ({ findOne, create }) } as never);
  const enqueue = jest.fn().mockResolvedValue(undefined);
  (service as any).enqueue = enqueue;
  const p = projectionFixture(), at = Date.parse(p.projectedAt);
  const rule = p.rules[0];
  const frame = { eventId: 'same-source-fact', occurredAt: p.projectedAt,
    observations: [{ measurementBindingId: 'queue', geometryId: 'geometry-a', objectClass: 'person', measurementKind: 'queue_depth', queueDepth: 12 }] };
  for (const registryId of ['registry-a', 'registry-b']) {
    await (service as any).evaluateEpisode('tenant-a', frame, { ...p, registryId, cameraId: 'shared-display-alias' }, rule, at, {});
    expect(findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', registryId, ruleId: rule.ruleId, active: true });
    expect(findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', registryId, ruleId: rule.ruleId, active: false });
  }
  const a = create.mock.calls[0][0][0], b = create.mock.calls[1][0][0];
  expect(a.episodeId).not.toBe(b.episodeId);
  expect(a).toMatchObject({ registryId: 'registry-a', ruleRevisionId: rule.ruleRevisionId, ruleHash: rule.ruleHash });
  expect(b).toMatchObject({ registryId: 'registry-b' });
  expect(enqueue.mock.calls.map(call => call[2])).toEqual(['registry-a', 'registry-b']);
});
