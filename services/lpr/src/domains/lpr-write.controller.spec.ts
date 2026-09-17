import 'reflect-metadata';
import { LprOutboxService } from './lpr-outbox.service';
import { LprWriteController } from './lpr-write.controller';

describe('LprWriteController', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterEach(() => {
    if (originalInternalToken === undefined) {
      delete process.env.INTERNAL_SERVICE_TOKEN;
      return;
    }
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
  });

  function makeController() {
    const outbox = {
      append: jest.fn().mockResolvedValue({
        eventId: 'event-1',
        status: 'pending',
      }),
    };
    const materializer = {
      materialize: jest.fn().mockResolvedValue({
        materialized: true,
        sourceEventIdHash: 'hash',
        lnprUpserted: 1,
        visitSessionUpserted: 1,
      }),
    };
    return {
      controller: new LprWriteController(
        outbox as unknown as LprOutboxService,
        materializer as never,
      ),
      outbox,
      materializer,
    };
  }

  it('declares native LPR write commands for DB-backed outbox adoption', () => {
    expect(LprWriteController.nativeWriteCommands).toEqual([
      'lpr.vehicle_policies.upsert',
      'lpr.vehicle_policies.delete',
      'lpr.purposes.replace',
      'lpr.visit_sessions.visitor_log',
      'lpr.visit_sessions.authority_flag',
      'lpr.visit_sessions.decision',
      'lpr.recognitions.ingest',
      'lpr.visit_sessions.rebuild',
    ]);
  });

  it('returns the applied native policy result after recording the outbox event', async () => {
    const outbox = {
      append: jest.fn().mockResolvedValue({
        eventId: 'event-1',
        status: 'pending',
      }),
    };
    const authority = {
      upsertVehiclePolicy: jest.fn().mockResolvedValue({
        id: 'policy-1',
        normalizedPlateText: 'MH12AB1234',
        mode: 'restrict',
      }),
    };
    const controller = new LprWriteController(
      outbox as unknown as LprOutboxService,
      undefined,
      authority as never,
    );

    await expect(
      controller.upsertVehiclePolicy({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        plateText: 'MH 12 AB 1234',
        mode: 'restrict',
      }),
    ).resolves.toEqual({
      id: 'policy-1',
      normalizedPlateText: 'MH12AB1234',
      mode: 'restrict',
    });

    expect(outbox.append).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'lpr.vehicle-policy.upsert.requested',
      }),
    );
    expect(outbox.append).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'lpr.analytics-summary-fact.v1',
        aggregateType: 'lpr.vehicle-policy',
        payload: expect.objectContaining({
          factType: 'lpr.analytics-summary-fact.v1',
          schemaVersion: 1,
          sourceService: 'lpr-service',
          consumerService: 'analytics-service',
          causationEventId: 'event-1',
          summary: expect.objectContaining({
            command: 'lpr.vehicle_policies.upsert',
            mode: 'restrict',
          }),
        }),
      }),
    );
    const summaryFact = (outbox.append.mock.calls[1][0] as { payload: Record<string, unknown> })
      .payload;
    expect(JSON.stringify(summaryFact)).not.toContain('MH12AB1234');
    expect(JSON.stringify(summaryFact)).not.toContain('MH 12 AB 1234');
    expect(authority.upsertVehiclePolicy).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      plateText: 'MH 12 AB 1234',
      mode: 'restrict',
    });
  });

  it('returns native rebuild results after recording the outbox event', async () => {
    const outbox = {
      append: jest.fn().mockResolvedValue({
        eventId: 'event-1',
        status: 'pending',
      }),
    };
    const materializer = {
      rebuildVisitSessions: jest.fn().mockResolvedValue({
        eventCount: 2,
        processed: 2,
        skipped: false,
      }),
    };
    const controller = new LprWriteController(
      outbox as unknown as LprOutboxService,
      materializer as never,
    );

    await expect(
      controller.rebuildVisitSessions({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        cameraId: 'cam-1',
        clearExisting: true,
      }),
    ).resolves.toEqual({
      accepted: true,
      eventId: 'event-1',
      status: 'pending',
      rebuilt: {
        eventCount: 2,
        processed: 2,
        skipped: false,
      },
    });

    expect(outbox.append).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'lpr.visit-session.rebuild.requested',
      }),
    );
    expect(materializer.rebuildVisitSessions).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      clearExisting: true,
    });
  });

  it('enqueues vehicle policy upserts as tenant-scoped pending outbox events', async () => {
    const { controller, outbox } = makeController();

    const result = await controller.upsertVehiclePolicy({
      tenantId: 'tenant-a',
      internalToken: 'test-internal-token',
      policyId: 'policy-1',
      plateText: 'MH 12 AB 1234',
      mode: 'monitor',
      idempotencyKey: 'tenant-a:policy-1:v2',
    });

    expect(result).toEqual({ accepted: true, eventId: 'event-1', status: 'pending' });
    expect(outbox.append).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      eventType: 'lpr.vehicle-policy.upsert.requested',
      aggregateType: 'lpr.vehicle-policy',
      aggregateId: 'policy-1',
      idempotencyKey: 'tenant-a:policy-1:v2',
      payload: {
        tenantId: 'tenant-a',
        policyId: 'policy-1',
        plateText: 'MH 12 AB 1234',
        mode: 'monitor',
      },
      metadata: {
        command: 'lpr.vehicle_policies.upsert',
        source: 'lpr-write-controller',
      },
    });
  });

  it('rejects native write commands without the internal service token before outbox append', async () => {
    const { controller, outbox } = makeController();

    await expect(
      controller.deleteVehiclePolicy({
        tenantId: 'tenant-a',
        internalToken: 'wrong-token',
        policyId: 'policy-1',
      }),
    ).rejects.toThrow('lpr service');

    expect(outbox.append).not.toHaveBeenCalled();
  });

  it('rejects native write commands without tenant before outbox append', async () => {
    const { controller, outbox, materializer } = makeController();

    await expect(
      controller.ingestRecognition({
        internalToken: 'test-internal-token',
        recognitionId: 'recognition-1',
        cameraId: 'camera-1',
      }),
    ).rejects.toThrow('tenantId is required');

    expect(outbox.append).not.toHaveBeenCalled();
    expect(materializer.materialize).not.toHaveBeenCalled();
  });

  it('scrubs token-like fields from native write payloads before persisting outbox records', async () => {
    const { controller, outbox, materializer } = makeController();

    const result = await controller.ingestRecognition({
      tenantId: 'tenant-a',
      internalToken: 'test-internal-token',
      recognitionId: 'recognition-1',
      cameraId: 'camera-1',
      accessToken: 'do-not-persist',
      nested: {
        clientSecret: 'do-not-persist',
        safeValue: 'keep-me',
      },
      events: [
        {
          id: 'event-1',
          refreshToken: 'do-not-persist',
        },
      ],
    });

    expect(outbox.append).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: {
          tenantId: 'tenant-a',
          recognitionId: 'recognition-1',
          cameraId: 'camera-1',
          nested: {
            safeValue: 'keep-me',
          },
          events: [
            {
              id: 'event-1',
            },
          ],
        },
      }),
    );
    expect(materializer.materialize).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      recognitionId: 'recognition-1',
      cameraId: 'camera-1',
      nested: {
        safeValue: 'keep-me',
      },
      events: [
        {
          id: 'event-1',
        },
      ],
    });
    expect(outbox.append).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        eventType: 'lpr.analytics-summary-fact.v1',
        payload: expect.objectContaining({
          summary: expect.objectContaining({
            command: 'lpr.recognitions.ingest',
            materialized: true,
            visitSessionUpserted: 1,
          }),
        }),
      }),
    );
    expect(result).toMatchObject({
      accepted: true,
      status: 'pending',
      materialized: {
        materialized: true,
        visitSessionUpserted: 1,
      },
    });
  });

  it('derives recognition idempotency from source event identity when caller omits idempotency key', async () => {
    const { controller, outbox } = makeController();

    await controller.ingestRecognition({
      tenantId: 'tenant-a',
      internalToken: 'test-internal-token',
      sourceEventId: 'analytics:lnpr:1782686941859-0:lnpr:0:DL10CV8823',
      cameraId: 'camera-1',
      plateText: 'DL10CV8823',
    });

    expect(outbox.append).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        aggregateType: 'lpr.recognition',
        aggregateId: 'analytics:lnpr:1782686941859-0:lnpr:0:DL10CV8823',
        idempotencyKey: 'lpr.recognition:analytics:lnpr:1782686941859-0:lnpr:0:DL10CV8823',
      }),
    );
  });

  describe('lpr.tenant.purge', () => {
    it('refuses a call with no valid internal token before touching the purge service', async () => {
      const { controller } = makeController();
      const tenantPurge = { purgeTenant: jest.fn() };
      (controller as unknown as { tenantPurge: typeof tenantPurge }).tenantPurge = tenantPurge;

      expect(() =>
        controller.purgeTenant({
          tenantId: 'tenant-a',
          purgeId: 'purge-1',
          internalToken: 'wrong-token',
        }),
      ).toThrow();
      expect(tenantPurge.purgeTenant).not.toHaveBeenCalled();
    });

    it('delegates to LprTenantPurgeService with the requested tenant id', async () => {
      const { controller } = makeController();
      const tenantPurge = {
        purgeTenant: jest.fn().mockResolvedValue({
          ok: true,
          deleted: {
            lnprEvents: 3,
            lprVisitSessions: 1,
            lprVehiclePolicies: 0,
            lprPurposes: 0,
          },
        }),
      };
      (controller as unknown as { tenantPurge: typeof tenantPurge }).tenantPurge = tenantPurge;

      await expect(
        controller.purgeTenant({
          tenantId: 'tenant-a',
          purgeId: 'purge-1',
          internalToken: 'test-internal-token',
        }),
      ).resolves.toEqual({
        ok: true,
        deleted: {
          lnprEvents: 3,
          lprVisitSessions: 1,
          lprVehiclePolicies: 0,
          lprPurposes: 0,
        },
      });
      expect(tenantPurge.purgeTenant).toHaveBeenCalledWith('tenant-a');
    });

    // REFUSES RATHER THAN FAKES SUCCESS WHEN UNWIRED — same shape iam's `iam.tenant.purge` takes.
    it('refuses rather than fabricates a success when the purge service is not wired', async () => {
      const { controller } = makeController();

      // Synchronous in this branch (no async work happens before the "not wired" check), so
      // `.resolves` would fail on a non-promise — assert the value directly.
      expect(
        controller.purgeTenant({
          tenantId: 'tenant-a',
          purgeId: 'purge-1',
          internalToken: 'test-internal-token',
        }),
      ).toEqual({ ok: false, reason: 'lpr_purge_service_not_wired' });
    });
  });
});
