import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { of } from 'rxjs';
import type { ForensicsEvidenceUploadGrant, ForensicsEvidenceUploadRequest, ForensicsNativeUploadCompletion, ForensicsNativeUploadSession } from '@veyviz/contracts';
import { verifyInternalServiceJwt } from '../../common/internal-service-jwt';
import { ForensicsNativeUploadVerificationError } from '../../services/storage.service';
import { ForensicsService } from './forensics.service';

jest.mock('../../common/production-observability', () => ({
  recordForensicsCallbackStatus: jest.fn(), recordForensicsProcessorDisabled: jest.fn(),
}));
const request: ForensicsEvidenceUploadRequest = { searchId: 'search-1', taskId: 'task-1', resultId: 'result-1',
  requestId: 'upload-1', kind: 'frame', contentType: 'image/jpeg', byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' };
const client = { sub: 'client-a', principalType: 'client' as const, principalIds: ['client-a'] };
const lookup = { searchId: request.searchId, taskId: request.taskId, requestId: request.requestId };
const bindingHash = 'sha256:' + 'a'.repeat(64);
const session: ForensicsNativeUploadSession = { version: 1, protocol: 'gcs-resumable-v1', bindingHash,
  sessionHash: 'sha256:' + 'b'.repeat(64), targetHash: 'sha256:' + 'c'.repeat(64),
  nonce: '33333333-3333-4333-8333-333333333333' };
const receipt: ForensicsNativeUploadCompletion = { nativeWriteSettled: true, protocol: session.protocol,
  bindingHash, sessionHash: session.sessionHash, sizeBytes: 42, contentType: 'image/jpeg',
  md5Base64: request.md5, version: '17', timeCreated: '2026-11-08T00:00:00.000Z' };
const grant = (): ForensicsEvidenceUploadGrant => ({ request, tenantId: 'tenant-a', cameraId: 'cam-1', serviceClientId: 'client-a',
  bucket: 'private-evidence', objectKey: 'tenants/tenant-a/forensics/uploads/search-1/task-1/result-1/frame-upload-1.jpg',
  locator: 'https://storage.googleapis.com/private-evidence/tenants/tenant-a/forensics/uploads/search-1/task-1/result-1/frame-upload-1.jpg',
  retentionPolicyRef: 'existing-tenant-policy', retentionDays: 30, expiresAt: Date.now() + 300000 });

describe('Gateway task-bound native evidence uploads', () => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env = { ...originalEnv, FORENSICS_SERVICE_JWT_SECRETS: 'current=synthetic-test-secret',
      FORENSICS_SERVICE_JWT_ACTIVE_KID: 'current', FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service',
      FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway', FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
      FORENSICS_ENABLED: 'true', FORENSICS_SEARCH_ENABLED: 'true' };
  });
  afterEach(() => { process.env = { ...originalEnv }; });
  function setup() {
    const current = grant();
    const storage = {
      createForensicsNativeUploadSession: jest.fn().mockResolvedValue({ url: 'https://upload.example/synthetic', method: 'PUT', headers: { 'content-type': 'image/jpeg' }, exp: current.expiresAt, session }),
      completeForensicsNativeUploadSession: jest.fn().mockResolvedValue(receipt),
      reconcileForensicsNativeUploadSession: jest.fn().mockResolvedValue(receipt),
    };
    const service = new ForensicsService(storage as never);
    const reply = (command: { cmd: string }, envelope: { body: any }) => {
      const body = envelope.body;
      switch (command.cmd) {
        case 'forensics.evidence-upload.initialize':
          if (current.nativeInit) throw new ConflictException('one native initialization already reserved');
          current.nativeInit = { attemptId: body.attemptId, bindingHash, startedAt: Date.now(), state: 'reserved' };
          break;
        case 'forensics.evidence-upload.issued':
          current.nativeSession = body.session; current.nativeInit!.state = 'issued'; break;
        case 'forensics.evidence-upload.begin-complete':
          current.nativeInit!.operationId = body.operationId; current.nativeInit!.state = 'completing'; break;
        case 'forensics.evidence-upload.settle':
        case 'forensics.evidence-upload.complete':
          current.nativeCompletion = body.receipt; current.nativeInit!.state = 'completed';
          if (command.cmd.endsWith('.complete')) { current.completedAt = Date.now(); current.generation = body.receipt.version; }
          break;
      }
      return of({ data: JSON.parse(JSON.stringify(current)) });
    };
    const send = jest.fn(reply);
    Object.defineProperty(service, 'client', { value: { send } });
    const issued = () => {
      current.nativeInit = { attemptId: '11111111-1111-4111-8111-111111111111', bindingHash, startedAt: Date.now(), state: 'issued' };
      current.nativeSession = session;
    };
    return { service, storage, send, current, reply, issued };
  }

  it('reserves once and durably binds the exact native descriptor before exposing its URL', async () => {
    const h = setup();
    const response = await h.service.createEvidenceUpload(request, 'tenant-a', client as never);
    expect(response).toMatchObject({ completed: false, uploadUrl: 'https://upload.example/synthetic', method: 'PUT', headers: { 'content-type': 'image/jpeg' } });
    expect(h.send.mock.calls.map(([command]) => command.cmd)).toEqual([
      'forensics.evidence-upload.reserve', 'forensics.evidence-upload.initialize', 'forensics.evidence-upload.issued',
    ]);
    expect(h.storage.createForensicsNativeUploadSession).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', cameraId: 'cam-1', nativeInit: expect.objectContaining({ state: 'reserved' }) }),
      expect.objectContaining({ provider: 'gcs', tenantId: 'tenant-a', cameraId: 'cam-1', owner: 'forensics', objectKey: h.current.objectKey }),
      bindingHash);
    expect(h.current.nativeSession).toEqual(session);
    expect(JSON.stringify(h.current)).not.toContain('https://upload.example');
    const [command, envelope] = h.send.mock.calls[0];
    const claims = await verifyInternalServiceJwt({ token: (envelope as unknown as { internalToken: string }).internalToken,
      audience: 'veyviz-forensics-service', expectedPurpose: command.cmd });
    expect(claims.tenantId).toBe('tenant-a'); expect(claims.requestedBy?.sub).toBe('client-a');
  });

  it('never exposes a URL when the owner fails to acknowledge the exact descriptor', async () => {
    const h = setup();
    h.send.mockImplementation((command, envelope) => command.cmd.endsWith('.issued')
      ? of({ data: { ...h.current, nativeInit: { ...h.current.nativeInit!, state: 'issued' }, nativeSession: { ...session, sessionHash: 'sha256:' + 'd'.repeat(64) } } }) : h.reply(command, envelope));
    await expect(h.service.createEvidenceUpload(request, 'tenant-a', client as never)).rejects.toThrow(ServiceUnavailableException);
    expect(h.storage.createForensicsNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(h.current.nativeInit?.state).toBe('reserved');
  });

  it('retains ambiguous initialization and refuses a second native session after a lost SDK reply', async () => {
    const h = setup(); h.storage.createForensicsNativeUploadSession.mockRejectedValue(new Error('lost SDK response'));
    await expect(h.service.createEvidenceUpload(request, 'tenant-a', client as never)).rejects.toThrow();
    expect(h.current.nativeInit?.state).toBe('reserved');
    await expect(h.service.createEvidenceUpload(request, 'tenant-a', client as never)).rejects.toThrow();
    expect(h.storage.createForensicsNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(h.current.nativeSession).toBeUndefined();
  });

  it('does not initialize again when descriptor persistence succeeded but its RPC reply was lost', async () => {
    const h = setup();
    h.send.mockImplementation((command, envelope) => {
      const response = h.reply(command, envelope);
      if (command.cmd.endsWith('.issued')) throw new ServiceUnavailableException('lost issued acknowledgment');
      return response;
    });
    await expect(h.service.createEvidenceUpload(request, 'tenant-a', client as never)).rejects.toThrow(ServiceUnavailableException);
    expect(h.current.nativeInit?.state).toBe('issued');
    expect(h.current.nativeSession).toEqual(session);
    await expect(h.service.createEvidenceUpload(request, 'tenant-a', client as never)).rejects.toThrow();
    expect(h.storage.createForensicsNativeUploadSession).toHaveBeenCalledTimes(1);
  });

  it('fences the native completion operation before SDK mutation and persists its terminal version receipt', async () => {
    const h = setup(); h.issued();
    await expect(h.service.completeEvidenceUpload(lookup, 'tenant-a', client as never)).resolves.toMatchObject({ completed: true });
    expect(h.send.mock.calls.map(([command]) => command.cmd)).toEqual([
      'forensics.evidence-upload.lookup', 'forensics.evidence-upload.begin-complete', 'forensics.evidence-upload.complete',
    ]);
    expect(h.send).toHaveBeenLastCalledWith({ cmd: 'forensics.evidence-upload.complete' }, expect.objectContaining({
      body: { lookup, operationId: h.current.nativeInit!.operationId, receipt },
    }));
    expect(h.storage.completeForensicsNativeUploadSession).toHaveBeenCalledWith(expect.objectContaining({
      nativeInit: expect.objectContaining({ state: 'completing', operationId: expect.any(String) }),
    }), expect.objectContaining({ cameraId: 'cam-1' }), session, bindingHash);
    expect(h.storage.reconcileForensicsNativeUploadSession).not.toHaveBeenCalled();
    expect(h.current.nativeCompletion?.version).toBe('17'); expect(h.current.generation).toBe('17');
  });

  it('only reconciles a lost completion on retries and never releases the fence by elapsed time', async () => {
    const h = setup(); h.issued(); h.storage.completeForensicsNativeUploadSession.mockRejectedValue(new Error('lost Complete receipt'));
    await expect(h.service.completeEvidenceUpload(lookup, 'tenant-a', client as never)).rejects.toThrow(ServiceUnavailableException);
    const operationId = h.current.nativeInit!.operationId;
    h.current.nativeInit!.startedAt = Date.now() - 3600000;
    await expect(h.service.completeEvidenceUpload(lookup, 'tenant-a', client as never)).resolves.toMatchObject({ completed: true });
    expect(h.storage.completeForensicsNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(h.storage.reconcileForensicsNativeUploadSession).toHaveBeenCalledTimes(1);
    expect(h.current.nativeInit!.operationId).toBe(operationId);
    expect(h.send.mock.calls.filter(([command]) => command.cmd.endsWith('.begin-complete'))).toHaveLength(1);
  });

  it('settles native recovery without display approval after policy or magic-byte rejection', async () => {
    const h = setup(); h.issued();
    h.storage.completeForensicsNativeUploadSession.mockRejectedValue(new ForensicsNativeUploadVerificationError(receipt));
    await expect(h.service.completeEvidenceUpload(lookup, 'tenant-a', client as never)).rejects.toThrow(ServiceUnavailableException);
    expect(h.send).toHaveBeenLastCalledWith({ cmd: 'forensics.evidence-upload.settle' }, expect.objectContaining({
      body: { lookup, operationId: h.current.nativeInit!.operationId, receipt },
    }));
    expect(h.current.nativeCompletion).toEqual(receipt); expect(h.current.completedAt).toBeUndefined();
    expect(h.send.mock.calls.some(([command]) => command.cmd === 'forensics.evidence-upload.complete')).toBe(false);
  });

  it('refuses human authority and wrong-tenant owner replies before native session creation', async () => {
    const h = setup();
    await expect(h.service.createEvidenceUpload(request, 'tenant-a', { ...client, principalType: 'user' } as never)).rejects.toThrow(ForbiddenException);
    expect(h.send).not.toHaveBeenCalled();
    await expect(h.service.createEvidenceUpload(request, 'tenant-b', client as never)).rejects.toThrow(ServiceUnavailableException);
    expect(h.storage.createForensicsNativeUploadSession).not.toHaveBeenCalled();
  });

  it('replays completed owner receipts without exposing another writer or reading provider bytes', async () => {
    const h = setup(); h.current.completedAt = Date.now() - 1000; h.current.generation = '17';
    const expected = { completed: true, evidenceUrl: h.current.locator, retentionPolicyRef: h.current.retentionPolicyRef };
    await expect(h.service.createEvidenceUpload(request, 'tenant-a', client as never)).resolves.toEqual(expected);
    await expect(h.service.completeEvidenceUpload(lookup, 'tenant-a', client as never)).resolves.toEqual(expected);
    expect(h.send).toHaveBeenCalledTimes(2);
    expect(h.storage.createForensicsNativeUploadSession).not.toHaveBeenCalled();
    expect(h.storage.completeForensicsNativeUploadSession).not.toHaveBeenCalled();
    expect(h.storage.reconcileForensicsNativeUploadSession).not.toHaveBeenCalled();
  });
});
