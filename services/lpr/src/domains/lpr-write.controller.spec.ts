import 'reflect-metadata';
import { LprOutboxService, type AppendLprOutboxEventInput } from './lpr-outbox.service';
import { LprWriteController } from './lpr-write.controller';
import { buildLprAnalyticsSummaryFact } from '../contracts/lpr-analytics-summary-facts';
import type { LprSnapshotUploadService } from '../uploads/lpr-snapshot-upload.service';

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

  function makeController(snapshotUploads?: LprSnapshotUploadService) {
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
        undefined,
        undefined,
        snapshotUploads,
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

  it.each(['appendVisitorLog', 'flagVisitToAuthorities'] as const)(
    'does not enqueue a rejected native authority write: %s',
    async (method) => {
      const outbox = { append: jest.fn() };
      const authority = {
        assertVisitSessionAccess: jest.fn().mockRejectedValue(new Error('scope denied')),
        [method]: jest.fn(),
      };
      const controller = new LprWriteController(outbox as never, undefined, authority as never);
      await expect(
        controller[method]({
          tenantId: 'tenant-a',
          internalToken: 'test-internal-token',
          id: 'visit-one',
          allowedCameraIds: [],
          body: { actorId: 'viewer-one' },
        }),
      ).rejects.toThrow('scope denied');
      expect(outbox.append).not.toHaveBeenCalled();
      await expect(
        controller[method]({
          tenantId: 'tenant-a',
          internalToken: 'wrong-token',
          id: 'visit-one',
        }),
      ).rejects.toThrow('lpr service');
      expect(authority.assertVisitSessionAccess).toHaveBeenCalledTimes(1);
      expect(authority[method]).not.toHaveBeenCalled();
      expect(outbox.append).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    'keeps actor decisions distinct and exact retries stable (legacy command: %s)',
    async (legacy) => {
      type Stored = AppendLprOutboxEventInput & { eventId: string; status: 'pending' };
      const rows = new Map<string, Stored>();
      const outbox = {
        findExistingCommand: jest.fn(
          async (query: Record<string, string>) =>
            [...rows.values()].find((row) =>
              Object.entries(query).every(
                ([key, value]) => (row as unknown as Record<string, unknown>)[key] === value,
              ),
            ) ?? null,
        ),
        append: jest.fn(async (input: AppendLprOutboxEventInput) => {
          const key = `${input.tenantId}:${input.idempotencyKey}`;
          let row = rows.get(key);
          if (!row) {
            row = { ...input, eventId: `event-${rows.size + 1}`, status: 'pending' };
            rows.set(key, row);
          }
          return row;
        }),
      };
      const authority = {
        recordVisitDecision: jest
          .fn()
          .mockResolvedValueOnce({
            actionId: 'saved-actor-one',
            status: 'recorded',
            replayed: legacy,
          })
          .mockResolvedValueOnce({
            actionId: 'saved-actor-two',
            status: 'recorded',
            replayed: legacy,
          })
          .mockResolvedValueOnce({
            actionId: 'saved-actor-one',
            status: 'recorded',
            replayed: true,
          }),
      };
      const controller = new LprWriteController(
        outbox as unknown as LprOutboxService,
        undefined,
        authority as never,
      );
      const request = {
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        visitId: 'visit-1',
        idempotencyKey: 'same-client-key',
        actionId: 'caller-cannot-select-action',
        body: { decision: 'denied_entry' },
      };
      let legacyRecord: Stored | undefined;
      if (legacy) {
        legacyRecord = await outbox.append({
          tenantId: request.tenantId,
          eventType: 'lpr.visit-session.decision.requested',
          aggregateType: 'lpr.visit-session',
          aggregateId: request.visitId,
          idempotencyKey: request.idempotencyKey,
          payload: {
            tenantId: request.tenantId,
            visitId: request.visitId,
            principalId: 'actor-one',
            body: request.body,
          },
        });
        const fact = buildLprAnalyticsSummaryFact({
          tenantId: request.tenantId,
          command: 'lpr.visit_sessions.decision',
          aggregateType: 'lpr.visit-session',
          aggregateId: 'legacy-summary-aggregate',
          causationEventId: legacyRecord.eventId,
          summary: { decision: 'denied_entry' },
        });
        await outbox.append({
          tenantId: request.tenantId,
          eventType: fact.factType,
          aggregateType: 'lpr.visit-session',
          aggregateId: fact.aggregate.id,
          idempotencyKey: fact.idempotencyKey,
          payload: fact,
        });
      }
      const first = await controller.recordVisitDecision({ ...request, principalId: 'actor-one' });
      if (legacy) expect(rows.size).toBe(2); // Existing actor/event/fact remain unchanged.
      const second = await controller.recordVisitDecision({ ...request, principalId: 'actor-two' });
      const replay = await controller.recordVisitDecision({ ...request, principalId: 'actor-one' });
      expect(first).toMatchObject({ actionId: 'saved-actor-one', replayed: legacy });
      expect(second).toMatchObject({ actionId: 'saved-actor-two', replayed: legacy });
      expect(replay).toMatchObject({ actionId: 'saved-actor-one', replayed: true });
      const decisions = [...rows.values()].filter(
        (row) => row.eventType === 'lpr.visit-session.decision.requested',
      );
      const summaries = [...rows.values()].filter(
        (row) => row.eventType === 'lpr.analytics-summary-fact.v1',
      );
      expect(decisions).toHaveLength(2);
      expect(summaries).toHaveLength(2);
      expect(decisions.map((row) => row.idempotencyKey).sort()).toEqual(
        [
          legacy ? request.idempotencyKey : 'lpr.visit_sessions.decision:action:saved-actor-one',
          'lpr.visit_sessions.decision:action:saved-actor-two',
        ].sort(),
      );
      expect(new Set(summaries.map((row) => row.payload.causationEventId))).toEqual(
        new Set(decisions.map((row) => row.eventId)),
      );
      // Preserve the caller key in owner calls and persisted command payloads for exact replay.
      expect(
        authority.recordVisitDecision.mock.calls.every(
          ([payload]) => payload.idempotencyKey === request.idempotencyKey,
        ),
      ).toBe(true);
      expect(
        decisions
          .filter((row) => row !== legacyRecord)
          .every((row) => row.payload.idempotencyKey === request.idempotencyKey),
      ).toBe(true);
      if (legacyRecord)
        expect(rows.get(`${request.tenantId}:${request.idempotencyKey}`)).toBe(legacyRecord);
    },
  );

  it.each([
    { tenantId: 'tenant-a', visitId: 'visit-1', body: { decision: 'denied_entry' } },
    {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      id: 'contradictory-visit',
      principalId: 'actor-one',
      body: { decision: 'denied_entry' },
    },
    {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      principalId: 'actor-one',
      body: { decision: 'authorized_once' },
    },
  ])(
    'refuses malformed or conflicting legacy associations before adding a new effect (%j)',
    async (payload) => {
      const outbox = {
        findExistingCommand: jest
          .fn()
          .mockResolvedValue({ eventId: 'legacy-event', status: 'pending', payload }),
        append: jest.fn(),
      };
      const authority = {
        recordVisitDecision: jest
          .fn()
          .mockResolvedValue({ actionId: 'saved-action', replayed: true }),
      };
      const controller = new LprWriteController(
        outbox as unknown as LprOutboxService,
        undefined,
        authority as never,
      );
      await expect(
        controller.recordVisitDecision({
          tenantId: 'tenant-a',
          visitId: 'visit-1',
          principalId: 'actor-one',
          internalToken: 'test-internal-token',
          idempotencyKey: 'legacy-key',
          body: { decision: 'denied_entry' },
        }),
      ).rejects.toThrow('association');
      expect(outbox.append).not.toHaveBeenCalled();
    },
  );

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

  it('passes the server snapshot and association callback only to the materializer', async () => {
    const snapshot = { owner: 'lpr', version: '123' };
    const claimSnapshot = jest.fn();
    const uploads = { verifyRecognition: jest.fn().mockResolvedValue({ snapshot, claimSnapshot }) };
    const { controller, outbox, materializer } = makeController(uploads as never);
    const request = {
      tenantId: 'tenant-a',
      internalToken: 'test-internal-token',
      recognitionId: 'recognition-1',
      verifiedSnapshot: { version: 'forged' },
      claimSnapshot: 'forged',
    };

    await controller.ingestRecognition(request);

    expect(uploads.verifyRecognition).toHaveBeenCalledWith(request);
    expect(outbox.append).toHaveBeenNthCalledWith(1, expect.objectContaining({
      payload: { tenantId: 'tenant-a', recognitionId: 'recognition-1' },
    }));
    expect(materializer.materialize).toHaveBeenCalledWith({
      tenantId: 'tenant-a', recognitionId: 'recognition-1', verifiedSnapshot: snapshot,
    }, claimSnapshot);
    expect(claimSnapshot).not.toHaveBeenCalled();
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
