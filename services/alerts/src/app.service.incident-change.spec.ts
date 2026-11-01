import { AppService } from './app.service';

it('writes the v2 creation change and incident link with the same Mongo session', async () => {
  const session = {};
  const updateOne = jest.fn(() => ({
    exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
  }));
  const appendLegacy = jest.fn(async (_input: unknown, _session: unknown) => ({
    event: { revision: 8 },
  }));
  const appendChange = jest.fn(async () => ({ eventId: 'mutation-1' }));
  const service = Object.create(AppService.prototype) as AppService;
  (service as any).alertModel = { updateOne };
  (service as any).incidentJournal = { appendInSession: appendLegacy };
  (service as any).incidentChanges = { appendInSession: appendChange };

  await (service as any).storeAlertIncidentLink(
    {
      tenantId: 'tenant-a',
      dedupeKey: 'dedupe-1',
      cameraId: 'cam-1',
      siteId: 'site-a',
      floorId: 'floor-1',
      floorName: 'Ground',
      zoneId: 'zone-1',
      zoneName: 'Entry',
      ts: 1_000,
      type: 'queue',
      category: 'people',
      severity: 'high',
    },
    'detection-1',
    'incident-1',
    true,
    session,
  );

  expect(appendChange).toHaveBeenCalledWith(
    {
      tenantId: 'tenant-a',
      sourceEventId: 'detection-1',
      operation: 'create',
      before: null,
      queueOperation: 'detection',
      queueBefore: null,
      queueAfter: expect.objectContaining({ sourceEventId: 'detection-1', incidentId: 'incident-1',
        queueProvenance: { version: 1, classification: 'unknown', reason: 'queue_provenance_unavailable' } }),
      after: {
        sourceEventId: 'detection-1',
        incidentId: 'incident-1',
        occurredAt: 1_000,
        cameraId: 'cam-1',
        siteId: 'site-a',
        floorId: 'floor-1',
        floorName: 'Ground',
        zoneId: 'zone-1',
        zoneName: 'Entry',
        type: 'queue',
        category: 'people',
        severity: 'high',
      },
    },
    session,
  );
  expect(updateOne).toHaveBeenCalledWith(
    { tenantId: 'tenant-a', dedupeKey: 'dedupe-1' },
    expect.objectContaining({
      $set: expect.objectContaining({ incidentId: 'incident-1' }),
    }),
    { session },
  );
  expect(appendLegacy.mock.calls[0][1]).toBe(session);
});

it('does not append another v2 event when retrying an already-linked alert', async () => {
  const session = {};
  const appendChange = jest.fn();
  const service = Object.create(AppService.prototype) as AppService;
  (service as any).alertModel = {
    updateOne: () => ({
      exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    }),
  };
  (service as any).incidentJournal = {
    appendInSession: jest.fn(async () => ({
      event: { revision: 8 },
    })),
  };
  (service as any).incidentChanges = { appendInSession: appendChange };

  await (service as any).storeAlertIncidentLink(
    {
      tenantId: 'tenant-a',
      dedupeKey: 'dedupe-1',
      incidentId: 'incident-1',
      cameraId: 'cam-1',
      ts: 1_000,
      type: 'queue',
      severity: 'high',
    },
    'detection-1',
    'incident-1',
    true,
    session,
  );

  expect(appendChange).not.toHaveBeenCalled();
});
