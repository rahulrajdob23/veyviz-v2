import {DeliveryOutboxService} from './delivery-outbox.service';

type ModelRecord = Record<string, unknown>;

function execResult<T>(value: T) {
  return { exec: jest.fn(async () => value) };
}

function createHarness() {
  const createdJobs: ModelRecord[] = [];
  const createdAttempts: ModelRecord[] = [];
  const jobModel = {
    db: { startSession: jest.fn() },
    create: jest.fn(async (row: ModelRecord) => {
      const record = {
        _id: `job-${createdJobs.length + 1}`,
        ...row,
        toObject() {
          return { ...this };
        },
      };
      createdJobs.push(record);
      return record;
    }),
    findOne: jest.fn(() => execResult<ModelRecord | null>(null)),
    find: jest.fn(() => execResult<ModelRecord[]>([])),
    findOneAndUpdate: jest.fn(
      (query?: ModelRecord, update?: ModelRecord, options?: ModelRecord) => {
        void query;
        void update;
        void options;
        return execResult<ModelRecord | null>(null);
      },
    ),
    updateOne: jest.fn(() => execResult({ matchedCount: 1, modifiedCount: 1 })),
    updateMany: jest.fn(() =>
      execResult({ matchedCount: 1, modifiedCount: 1 }),
    ),
    countDocuments: jest.fn((query?: ModelRecord) => {
      void query;
      return execResult(0);
    }),
  };
  const attemptModel = {
    create: jest.fn(async (row: ModelRecord) => {
      createdAttempts.push(row);
      return row;
    }),
    updateOne: jest.fn(() => execResult({ matchedCount: 1, modifiedCount: 1 })),
  };
  return {
    attemptModel,
    createdAttempts,
    createdJobs,
    jobModel,
    service: new DeliveryOutboxService(
      jobModel as never,
      attemptModel as never,
    ),
  };
}

function claimedJob(overrides: ModelRecord = {}) {
  const createdAt = new Date('2026-07-04T08:00:00.000Z');
  return {
    _id: 'job-1',
    tenantId: 'tenant-a',
    sourceDomain: 'alerts',
    sourceId: 'alert-1',
    recipientHash: 'sha256:recipient',
    recipientMasked: 'o***s@example.com',
    channel: 'email',
    provider: 'smtp',
    status: 'sending',
    idempotencyKey: 'sha256:storage-key',
    providerRequestKey: 'veyviz-provider-key',
    providerAcceptanceState: 'pending',
    payload: { to: 'ops@example.com', subject: 'Alert' },
    payloadSummary: { hasSubject: true },
    attemptCount: 1,
    maxAttempts: 3,
    claimToken: 'claim-token',
    claimedAt: createdAt,
    claimExpiresAt: new Date('2026-07-04T08:00:30.000Z'),
    retryAfter: createdAt,
    expiresAt: new Date('2026-12-31T08:00:00.000Z'),
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe('DeliveryOutboxService pending demand',()=>{
  it('retains pending demand when its scheduled turn overlaps an active empty drain', async () => {
    const {jobModel,service}=createHarness();
    let entered!:()=>void,release!:()=>void;
    const waiting=new Promise<void>(resolve=>{entered=resolve;});
    const resume=new Promise<void>(resolve=>{release=resolve;});
    const job=claimedJob({sourceDomain:'reports',expiresAt:new Date(Date.now()+60000)});
    const adapter={channel:'email' as const,provider:'smtp' as const,
      send:jest.fn(async()=>({providerMessageId:'fixture-pending-demand'}))};
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce({exec:jest.fn(async()=>{entered();await resume;return null;})})
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(job));
    service.registerAdapter(adapter);
    const first=service.processDueJobs();
    try {
      await waiting;service.registerAdapter(adapter);
      await new Promise<void>(resolve=>setImmediate(resolve));
      expect(adapter.send).not.toHaveBeenCalled();
      release();await first;
      await new Promise<void>(resolve=>setImmediate(resolve));
      expect(adapter.send).toHaveBeenCalledTimes(1);
    } finally {release();await first;service.onModuleDestroy();}
  });
});
