import { AlertsIncidentChangesService } from './services/alerts-incident-changes.service';
import { queueIncidentDetectionFacts } from './queue-provenance';

const original = { sourceEventId: 'source-1', incidentId: 'incident-1', occurredAt: 20_000,
  cameraId: 'camera-a', type: 'open_checkout', severity: 'high' };
const queueBefore = queueIncidentDetectionFacts({ type: original.type,
  queueProvenance: { version: 1, classification: 'unknown', reason: 'source_classification_unverified' },
  incidentStatus: 'active', incidentFirstSeenAt: 10_000,
}, original);

it('journals one versioned incident-status fact without changing original v2 detection facts', async () => {
  const rows: any[] = [];
  const owner = new AlertsIncidentChangesService({ create: jest.fn(async (events: any[]) => {
    rows.push(...events); return events.map(row => ({ toObject: () => row }));
  }) } as never, { findOneAndUpdate: () => ({ lean: () => ({ exec: async () => ({ revision: 2 }) }) }) } as never, {} as never);
  const session = {};
  await owner.appendInSession({ tenantId: 'tenant-a', sourceEventId: original.sourceEventId, operation: 'correct',
    before: original, after: original, queueOperation: 'incident_status', queueBefore,
    queueAfter: { ...queueBefore, status: 'closed' },
  }, session as never);
  expect(rows[0]).toMatchObject({ revision: 2, before: original, after: original,
    queueContractVersion: 'alerts.incidents.queue.v1', queueOperation: 'incident_status',
    queueAfter: { status: 'closed', incidentFirstSeenAt: 10_000 },
  });
  expect(rows[0].before).toEqual(original);
  expect(rows[0].after).toEqual(original);
});

it('keeps original v2 history certification exact while the separate queue lifecycle advances', async () => {
  const changes = [{ revision: 1, sourceEventId: original.sourceEventId, before: null, after: original },
    { revision: 2, sourceEventId: original.sourceEventId, before: original, after: original,
      queueContractVersion: 'alerts.incidents.queue.v1', queueBefore, queueAfter: { ...queueBefore, status: 'closed' } }];
  const query: any = { sort: () => query, session: () => query, lean: () => query,
    cursor: async function* () { yield* changes; } };
  const owner = new AlertsIncidentChangesService({ find: () => query } as never, {} as never, {} as never);
  const cursor = { historyCheckpointId: '00000000-0000-4000-8000-000000000001', historyVerifiedFrom: new Date(0),
    historyRetentionFloor: new Date(0), historyValid: true };
  await expect((owner as any).certifyHistoryInSession('tenant-a', cursor, 2, new Date(30_000).toISOString(), {},
    [original], 1, 1, 0)).resolves.toMatchObject({ valid: true, throughRevision: 2,
      sourceContractVersion: 'alerts.incidents.changes.page.v2' });
});

it('refuses queue facts that alter their original detection identity or time', async () => {
  const owner = new AlertsIncidentChangesService({} as never, {} as never, {} as never);
  await expect(owner.appendInSession({ tenantId: 'tenant-a', sourceEventId: original.sourceEventId,
    operation: 'correct', before: original, after: original, queueOperation: 'incident_status', queueBefore,
    queueAfter: { ...queueBefore, status: 'closed', occurredAt: 25_000 },
  }, {} as never)).rejects.toThrow('conflict');
});
