import { BadRequestException, ConflictException, GoneException } from '@nestjs/common';
import { AiSyncReportService } from './ai-sync-report.service';

const APPLIED = {
  tenantId: 'tenant-a',
  connectorAgentId: 'agent-a',
  serviceClientId: 'ai-client-a',
  associationVersion: 7,
  family: 'topology',
  revision: 'topology-rev-12',
  cursor: '5',
  status: 'applied',
};
const OBSERVATION = {
  state: 'ready',
  observedAt: '2026-09-30T10:00:00.000Z',
  staleAfterMs: 60_000,
};
const READINESS = {
  association: {
    tenantId: 'tenant-a',
    connectorAgentId: 'agent-a',
    serviceClientId: 'ai-client-a',
    associationVersion: 7,
    enabled: true,
  },
  connector: OBSERVATION,
  mqttSubscription: OBSERVATION,
  localRelay: OBSERVATION,
  aiWorker: OBSERVATION,
  cameraInput: OBSERVATION,
  appliedConfiguration: OBSERVATION,
  result: OBSERVATION,
  evidence: OBSERVATION,
  pendingJobs: 0,
  effectiveMode: 'mqtt_wakeup',
};

function query(value: unknown, error?: unknown) {
  const result = {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: error ? jest.fn().mockRejectedValue(error) : jest.fn().mockResolvedValue(value),
  };
  return result;
}

type MockQuery = ReturnType<typeof query>;
type OneRecordQuery = jest.Mock<MockQuery, [filter: Record<string, unknown>]>;
type UpdateRecordQuery = jest.Mock<
  MockQuery,
  [
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: Record<string, unknown>,
  ]
>;

describe('AiSyncReportService', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  let reports: { findOne: OneRecordQuery; findOneAndUpdate: UpdateRecordQuery };
  let events: { findOne: OneRecordQuery };
  let service: AiSyncReportService;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'topology-internal-test';
    reports = {
      findOne: jest.fn<MockQuery, [Record<string, unknown>]>().mockReturnValue(query(null)),
      findOneAndUpdate: jest
        .fn<
          MockQuery,
          [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>?]
        >()
        .mockReturnValue(query(null)),
    };
    events = {
      findOne: jest
        .fn<MockQuery, [Record<string, unknown>]>()
        .mockReturnValueOnce(query({ seq: 2 }))
        .mockReturnValueOnce(query({ seq: 9 })),
    };
    service = new AiSyncReportService(reports as never, events as never);
  });

  afterEach(() => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    jest.restoreAllMocks();
  });

  const send = (reportType: 'applied' | 'readiness', report: unknown) =>
    service.record({
      tenantId: 'tenant-a',
      serviceClientId: 'ai-client-a',
      reportType,
      report,
      internalToken: 'topology-internal-test',
    });

  it('records a current topology cursor as an explicit publication acknowledgement', async () => {
    await expect(send('applied', APPLIED)).resolves.toEqual({ accepted: true, idempotent: false });
    expect(reports.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        serviceClientId: 'ai-client-a',
        associationVersion: 7,
        reportType: 'applied',
        reportKey: 'topology',
        $or: [{ orderingValue: { $lt: 5 } }, { orderingValue: { $exists: false } }],
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          orderingValue: 5,
          appliedRevision: 'topology-rev-12',
          report: APPLIED,
        }),
      }),
      expect.objectContaining({ upsert: true, new: true }),
    );
  });

  it('records rejection without replacing or inventing the last applied revision', async () => {
    const rejection = {
      ...APPLIED,
      cursor: '6',
      revision: 'topology-rev-bad',
      status: 'rejected',
      reason: 'invalid_configuration',
    };
    await expect(send('applied', rejection)).resolves.toEqual({
      accepted: true,
      idempotent: false,
    });
    const update = reports.findOneAndUpdate.mock.calls[0][1];
    expect(update.$set).toEqual(expect.objectContaining({ orderingValue: 6, report: rejection }));
    expect(update.$set).not.toHaveProperty('appliedRevision');
  });

  it('returns snapshot recovery for an expired cursor and rejects noncanonical cursors', async () => {
    await expect(send('applied', { ...APPLIED, cursor: '0' })).rejects.toBeInstanceOf(
      GoneException,
    );
    await expect(send('applied', { ...APPLIED, cursor: '05' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(reports.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('does not let a lower cursor replace the latest opaque revision', async () => {
    reports.findOne
      .mockReturnValueOnce(
        query({
          report: { ...APPLIED, cursor: '6', revision: 'topology-rev-13' },
          orderingValue: 6,
        }),
      )
      .mockReturnValueOnce(
        query({
          report: { ...APPLIED, cursor: '6', revision: 'topology-rev-13' },
          orderingValue: 6,
        }),
      );
    reports.findOneAndUpdate.mockReturnValueOnce(query(null, { code: 11000 }));

    await expect(
      send('applied', { ...APPLIED, cursor: '5', revision: 'topology-rev-11' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('treats an exact retry as idempotent', async () => {
    reports.findOne.mockReturnValueOnce(query({ report: APPLIED }));
    await expect(send('applied', APPLIED)).resolves.toEqual({ accepted: true, idempotent: true });
    expect(reports.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('refuses a conflicting opaque revision on the same cursor', async () => {
    const current = { ...APPLIED, revision: 'topology-rev-13' };
    reports.findOne
      .mockReturnValueOnce(query({ report: current, orderingValue: 5 }))
      .mockReturnValueOnce(query({ report: current, orderingValue: 5 }));
    reports.findOneAndUpdate.mockReturnValueOnce(query(null, { code: 11000 }));

    await expect(
      send('applied', { ...APPLIED, revision: 'topology-rev-12' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('stores aggregate readiness using its newest observed time', async () => {
    await expect(send('readiness', READINESS)).resolves.toEqual({
      accepted: true,
      idempotent: false,
    });
    expect(reports.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        reportType: 'readiness',
        reportKey: 'aggregate',
        $or: [
          { orderingValue: { $lt: Date.parse(OBSERVATION.observedAt) } },
          { orderingValue: { $exists: false } },
        ],
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          orderingValue: Date.parse(OBSERVATION.observedAt),
          report: READINESS,
        }),
      }),
      expect.objectContaining({ upsert: true }),
    );
  });

  it('uses receipt time when every readiness component has unknown freshness', async () => {
    const receiptTime = 1_790_762_400_000;
    jest.spyOn(Date, 'now').mockReturnValue(receiptTime);
    const unknownReadiness = {
      ...READINESS,
      connector: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
      mqttSubscription: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
      localRelay: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
      aiWorker: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
      cameraInput: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
      appliedConfiguration: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
      result: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
      evidence: { state: 'unknown', observedAt: null, staleAfterMs: 60_000 },
    };

    await expect(send('readiness', unknownReadiness)).resolves.toEqual({
      accepted: true,
      idempotent: false,
    });
    expect(reports.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({ orderingValue: receiptTime }),
      }),
      expect.any(Object),
    );
  });

  it('does not overwrite readiness with an older observation watermark', async () => {
    const latest = {
      ...READINESS,
      connector: { ...OBSERVATION, observedAt: '2026-09-30T11:00:00.000Z' },
    };
    reports.findOne
      .mockReturnValueOnce(
        query({ report: latest, orderingValue: Date.parse('2026-09-30T11:00:00.000Z') }),
      )
      .mockReturnValueOnce(
        query({ report: latest, orderingValue: Date.parse('2026-09-30T11:00:00.000Z') }),
      );
    reports.findOneAndUpdate.mockReturnValueOnce(query(null, { code: 11000 }));

    await expect(send('readiness', READINESS)).rejects.toBeInstanceOf(ConflictException);
  });
});
