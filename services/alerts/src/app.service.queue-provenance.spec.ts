import { AppService } from './app.service';
import { alertIncidentDetectionFacts } from './services/alerts-incident-changes.service';
import { of } from 'rxjs';
import { queueIncidentDetectionFacts } from './queue-provenance';

const alert = { id: 'source-1', tenantId: 'tenant-a', incidentId: 'incident-1', cameraId: 'camera-a',
  type: 'open_checkout', severity: 'high', ts: 20_000 };

it('projects historical queue markers but never replaces explicit unknown owner proof with ingest claims', () => {
  const payload = { aiRule: { thresholdType: 'ai_rule_queue_threshold', ruleId: 'queue-rule', metrics: { queueDepth: 6 } } };
  const original = alertIncidentDetectionFacts(alert, alert.id);
  expect(original).not.toHaveProperty('queueProvenance');
  expect(queueIncidentDetectionFacts({ ...alert, payload }, original)).toMatchObject({
    sourceEventId: alert.id, incidentId: alert.incidentId,
    queueProvenance: { classification: 'verified_queue', evidenceSource: 'legacy_marker', value: 6 },
  });
  expect(queueIncidentDetectionFacts({ ...alert, payload,
    queueProvenance: { version: 1, classification: 'unknown', reason: 'external_classification_unverified' },
  }, original)).toMatchObject({ queueProvenance: { classification: 'unknown', reason: 'external_classification_unverified' } });
});

it('commits a lifecycle correction with its original source and opening time in the incident transaction', async () => {
  const session = {};
  const updateOne = jest.fn(() => ({ exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }) }));
  const appendInSession = jest.fn().mockResolvedValue({ revision: 2 });
  const owner = Object.assign(Object.create(AppService.prototype), {
    alertModel: { updateOne }, incidentChanges: { appendInSession },
  });
  await owner.commitIncidentStatus(alert, 'closed', session, 10_000);
  expect(updateOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', incidentId: 'incident-1', id: alert.id },
    { $set: { incidentStatus: 'closed', incidentFirstSeenAt: 10_000 } }, { session });
  expect(appendInSession).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a',
    sourceEventId: alert.id, operation: 'correct', before: expect.objectContaining({ occurredAt: 20_000 }),
    after: expect.objectContaining({ sourceEventId: alert.id, incidentId: 'incident-1', occurredAt: 20_000 }),
    queueOperation: 'incident_status',
    queueAfter: expect.objectContaining({ sourceEventId: alert.id, incidentId: 'incident-1', occurredAt: 20_000,
      status: 'closed', incidentFirstSeenAt: 10_000 }),
  }), session);
});

it('refuses ambiguous registry mapping while preserving an unrelated authorized direct alert camera', async () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-fixture-token';
  try {
    const camera = { id: 'camera-a', tenantId: 'tenant-a', cameraId: 'video-a', agentId: 'floor-a', siteId: 'site-a' };
    const send = jest.fn().mockReturnValue(of({ items: [camera, { ...camera }] }));
    const owner = Object.assign(Object.create(AppService.prototype), { topologyClient: { send } });
    await expect(owner.resolveTopologyCameraDoc('tenant-a', { cameraId: 'camera-a', type: 'fire' }, {}))
      .rejects.toThrow('ambiguous');
    send.mockReturnValueOnce(of({ items: [camera, { ...camera, tenantId: 'tenant-b' }] }));
    await expect(owner.resolveTopologyCameraDoc('tenant-a', { cameraId: 'camera-a', type: 'fire' }, {}))
      .resolves.toMatchObject({ id: 'camera-a', tenantId: 'tenant-a', cameraId: 'video-a' });
  } finally {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  }
});
