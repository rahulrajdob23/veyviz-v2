jest.mock('../domains/internal-service-jwt', () => ({ requireInternalServiceJwt: jest.fn() }));
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { requireInternalServiceJwt } from '../domains/internal-service-jwt';
import { ForensicsDomainService } from '../domains/forensics/forensics.service';
import { ForensicsOwnerFacade } from '../domains/forensics/forensics-owner.facade';
import type { ForensicsSearchRecord } from './forensics.types';

describe('Forensics upload owner boundary', () => {
  const originalEnv = { ...process.env };
  const request = { searchId: 'search-1', taskId: 'task-1', resultId: 'result-1', requestId: 'upload-1',
    kind: 'frame' as const, contentType: 'image/jpeg' as const, byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' };
  beforeEach(() => {
    process.env.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON = JSON.stringify({ 'tenant-a': 'client-a' });
    process.env.FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON = JSON.stringify({ 'tenant-a': {
      bucket: 'private-evidence', policyId: 'existing-policy', retentionDays: 30, bindingRef: 'synthetic-policy-receipt',
    } });
    jest.mocked(requireInternalServiceJwt).mockResolvedValue({ purpose: 'test', tenantId: 'tenant-a',
      requestedBy: { sub: 'client-a', principalType: 'client' } });
  });
  afterEach(() => { process.env = { ...originalEnv }; jest.clearAllMocks(); });
  function setup() {
    const search = { id: 'search-1', tenantId: 'tenant-a', tasks: [{ taskId: 'task-1', status: 'running',
      internalStatus: 'running', assignedCallbackClientId: 'client-a', callbackAssignmentVersion: 1 }] } as ForensicsSearchRecord;
    const updateSearch = jest.fn(async (_tenant: string, _id: string, mutate: (value: ForensicsSearchRecord) => ForensicsSearchRecord) => mutate(search));
    const facade = Object.create(ForensicsOwnerFacade.prototype) as ForensicsOwnerFacade;
    const owner = new ForensicsDomainService({ updateSearch } as never, {} as never, {} as never, facade, {} as never);
    return { owner, search, updateSearch };
  }
  it('persists reserve and completion under tenant-scoped transactions and purpose-pinned JWT checks', async () => {
    const { owner, search, updateSearch } = setup();
    const envelope = { tenantId: 'tenant-a', body: request };
    const reserved = await owner.evidenceUpload(envelope, 'reserve');
    expect(requireInternalServiceJwt).toHaveBeenLastCalledWith(envelope, { expectedPurpose: 'forensics.evidence-upload.reserve' });
    expect(updateSearch).toHaveBeenCalledWith('tenant-a', 'search-1', expect.any(Function));
    expect(search.tasks[0].evidenceUploads).toHaveLength(1);
    const lookup = { searchId: request.searchId, taskId: request.taskId, requestId: request.requestId };
    const completed = await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup,
      metadata: { byteLength: request.byteLength, contentType: request.contentType, md5: request.md5, generation: '1', timeCreated: '2026-10-15T00:05:00.000Z' } } }, 'complete');
    expect(completed.data.completedAt).toBeDefined();
    expect(completed.data.locator).toBe(reserved.data.locator);
  });
  it('refuses verified tenant mismatch, wrong configured client and caller completion claims before mutation', async () => {
    const { owner, updateSearch } = setup();
    await expect(owner.evidenceUpload({ tenantId: 'tenant-b', body: request }, 'reserve')).rejects.toThrow(BadRequestException);
    jest.mocked(requireInternalServiceJwt).mockResolvedValue({ purpose: 'test', tenantId: 'tenant-a',
      requestedBy: { sub: 'client-b', principalType: 'client' } });
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: request }, 'reserve')).rejects.toThrow(ForbiddenException);
    expect(updateSearch).not.toHaveBeenCalled();
  });
  it('rechecks active assignment inside the owner transaction on completion', async () => {
    const { owner, search } = setup();
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: request }, 'reserve');
    search.tasks[0].internalStatus = 'cancelled';
    const lookup = { searchId: request.searchId, taskId: request.taskId, requestId: request.requestId };
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup,
      metadata: { byteLength: request.byteLength, contentType: request.contentType, md5: request.md5, generation: '1', timeCreated: '2026-10-15T00:05:00.000Z' } } }, 'complete')).rejects.toThrow(ConflictException);
    expect(search.tasks[0].evidenceUploads?.[0].completedAt).toBeUndefined();
  });
});
