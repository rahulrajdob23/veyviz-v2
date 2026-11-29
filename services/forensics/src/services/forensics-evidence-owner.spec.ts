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
    const search = { id: 'search-1', tenantId: 'tenant-a', source: { type: 'recording', recordingId: 'rec-1', cameraId: 'cam-1' }, tasks: [{ taskId: 'task-1', status: 'running',
      internalStatus: 'running', assignedCallbackClientId: 'client-a', callbackAssignmentVersion: 1 }] } as ForensicsSearchRecord;
    const updateSearch = jest.fn(async (_tenant: string, _id: string, mutate: (value: ForensicsSearchRecord) => ForensicsSearchRecord) => mutate(search));
    const facade = Object.create(ForensicsOwnerFacade.prototype) as ForensicsOwnerFacade;
    const owner = new ForensicsDomainService({ getSearch: async () => search, updateSearch } as never, {} as never, {} as never, facade, {} as never);
    return { owner, search, updateSearch };
  }
  const lookup = { searchId: request.searchId, taskId: request.taskId, requestId: request.requestId };
  const attemptId = '11111111-1111-4111-8111-111111111111';
  const operationId = '22222222-2222-4222-8222-222222222222';
  async function issue(owner: ForensicsDomainService) {
    const initialized = await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, attemptId } }, 'initialize');
    const session = { version: 1 as const, protocol: 'gcs-resumable-v1' as const,
      bindingHash: initialized.data.nativeInit!.bindingHash, sessionHash: 'sha256:' + 'b'.repeat(64),
      targetHash: 'sha256:' + 'c'.repeat(64), nonce: '33333333-3333-4333-8333-333333333333' };
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, attemptId, session } }, 'issued');
    return { nativeWriteSettled: true as const, protocol: session.protocol, bindingHash: session.bindingHash,
      sessionHash: session.sessionHash, sizeBytes: request.byteLength, contentType: request.contentType,
      md5Base64: request.md5, version: '1', timeCreated: '2026-10-15T00:05:00.000Z' };
  }
  it('persists reserve and completion under tenant-scoped transactions and purpose-pinned JWT checks', async () => {
    const { owner, search, updateSearch } = setup();
    const envelope = { tenantId: 'tenant-a', body: request };
    const reserved = await owner.evidenceUpload(envelope, 'reserve');
    expect(requireInternalServiceJwt).toHaveBeenLastCalledWith(envelope, { expectedPurpose: 'forensics.evidence-upload.reserve' });
    expect(updateSearch).toHaveBeenCalledWith('tenant-a', 'search-1', expect.any(Function), { evidenceWrite: true });
    expect(search.tasks[0].evidenceUploads).toHaveLength(1);
    expect(reserved.data.cameraId).toBe('cam-1');
    const receipt = await issue(owner);
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId } }, 'begin-complete');
    const completed = await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId, receipt } }, 'complete');
    expect(completed.data.completedAt).toBeDefined();
    expect(completed.data.nativeCompletion).toEqual(receipt);
    expect(completed.data.generation).toBe('1');
    expect(completed.data.locator).toBe(reserved.data.locator);
    expect(requireInternalServiceJwt).toHaveBeenLastCalledWith(expect.any(Object), { expectedPurpose: 'forensics.evidence-upload.complete' });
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
    const receipt = await issue(owner);
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId } }, 'begin-complete');
    search.tasks[0].internalStatus = 'cancelled';
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId, receipt } }, 'complete')).rejects.toThrow(ConflictException);
    expect(search.tasks[0].evidenceUploads?.[0].completedAt).toBeUndefined();
  });

  it('honors the original pinned webhook recipient after the tenant default changes and refuses inbox tasks', async () => {
    const { owner, search, updateSearch } = setup();
    search.tasks[0].target = 'processor';
    process.env.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON = JSON.stringify({ 'tenant-a': 'client-new' });
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: request }, 'reserve')).resolves.toMatchObject({
      data: { cameraId: 'cam-1' },
    });
    search.tasks[0].target = 'ai_inbox';
    const attempts = updateSearch.mock.calls.length;
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: request }, 'reserve')).rejects.toThrow(/do not accept processor callbacks/);
    expect(updateSearch).toHaveBeenCalledTimes(attempts);
  });

  it('does not clear a reserved native initialization after elapsed time or duplicate requests', async () => {
    const { owner, search } = setup();
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: request }, 'reserve');
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, attemptId } }, 'initialize');
    search.tasks[0].evidenceUploads![0].nativeInit!.startedAt = Date.now() - 3600000;
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, attemptId: operationId } }, 'initialize')).rejects.toThrow(ConflictException);
    expect(search.tasks[0].evidenceUploads![0].nativeInit).toMatchObject({ attemptId, state: 'reserved' });
    expect(search.tasks[0].evidenceUploads![0].nativeSession).toBeUndefined();
  });

  it('settles native recovery without approving evidence when format or policy verification failed', async () => {
    const { owner, search } = setup();
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: request }, 'reserve');
    const receipt = await issue(owner);
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId } }, 'begin-complete');
    const result = await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId, receipt } }, 'settle');
    expect(result.data.nativeInit?.state).toBe('completed');
    expect(result.data.nativeCompletion?.version).toBe('1');
    expect(result.data.completedAt).toBeUndefined();
    expect(search.tasks[0].evidenceUploads![0].generation).toBeUndefined();
  });

  it('refuses stale completion operations and receipt replacement while preserving the writer fence', async () => {
    const { owner, search } = setup();
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: request }, 'reserve');
    const receipt = await issue(owner);
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId } }, 'begin-complete');
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId: attemptId, receipt } }, 'complete')).rejects.toThrow(ConflictException);
    expect(search.tasks[0].evidenceUploads![0].nativeInit).toMatchObject({ operationId, state: 'completing' });
    await owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId, receipt } }, 'complete');
    await expect(owner.evidenceUpload({ tenantId: 'tenant-a', body: { lookup, operationId, receipt: { ...receipt, version: '2' } } }, 'complete')).rejects.toThrow(ConflictException);
    expect(search.tasks[0].evidenceUploads![0].nativeCompletion).toEqual(receipt);
  });
});
