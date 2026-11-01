import { createHash } from 'node:crypto';
import { ReportGenerationRequestsService } from './report-generation-requests.service';

const request = { tenantId: 'tenant-a', reportRunId: 'run-1', actorId: 'user-a',
  scope: { siteId: 'site-a', cameraIds: ['camera-a'], cameraAliases: [{ registryId: 'camera-a', aliases: ['camera-a'] }], tenantWideAuthority: false,
    from: 0, to: 10_000, timezone: 'UTC' }, targetRevision: 7, locale: 'en' as const, generatedAt: '2026-01-01T00:00:00.000Z', deadlineAt: '2099-01-01T00:00:00.000Z' };
const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
const claim = { tenantId: request.tenantId, reportRunId: request.reportRunId, actorId: request.actorId,
  requestHash, request, state: 'waiting' as const, deadlineAt: new Date(request.deadlineAt), leaseToken: 'lease-1' };

function harness(capture: (...args: any[]) => Promise<unknown>) {
  const requests = { createIndexes: jest.fn(async () => undefined), updateOne: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
    findOne: jest.fn(() => ({ lean: () => ({ exec: async () => claim }) })) };
  const projection = { captureFixedCut: jest.fn(capture) };
  return { requests, projection, service: new ReportGenerationRequestsService(requests as never, projection as never) };
}

describe('ReportGenerationRequestsService', () => {
  it('reattaches only to the same immutable actor and scope', async () => {
    const h = harness(async () => undefined);
    expect(await h.service.enqueue(request)).toEqual(claim);
    expect(await h.service.read('tenant-a', 'run-1', 'user-a')).toEqual(claim);
    await expect(h.service.enqueue({ ...request, actorId: 'other-user' })).rejects.toThrow('different actor or scope');
  });

  it('atomically requests refresh once and preserves first timestamps across an idempotent reconnect', async () => {
    let saved: any;
    const session = { withTransaction: async (operation: () => Promise<void>) => operation(), endSession: jest.fn(async () => undefined) };
    const query: any = { session: () => query, lean: () => query, exec: async () => saved ?? null };
    const requests = { db: { startSession: async () => session }, createIndexes: jest.fn(async () => undefined),
      findOne: jest.fn(() => query), create: jest.fn(async (rows: any[]) => { saved = rows[0]; }) };
    const projection = { requestRefresh: jest.fn(async () => undefined) };
    const service = new ReportGenerationRequestsService(requests as never, projection as never);
    const first = await service.enqueueInteractive(request);
    const reconnect = await service.enqueueInteractive({ ...request, generatedAt: '2026-01-02T00:00:00.000Z', deadlineAt: '2099-01-02T00:00:00.000Z' });
    expect(first.created).toBe(true); expect(reconnect.created).toBe(false);
    expect(reconnect.row.request).toEqual(request);
    expect(projection.requestRefresh).toHaveBeenCalledTimes(1);
    expect(projection.requestRefresh).toHaveBeenCalledWith('tenant-a', session);
    await expect(service.enqueueInteractive({ ...request, targetRevision: 8 })).rejects.toThrow('different actor or scope');
  });

  it('expires only the same actor waiting request when its deadline has elapsed', async () => {
    const findOneAndUpdate = jest.fn(() => ({ lean: () => ({ exec: async () => ({ state: 'expired' }) }) }));
    const service = new ReportGenerationRequestsService({ findOneAndUpdate } as never, {} as never);
    await expect(service.expireForActor('tenant-a', 'run-1', 'user-a')).resolves.toEqual({ state: 'expired' });
    expect(findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', reportRunId: 'run-1',
      actorId: 'user-a', state: 'waiting', deadlineAt: { $lte: expect.any(Date) } }),
      expect.objectContaining({ $set: { state: 'expired', failureReason: 'deadline_expired' } }), { new: true });
  });

  it('persists the scoped cut with the same transaction and live lease fence', async () => {
    const session = { id: 'session' };
    const cut = { ownerRevision: 7, scope: { tenantId: 'tenant-a', ...request.scope }, events: [] };
    const h = harness(async (_scope, _revision, persist) => persist(session, cut));
    expect(await h.service.capture(claim)).toBe('captured');
    expect(h.projection.captureFixedCut).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a', cameraIds: ['camera-a'], siteId: 'site-a',
    }), 7, expect.any(Function));
    expect(h.requests.updateOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', actorId: 'user-a',
      reportRunId: 'run-1', requestHash, leaseToken: 'lease-1', state: 'waiting' }),
      expect.objectContaining({ $set: { state: 'captured', incidentCut: cut } }), { session });
  });

  it.each(['watermark_pending', 'watermark_unavailable', 'fixed_cut_size_exceeded'])(
    'never substitutes another cut for %s', async reason => {
      const h = harness(async () => { throw new Error(reason); });
      const expected = reason === 'watermark_pending' ? 'waiting' : reason === 'watermark_unavailable' ? 'watermark_unavailable' : 'cut_unavailable';
      expect(await h.service.capture(claim)).toBe(expected);
      expect(h.requests.updateOne).not.toHaveBeenCalledWith(expect.anything(),
        expect.objectContaining({ $set: expect.objectContaining({ state: 'captured' }) }), expect.anything());
    },
  );

  it('uses owner-bound aliases for the authorized canonical camera, not the canonical ID alone', async () => {
    const aliasRequest = { ...request, scope: { ...request.scope, cameraAliases: [{ registryId: 'camera-a', aliases: ['local-a'] }] } };
    const aliasClaim = { ...claim, request: aliasRequest, requestHash: createHash('sha256').update(JSON.stringify(aliasRequest)).digest('hex') };
    const h = harness(async () => undefined);
    await h.service.capture(aliasClaim);
    expect(h.projection.captureFixedCut).toHaveBeenCalledWith(expect.objectContaining({ cameraIds: ['local-a'] }), 7, expect.any(Function));
  });

  it('rejects alias mappings that add an unauthorized canonical camera', async () => {
    const h = harness(async () => undefined);
    await expect(h.service.enqueue({ ...request, scope: { ...request.scope,
      cameraAliases: [{ registryId: 'other-camera', aliases: ['local-a'] }] } })).rejects.toThrow('alias scope is inconsistent');
  });

  it('rejects a changed request body before reading any facts', async () => {
    const h = harness(async () => undefined);
    await expect(h.service.capture({ ...claim, request: { ...request, targetRevision: 8 } })).rejects.toThrow('hash mismatch');
    expect(h.projection.captureFixedCut).not.toHaveBeenCalled();
  });
});
