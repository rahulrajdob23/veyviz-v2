import { LprAuthorityService } from './lpr-authority.service';
import { of } from 'rxjs';

function chainLean<T>(value: T) {
  return {
    lean: jest.fn().mockResolvedValue(value),
  };
}

describe('LprAuthorityService', () => {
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
      }),
      expect.objectContaining({ new: true, upsert: true }),
    );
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
      { send: jest.fn().mockReturnValue(of({ ok: true })) } as never,
    );

    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-a',
        id: 'session-1',
        body: {
          decision: 'denied_entry',
          approvalNote: 'Gate denied',
          approvalExpiresAt: '2026-04-19T12:00:00.000Z',
        },
      }),
    ).resolves.toMatchObject({
      visitDecisions: [
        {
          decision: 'denied_entry',
          approvalNote: 'Gate denied',
          approvalExpiresAt: '2026-04-19T12:00:00.000Z',
        },
      ],
      latestVisitDecision: {
        decision: 'denied_entry',
      },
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
      { send: jest.fn().mockReturnValue(of({ ok: true })) } as never,
    );

    await expect(
      service.recordVisitDecision({
        tenantId: 'tenant-a',
        id: 'session-1',
        body: {
          decision: 'authorized_once',
          approvalNote: 'Manager approved this visit only',
        },
      }),
    ).resolves.toMatchObject({
      visitDecisions: [
        {
          decision: 'authorized_once',
          approvalNote: 'Manager approved this visit only',
        },
      ],
    });
    expect(vehiclePolicyModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(vehiclePolicyModel.updateOne).not.toHaveBeenCalled();
  });

  it('publishes native visit decisions to the Operations Ledger service', async () => {
    const session = {
      _id: 'session-object-1',
      id: 'session-1',
      tenantId: 'tenant-a',
      siteId: 'site-1',
      plateText: 'MH 12 AB 1234',
      normalizedPlateText: 'MH12AB1234',
      cameraId: 'cam-1',
      cameraName: 'Gate Camera',
      agentId: 'floor-a',
      zoneId: 'zone-1',
      zoneName: 'Main Gate',
      entryAt: 1_776_384_000_000,
      confidence: 0.94,
      visitorLog: [],
      operatorActions: [],
      entrySnapshot: {
        imageUrl: 'https://media.example.test/snapshots/session-1.jpg',
      },
      recording: {
        url: 'gs://veyviz-recordings/session-1.mp4',
      },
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
      findOneAndUpdate: jest.fn(),
    };
    const ledgerClient = {
      send: jest.fn().mockReturnValue(of({ id: 'ledger-event-1' })),
    };
    const service = new LprAuthorityService(
      visitSessionModel as never,
      vehiclePolicyModel as never,
      { find: jest.fn() } as never,
      { send: jest.fn().mockReturnValue(of({ ok: true })) } as never,
      ledgerClient as never,
    );

    await service.recordVisitDecision({
      tenantId: 'tenant-a',
      id: 'session-1',
      body: {
        decision: 'denied_entry',
        approvalNote: 'Gate denied',
        actorId: 'operator-1',
        actorDisplayName: 'operator@example.test',
      },
    });

    expect(ledgerClient.send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.lpr_visit_decision.record' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        visitId: 'session-1',
        decision: 'denied_entry',
        decisionLabel: 'Denied entry',
        plateText: 'MH 12 AB 1234',
        cameraId: 'cam-1',
        cameraName: 'Gate Camera',
        actorId: 'operator-1',
        actorDisplayName: 'operator@example.test',
        evidenceRefs: {
          snapshotObjectId: 'https://media.example.test/snapshots/session-1.jpg',
          recordingId: 'gs://veyviz-recordings/session-1.mp4',
        },
      }),
    );
    expect(vehiclePolicyModel.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
