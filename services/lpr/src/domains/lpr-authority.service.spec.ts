import { LprAuthorityService } from './lpr-authority.service';
import { of, throwError } from 'rxjs';

function chainLean<T>(value: T) {
  return {
    lean: jest.fn().mockResolvedValue(value),
  };
}

type DecisionDelivery = { status?: string; claimedAt?: number; claimId?: string };
type DecisionRecord = {
  id: string;
  action: string;
  principalId?: string;
  idempotencyKey?: string;
  notificationIntent?: DecisionDelivery;
  ledgerDelivery?: DecisionDelivery;
};
type DecisionQuery = {
  tenantId?: string;
  operatorActions?: {
    $not?: { $elemMatch?: Partial<DecisionRecord> };
    $elemMatch?: Partial<DecisionRecord> & {
      $or?: unknown;
      'notificationIntent.claimId'?: unknown;
      'notificationIntent.status'?: unknown;
      'ledgerDelivery.status'?: unknown;
    };
  };
  'operatorActions.id'?: string;
};
type DecisionUpdate = {
  $push?: { operatorActions?: DecisionRecord };
  $set?: Record<string, unknown>;
};
type DecisionSession = {
  _id: string;
  id: string;
  tenantId: string;
  plateText: string;
  cameraId?: string;
  entryAt: number;
  operatorActions: DecisionRecord[];
  visitorLog: unknown[];
  disposition?: string;
};

describe('LprAuthorityService', () => {
  function makeDurableDecisionService() {
    const session: DecisionSession = {
      _id: 'session-object-1',
      id: 'visit-1',
      tenantId: 'tenant-a',
      plateText: 'MH 12 AB 1234',
      cameraId: 'cam-1',
      entryAt: 1_800_000_000_000,
      operatorActions: [],
      visitorLog: [],
    };
    const updateOne = jest.fn(async (query: DecisionQuery, update: DecisionUpdate) => {
      if (query.tenantId !== session.tenantId) return { modifiedCount: 0 };
      const pushed = update?.$push?.operatorActions;
      if (pushed) {
        const key = query.operatorActions?.$not?.$elemMatch;
        const duplicate = session.operatorActions.some(
          (entry) =>
            entry.action === key?.action &&
            entry.principalId === key?.principalId &&
            entry.idempotencyKey === key?.idempotencyKey,
        );
        if (duplicate) return { modifiedCount: 0 };
        session.operatorActions.push(pushed);
        if (typeof update.$set?.disposition === 'string')
          session.disposition = update.$set.disposition;
        return { modifiedCount: 1 };
      }
      const actionId = query.operatorActions?.$elemMatch?.id ?? query['operatorActions.id'];
      const action = session.operatorActions.find((entry) => entry.id === actionId);
      if (!action) return { modifiedCount: 0 };
      const set = update?.$set ?? {};
      const statusEntry = Object.entries(set).find(([key]) => key.endsWith('.status'));
      if (!statusEntry) return { modifiedCount: 1 };
      const [path, status] = statusEntry;
      if (typeof status !== 'string') return { modifiedCount: 0 };
      const effect = path.includes('notificationIntent') ? 'notificationIntent' : 'ledgerDelivery';
      const match = query.operatorActions?.$elemMatch;
      if (
        match?.$or &&
        action[effect]?.status !== 'pending' &&
        !(
          action[effect]?.status === 'processing' &&
          (!action[effect].claimedAt || action[effect].claimedAt <= Date.now() - 30_000)
        )
      )
        return { modifiedCount: 0 };
      if (
        match?.['notificationIntent.claimId'] &&
        match['notificationIntent.claimId'] !== action[effect]?.claimId
      )
        return { modifiedCount: 0 };
      const expected = match?.[`${effect}.status`];
      if (expected && action[effect]?.status !== expected) return { modifiedCount: 0 };
      action[effect] = { ...(action[effect] ?? {}), status };
      const claimId = set[`operatorActions.$[action].${effect}.claimId`];
      const claimedAt = set[`operatorActions.$[action].${effect}.claimedAt`];
      if (typeof claimId === 'string') action[effect]!.claimId = claimId;
      if (typeof claimedAt === 'number') action[effect]!.claimedAt = claimedAt;
      return { modifiedCount: 1 };
    });
    const visitSessionModel = {
      findOne: jest.fn((query: DecisionQuery) =>
        chainLean(query.tenantId === session.tenantId ? session : null),
      ),
      updateOne,
    };
    const alertsClient = { send: jest.fn().mockReturnValue(of({ ok: true })) };
    const ledgerClient = { send: jest.fn().mockReturnValue(of({ id: 'ledger-1' })) };
    return {
      service: new LprAuthorityService(
        visitSessionModel as never,
        { findOneAndUpdate: jest.fn() } as never,
        { find: jest.fn() } as never,
        alertsClient as never,
      ),
      session,
      updateOne,
      alertsClient,
      ledgerClient,
    };
  }
  function makeService() {
    const session = {
      _id: 'session-object-1',
      id: 'session-1',
      tenantId: 'tenant-a',
      plateText: 'MH 12 AB 1234',
      normalizedPlateText: 'MH12AB1234',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      entryAt: 1_776_384_000_000,
      status: 'inside',
      policyStatus: 'restrict',
      confidence: 0.94,
      direction: 'inbound',
      watchlistStatus: 'unknown',
      visitorLog: [],
      operatorActions: [],
    };
    const visitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(chainLean(session))
        .mockReturnValueOnce(
          chainLean({
            ...session,
            operatorActions: [
              {
                id: 'action-1',
                action: 'authority_flag',
                reason: 'Restricted plate returned',
                createdAt: 1_776_384_050_000,
                createdBy: 'operator@example.test',
                createdBySubject: 'operator-1',
              },
            ],
          }),
        ),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const vehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue(chainLean(null)),
      findOneAndUpdate: jest.fn().mockReturnValue(
        chainLean({
          _id: 'policy-1',
          tenantId: 'tenant-a',
          plateText: 'MH 12 AB 1234',
          normalizedPlateText: 'MH12AB1234',
          mode: 'restrict',
          enabled: true,
          alertOnDetection: true,
          restrictEntry: true,
          alertTypeKey: 'lpr_restricted_vehicle',
          severity: 'high',
          createdBy: 'operator@example.test',
          updatedBy: 'operator@example.test',
        }),
      ),
      findOneAndDelete: jest.fn(),
    };
    const purposeModel = {
      deleteMany: jest.fn(),
      insertMany: jest.fn(),
      find: jest.fn(),
    };
    const alertsClient = {
      send: jest.fn().mockReturnValue(of({ ok: true })),
    };
    return {
      service: new LprAuthorityService(
        visitSessionModel as never,
        vehiclePolicyModel as never,
        purposeModel as never,
        alertsClient as never,
      ),
      visitSessionModel,
      vehiclePolicyModel,
      alertsClient,
    };
  }

  it('upserts vehicle policies into the tenant-scoped native LPR read model', async () => {
    const { service, vehiclePolicyModel } = makeService();

    await expect(
      service.upsertVehiclePolicy({
        tenantId: 'tenant-a',
        plateText: 'MH 12 AB 1234',
        mode: 'restrict',
        severity: 'high',
        actorDisplayName: 'operator@example.test',
      }),
    ).resolves.toMatchObject({
      id: 'policy-1',
      normalizedPlateText: 'MH12AB1234',
      mode: 'restrict',
      restrictEntry: true,
      alertOnDetection: true,
      alertTypeKey: 'lpr_restricted_vehicle',
      createdBy: 'operator@example.test',
      updatedBy: 'operator@example.test',
    });

    expect(vehiclePolicyModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', normalizedPlateText: 'MH12AB1234' },
      expect.objectContaining({
        $set: expect.objectContaining({
          tenantId: 'tenant-a',
          plateText: 'MH 12 AB 1234',
          normalizedPlateText: 'MH12AB1234',
          mode: 'restrict',
          restrictEntry: true,
          alertOnDetection: true,
          updatedBy: 'operator@example.test',
        }),
        $setOnInsert: { createdBy: 'operator@example.test' },
      }),
      expect.objectContaining({ new: true, upsert: true }),
    );

    const update = vehiclePolicyModel.findOneAndUpdate.mock.calls[0][1];
    expect(update.$set).not.toHaveProperty('createdBy');
    expect(update.$setOnInsert).toEqual({ createdBy: 'operator@example.test' });
  });

  it('preserves createdBy while updating vehicle policies', async () => {
    const createdBy = 'creator@example.test';
    const existingPolicy = {
      _id: 'policy-1',
      tenantId: 'tenant-a',
      plateText: 'MH 12 AB 1234',
      normalizedPlateText: 'MH12AB1234',
      mode: 'restrict',
      enabled: true,
      alertOnDetection: true,
      restrictEntry: true,
      createdBy,
      updatedBy: createdBy,
    };
    const { service, vehiclePolicyModel } = makeService();
    vehiclePolicyModel.findOne.mockReturnValue(chainLean(existingPolicy));
    vehiclePolicyModel.findOneAndUpdate.mockReturnValue(
      chainLean({ ...existingPolicy, updatedBy: 'operator@example.test' }),
    );

    await expect(
      service.upsertVehiclePolicy({
        tenantId: 'tenant-a',
        plateText: 'MH 12 AB 1234',
        mode: 'restrict',
        severity: 'high',
        actorDisplayName: 'operator@example.test',
      }),
    ).resolves.toMatchObject({
      createdBy,
      updatedBy: 'operator@example.test',
    });

    const update = vehiclePolicyModel.findOneAndUpdate.mock.calls[0][1];
    expect(update.$set).not.toHaveProperty('createdBy');
    expect(update.$set).toHaveProperty('updatedBy', 'operator@example.test');
    expect(update.$setOnInsert).toEqual({ createdBy: 'operator@example.test' });
  });

  it('records authority flags on native visit sessions and notifies alerts-service', async () => {
    const { service, visitSessionModel, alertsClient } = makeService();

    await expect(
      service.flagVisitToAuthorities({
        tenantId: 'tenant-a',
        id: 'session-1',
        body: {
          reason: 'Restricted plate returned',
          actorId: 'operator-1',
          actorDisplayName: 'operator@example.test',
        },
        allowedCameraIds: ['cam-1'],
      }),
    ).resolves.toMatchObject({
      id: 'session-1',
      operatorActions: [
        expect.objectContaining({
          action: 'authority_flag',
          reason: 'Restricted plate returned',
        }),
      ],
    });

    expect(visitSessionModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        $or: [{ id: 'session-1' }],
        cameraId: { $in: ['cam-1'] },
      }),
    );
    expect(visitSessionModel.updateOne).toHaveBeenCalledWith(
      { _id: 'session-object-1', tenantId: 'tenant-a' },
      {
        $push: {
          operatorActions: expect.objectContaining({
            action: 'authority_flag',
            reason: 'Restricted plate returned',
            createdBy: 'operator@example.test',
            createdBySubject: 'operator-1',
          }),
        },
      },
    );
    expect(alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'alerts.notify' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        type: 'lpr_authority_flagged',
        deviceId: 'cam-1',
        payload: expect.objectContaining({
          lpr: expect.objectContaining({
            sessionId: 'session-1',
            plateText: 'MH 12 AB 1234',
          }),
        }),
      }),
    );
  });

  it('serializes appended visitor logs with stable public visit context', async () => {
    const session = {
      _id: 'session-object-1',
      id: 'session-1',
      tenantId: 'tenant-a',
      plateText: 'MH 12 AB 1234',
      normalizedPlateText: 'MH12AB1234',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      entryAt: 1_776_384_000_000,
      visitorLog: [],
      operatorActions: [],
    };
    const visitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(chainLean(session))
        .mockReturnValueOnce(
          chainLean({
            ...session,
            visitorLog: [
              {
                id: 'visitor-log-1',
                purpose: 'delivery',
                destination: 'dock',
                createdAt: 1_776_384_050_000,
              },
            ],
          }),
        ),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const service = new LprAuthorityService(
      visitSessionModel as never,
      { findOne: jest.fn() } as never,
      { find: jest.fn() } as never,
      { send: jest.fn().mockReturnValue(of({ ok: true })) } as never,
    );

    await expect(
      service.appendVisitorLog({
        tenantId: 'tenant-a',
        id: 'session-1',
        body: { purpose: 'delivery', destination: 'dock' },
        allowedCameraIds: ['cam-1'],
      }),
    ).resolves.toMatchObject({
      visitorLog: [
        {
          id: 'visitor-log-1',
          plateText: 'MH 12 AB 1234',
          cameraId: 'cam-1',
          visitId: 'session-1',
          purpose: 'delivery',
          destination: 'dock',
        },
      ],
    });
  });

  it('records denied-entry decisions without mutating the vehicle policy', async () => {
    const session = {
      _id: 'session-object-1',
      id: 'session-1',
      tenantId: 'tenant-a',
      plateText: 'MH 12 AB 1234',
      normalizedPlateText: 'MH12AB1234',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      entryAt: 1_776_384_000_000,
      visitorLog: [],
      operatorActions: [],
    };
    const visitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(chainLean(session))
        .mockReturnValueOnce(
          chainLean({
            ...session,
            operatorActions: [
              {
                id: 'decision-1',
                action: 'visit_decision',
                decision: 'denied_entry',
                approvalNote: 'Gate denied',
                approvalExpiresAt: Date.parse('2026-04-19T12:00:00.000Z'),
                createdAt: 1_776_384_050_000,
                createdBy: 'operator@example.test',
              },
            ],
          }),
        ),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const vehiclePolicyModel = {
      findOneAndUpdate: jest.fn(),
    };
    const service = new LprAuthorityService(
      visitSessionModel as never,
      vehiclePolicyModel as never,
      { find: jest.fn() } as never,
      { send: jest.fn().mockReturnValue(of({ ok: true })) } as never,
    );

    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-a',
        id: 'session-1',
        principalId: 'operator-1',
        idempotencyKey: 'decision-attempt-1',
        body: {
          decision: 'denied_entry',
          approvalNote: 'Gate denied',
          approvalExpiresAt: '2026-04-19T12:00:00.000Z',
        },
      }),
    ).resolves.toMatchObject({
      tenantId: 'tenant-a',
      visitId: 'session-1',
      status: 'recorded',
      replayed: false,
    });
    expect(vehiclePolicyModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('records authorized-once decisions without mutating the vehicle policy', async () => {
    const session = {
      _id: 'session-object-1',
      id: 'session-1',
      tenantId: 'tenant-a',
      plateText: 'MH 12 AB 1234',
      normalizedPlateText: 'MH12AB1234',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      entryAt: 1_776_384_000_000,
      visitorLog: [],
      operatorActions: [],
    };
    const visitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(chainLean(session))
        .mockReturnValueOnce(
          chainLean({
            ...session,
            operatorActions: [
              {
                id: 'decision-1',
                action: 'visit_decision',
                decision: 'authorized_once',
                approvalNote: 'Manager approved this visit only',
                createdAt: 1_776_384_050_000,
              },
            ],
          }),
        ),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const vehiclePolicyModel = {
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const service = new LprAuthorityService(
      visitSessionModel as never,
      vehiclePolicyModel as never,
      { find: jest.fn() } as never,
      { send: jest.fn().mockReturnValue(of({ ok: true })) } as never,
    );

    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-a',
        id: 'session-1',
        principalId: 'operator-1',
        idempotencyKey: 'decision-attempt-2',
        body: {
          decision: 'authorized_once',
          approvalNote: 'Manager approved this visit only',
        },
      }),
    ).resolves.toMatchObject({
      tenantId: 'tenant-a',
      visitId: 'session-1',
      status: 'recorded',
      replayed: false,
    });
    expect(vehiclePolicyModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(vehiclePolicyModel.updateOne).not.toHaveBeenCalled();
  });

  it('persists one action without Ledger for concurrent and lost-response retries', async () => {
    const { service, session, ledgerClient } = makeDurableDecisionService();
    const command = {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      principalId: 'operator-1',
      idempotencyKey: 'mobile-decision-1',
      body: { decision: 'denied_entry', note: 'Gate denied' },
    };

    const [first, concurrent] = await Promise.all([
      service.recordVisitDecision(command),
      service.recordVisitDecision(command),
    ]);
    const retry = await service.recordVisitDecision(command);

    expect([first.replayed, concurrent.replayed].sort()).toEqual([false, true]);
    expect(retry).toEqual({ ...first, replayed: true });
    expect(session.operatorActions).toHaveLength(1);
    expect(session.disposition).toBe('denied_entry');
    expect(ledgerClient.send).not.toHaveBeenCalled();
  });

  it('rejects idempotency payload conflicts without a second action or ledger event', async () => {
    const { service, session, ledgerClient } = makeDurableDecisionService();
    const base = {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      principalId: 'operator-1',
      idempotencyKey: 'mobile-decision-conflict',
    };
    await service.recordVisitDecision({
      ...base,
      body: { decision: 'denied_entry', note: 'Gate denied' },
    });

    await expect(
      service.recordVisitDecision({
        ...base,
        body: { decision: 'authorized_once', note: 'Changed after retry' },
      }),
    ).rejects.toThrow('payload conflict');
    expect(session.operatorActions).toHaveLength(1);
    expect(ledgerClient.send).not.toHaveBeenCalled();
  });

  it('atomically emits one escalation notification intent and never claims it in the receipt', async () => {
    const { service, session, alertsClient, ledgerClient } = makeDurableDecisionService();
    const command = {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      principalId: 'operator-1',
      idempotencyKey: 'mobile-escalation-1',
      body: { decision: 'escalated', note: 'Security response required' },
    };

    const first = await service.recordVisitDecision(command);
    const retry = await service.recordVisitDecision(command);

    expect(first).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        visitId: 'visit-1',
        status: 'recorded',
        replayed: false,
      }),
    );
    expect(first).not.toHaveProperty('notification');
    expect(retry.replayed).toBe(true);
    expect(session.operatorActions).toHaveLength(1);
    expect(alertsClient.send).toHaveBeenCalledTimes(1);
    expect(ledgerClient.send).not.toHaveBeenCalled();
    expect(alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'alerts.notify' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: expect.stringContaining('lpr-escalated:tenant-a:'),
        type: 'lpr_visit_escalated',
      }),
    );
  });

  it('derives a stable retry key from the trusted principal and ignores a body-supplied principal', async () => {
    const { service, session, ledgerClient } = makeDurableDecisionService();
    const command = {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      principalId: 'authenticated-operator',
      body: {
        decision: 'authorized_once',
        principalId: 'body-supplied-attacker',
      },
    };

    const first = await service.recordVisitDecision(command);
    const retry = await service.recordVisitDecision(command);

    expect(first.replayed).toBe(false);
    expect(retry.replayed).toBe(true);
    expect(session.operatorActions).toHaveLength(1);
    expect(session.operatorActions[0]).toMatchObject({ principalId: 'authenticated-operator' });
    expect(ledgerClient.send).not.toHaveBeenCalled();
  });

  it('rejects a durable decision when the internal caller omits its trusted principal', async () => {
    const { service } = makeDurableDecisionService();

    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-a',
        visitId: 'visit-1',
        body: {
          decision: 'authorized_once',
          principalId: 'body-supplied-attacker',
          actorId: 'body-supplied-attacker',
        },
      }),
    ).rejects.toThrow('principalId is required');
  });

  it('denies a cross-tenant decision before writing or emitting effects', async () => {
    const { service, updateOne, alertsClient, ledgerClient } = makeDurableDecisionService();
    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-b',
        visitId: 'visit-1',
        principalId: 'operator-1',
        idempotencyKey: 'wrong-tenant',
        body: { decision: 'denied_entry' },
      }),
    ).rejects.toThrow('not found');
    expect(updateOne).not.toHaveBeenCalled();
    expect(alertsClient.send).not.toHaveBeenCalled();
    expect(ledgerClient.send).not.toHaveBeenCalled();
  });
  it.each([
    'denied_entry',
    'authorized_once',
    'authorized_by_manager',
    'false_read',
    'escalated',
    'resolved',
  ])('durably saves %s while Ledger is unavailable', async (decision) => {
    const { service, session, ledgerClient } = makeDurableDecisionService();
    ledgerClient.send.mockReturnValue(throwError(() => new Error('Ledger unavailable')));
    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-a',
        visitId: 'visit-1',
        principalId: 'operator-1',
        body: { decision },
      }),
    ).resolves.toMatchObject({ status: 'recorded' });
    expect(session.operatorActions).toHaveLength(1);
    expect(ledgerClient.send).not.toHaveBeenCalled();
  });

  it('returns the durable receipt when escalation fails and retries the same pending intent', async () => {
    const { service, session, alertsClient } = makeDurableDecisionService();
    alertsClient.send.mockReturnValueOnce(throwError(() => new Error('Alerts unavailable')));
    const command = {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      principalId: 'operator-1',
      idempotencyKey: 'retry-escalation',
      body: { decision: 'escalated' },
    };
    await expect(service.recordVisitDecision(command)).resolves.toMatchObject({
      status: 'recorded',
      notificationStatus: 'pending',
    });
    await expect(service.recordVisitDecision(command)).resolves.toMatchObject({
      status: 'recorded',
      replayed: true,
      notificationStatus: 'emitted',
    });
    expect(session.operatorActions).toHaveLength(1);
    expect(alertsClient.send).toHaveBeenCalledTimes(2);
  });

  it('recovers a processing escalation left by a crashed request without another decision', async () => {
    const { service, session, alertsClient } = makeDurableDecisionService();
    const command = {
      tenantId: 'tenant-a',
      visitId: 'visit-1',
      principalId: 'operator-1',
      idempotencyKey: 'lease-recovery',
      body: { decision: 'escalated' },
    };
    await service.recordVisitDecision(command);
    session.operatorActions[0].notificationIntent!.status = 'processing';
    session.operatorActions[0].notificationIntent!.claimedAt = Date.now() - 60_000;
    await expect(service.recordVisitDecision(command)).resolves.toMatchObject({
      replayed: true,
      notificationStatus: 'emitted',
    });
    expect(session.operatorActions).toHaveLength(1);
    expect(alertsClient.send).toHaveBeenCalledTimes(2);
    expect(alertsClient.send.mock.calls[0][1].id).toEqual(alertsClient.send.mock.calls[1][1].id);
  });

  it('keeps incomplete escalation evidence pending while preserving the saved decision', async () => {
    const { service, session, alertsClient } = makeDurableDecisionService();
    delete session.cameraId;
    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-a',
        visitId: 'visit-1',
        principalId: 'operator-1',
        body: { decision: 'escalated' },
      }),
    ).resolves.toMatchObject({ status: 'recorded', notificationStatus: 'pending' });
    expect(session.operatorActions).toHaveLength(1);
    expect(alertsClient.send).not.toHaveBeenCalled();
  });
});
