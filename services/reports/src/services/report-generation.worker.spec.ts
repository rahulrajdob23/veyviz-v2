import { createHash } from 'node:crypto';
import { ReportGenerationWorker } from './report-generation.worker';

const request = { tenantId: 'tenant-a', reportRunId: 'run-1', actorId: 'user-a',
  scope: { siteId: 'site-a', cameraIds: ['registry-a'], cameraAliases: [{ registryId: 'registry-a', aliases: ['camera-a', 'registry-a'] }],
    tenantWideAuthority: false, from: 0, to: 10_000, timezone: 'UTC' }, targetRevision: 7,
  locale: 'en', generatedAt: '2026-01-01T00:00:00.000Z', deadlineAt: '2099-01-01T00:00:00.000Z' };
const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
const cut = { scope: { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a', 'registry-a'], from: 0, to: 10_000, timezone: 'UTC' },
  ownerRevision: 7, baselineRevision: 4, capturedAt: '2025-12-31T23:00:00.000Z', events: [] };
const baseClaim = { tenantId: 'tenant-a', reportRunId: 'run-1', actorId: 'user-a', requestHash,
  request, deadlineAt: new Date(request.deadlineAt), leaseToken: 'lease-1' };
const authority = { generationScope: { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['registry-a'], tenantWideAuthority: false },
  cameraAliases: request.scope.cameraAliases };

function harness(state: 'waiting' | 'captured') {
  const claim = { ...baseClaim, state, ...(state === 'captured' ? { incidentCut: cut } : {}) };
  const requests = { expireDue: jest.fn(async () => false), claimCaptured: jest.fn(async () => state === 'captured' ? claim : null),
    claim: jest.fn(async () => state === 'waiting' ? claim : null), capture: jest.fn(async () => 'captured'),
    releaseWaiting: jest.fn(async () => undefined), finishAssembly: jest.fn(async () => undefined) };
  const reports = { buildTemplateData: jest.fn(async () => ({})) };
  const receipt = { requestHash, targetRevision: 7, cutHash: createHash('sha256').update(JSON.stringify(cut)).digest('hex') };
  const snapshots = { readRun: jest.fn(async () => ({ snapshot: { fixedCutReceipt: receipt } })) };
  const auth = { authorize: jest.fn(async () => authority) };
  const worker = new ReportGenerationWorker(requests as never, reports as never, snapshots as never, auth as never);
  return { worker, requests, reports, snapshots, auth, claim };
}

describe('ReportGenerationWorker', () => {
  it('reauthorizes before capturing a queued cut', async () => {
    const h = harness('waiting');
    await h.worker.processOnce();
    expect(h.auth.authorize).toHaveBeenCalledWith(request);
    expect(h.requests.capture).toHaveBeenCalledWith(h.claim);
    expect(h.reports.buildTemplateData).not.toHaveBeenCalled();
  });

  it('reattaches a captured cut and completes only after verifying its frozen receipt', async () => {
    const h = harness('captured');
    await h.worker.processOnce();
    expect(h.reports.buildTemplateData).toHaveBeenCalledWith(10_000, 'site-a', 'tenant-a', { locale: 'en' },
      expect.objectContaining({ reportRunId: 'run-1' }), undefined, undefined, authority.generationScope,
      { requestHash, targetRevision: 7, cut });
    expect(h.snapshots.readRun).toHaveBeenCalledWith('tenant-a', 'run-1');
    expect(h.requests.finishAssembly).toHaveBeenCalledWith(h.claim, true);
  });

  it('fails closed on changed camera authority or a mismatched frozen receipt', async () => {
    const h = harness('captured');
    h.auth.authorize.mockResolvedValueOnce({ ...authority, generationScope: { ...authority.generationScope, allowedCameraIds: ['other'] } });
    await expect(h.worker.processOnce()).rejects.toThrow('authority changed');
    expect(h.reports.buildTemplateData).not.toHaveBeenCalled();
    expect(h.requests.finishAssembly).toHaveBeenCalledWith(h.claim, false);
    const other = harness('captured');
    other.snapshots.readRun.mockResolvedValueOnce({ snapshot: { fixedCutReceipt: { requestHash, targetRevision: 8, cutHash: 'wrong' } } });
    await expect(other.worker.processOnce()).rejects.toThrow('receipt mismatch');
    expect(other.requests.finishAssembly).toHaveBeenCalledWith(other.claim, false);
  });
});
