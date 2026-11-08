import 'reflect-metadata';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { of, throwError } from 'rxjs';
import type { ForensicsEvidenceUploadGrant } from '@veyviz/contracts';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ForensicsNativeUploadVerificationError } from '../../services/storage.service';
import { ForensicsEvidenceDisposalInternalController } from './forensics-evidence-disposal.internal.controller';
import { ForensicsEvidenceDisposalService } from './forensics-evidence-disposal.service';

const bindingHash = `sha256:${'a'.repeat(64)}`, sessionHash = `sha256:${'b'.repeat(64)}`;
const session = { version: 1 as const, protocol: 's3-multipart-single-v1' as const, bindingHash, sessionHash,
  targetHash: `sha256:${'c'.repeat(64)}`, nonce: '11111111-1111-4111-8111-111111111111', uploadId: 'upload-a' };
const completion = { nativeWriteSettled: true as const, protocol: session.protocol, bindingHash, sessionHash,
  sizeBytes: 42, contentType: 'image/jpeg' as const, md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', version: 'version-a', timeCreated: '2026-11-08T00:00:00.000Z' };
const abort = { nativeWriteSettled: true as const, protocol: session.protocol, bindingHash, sessionHash, outcome: 'aborted' as const };
function grant(state: NonNullable<ForensicsEvidenceUploadGrant['nativeInit']>['state'] = 'aborting'): ForensicsEvidenceUploadGrant {
  return { tenantId: 'tenant-a', serviceClientId: 'revoked-client', cameraId: 'camera-a', bucket: 'evidence-private',
    objectKey: 'tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-request-a.jpg',
    locator: 'veyviz-evidence://object/evidence/tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-request-a.jpg',
    retentionPolicyRef: 'policy-a', retentionDays: 30, expiresAt: 1,
    request: { searchId: 'search-a', taskId: 'task-a', resultId: 'result-a', requestId: 'request-a', kind: 'frame', contentType: 'image/jpeg', byteLength: 42, md5: completion.md5Base64 },
    nativeInit: { attemptId: session.nonce, operationId: '22222222-2222-4222-8222-222222222222', bindingHash, state, startedAt: 1 }, nativeSession: session,
    storedObject: { provider: 's3', bindingId: 'evidence', bindingRevision: '1', tenantId: 'tenant-a', cameraId: 'camera-a', owner: 'forensics', objectKey: 'tenants/tenant-a/forensics/uploads/search-a/task-a/result-a/frame-request-a.jpg' } };
}
describe('private Forensics native disposal', () => {
  const env = { ...process.env };
  beforeEach(() => { process.env.TENANCY_SERVICE_HOST = 'tenancy-service'; process.env.TENANCY_SERVICE_PORT = '7015'; process.env.INTERNAL_SERVICE_TOKEN = 'core-test-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE; });
  afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });
  function setup() {
    const storage = { abortForensicsNativeUploadSession: jest.fn().mockResolvedValue(abort), reconcileForensicsNativeUploadSession: jest.fn().mockResolvedValue(completion), removeForensicsEvidence: jest.fn().mockResolvedValue('removed') };
    const service = new ForensicsEvidenceDisposalService(storage as never);
    const send = jest.fn().mockImplementation(() => of({ allowed: true, authorizedUntil: Date.now() + 10_000 }));
    Object.defineProperty(service, 'tenancy', { value: { send } });
    return { service, storage, send };
  }
  const input = (action: 'abort' | 'reconcile' | 'delete', value = grant()) => ({ tenantId: 'tenant-a', purgeId: 'purge-a', action, grant: value });
  it('exposes only the exact private route behind the existing core guard', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ForensicsEvidenceDisposalInternalController)).toBe('/api/internal/forensics');
    expect(Reflect.getMetadata(PATH_METADATA, ForensicsEvidenceDisposalInternalController.prototype.dispose)).toBe('evidence-disposal');
    expect(Reflect.getMetadata(GUARDS_METADATA, ForensicsEvidenceDisposalInternalController.prototype.dispose)).toEqual([InternalServiceGuard]);
    const dispose = jest.fn(); const controller = new ForensicsEvidenceDisposalInternalController({ dispose } as never); const request = input('abort');
    controller.dispose(request); expect(dispose).toHaveBeenCalledWith(request);
  });
  it('aborts an expired issued writer only under the current forensics operator phase, without vendor identity', async () => {
    const h = setup();
    await expect(h.service.dispose(input('abort'))).resolves.toEqual({ action: 'aborted', nativeAbort: abort });
    expect(h.send).toHaveBeenCalledWith({ cmd: 'tenancy.tenant.purge_authorize_owner' }, { tenantId: 'platform', targetTenantId: 'tenant-a', purgeId: 'purge-a', owner: 'forensics', internalToken: 'core-test-token' });
    expect(h.send.mock.invocationCallOrder[0]).toBeLessThan(h.storage.abortForensicsNativeUploadSession.mock.invocationCallOrder[0]);
    expect(h.storage.abortForensicsNativeUploadSession).toHaveBeenCalledWith(grant(), grant().storedObject, session, bindingHash);
  });
  it('preserves abort-raced completion as settlement rather than absence or display approval', async () => {
    const h = setup(); h.storage.abortForensicsNativeUploadSession.mockResolvedValue({ ...abort, outcome: 'completed', completion });
    await expect(h.service.dispose(input('abort'))).resolves.toEqual({ action: 'settled', nativeCompletion: completion });
    expect(h.storage.removeForensicsEvidence).not.toHaveBeenCalled();
  });
  it('reconciles completing state read-only, including unapproved but terminal native bytes', async () => {
    const h = setup(); h.storage.reconcileForensicsNativeUploadSession.mockRejectedValue(new ForensicsNativeUploadVerificationError(completion));
    await expect(h.service.dispose(input('reconcile', grant('completing')))).resolves.toEqual({ action: 'settled', nativeCompletion: completion });
    expect(h.storage.abortForensicsNativeUploadSession).not.toHaveBeenCalled(); expect(h.storage.removeForensicsEvidence).not.toHaveBeenCalled();
  });
  it('requires a persisted terminal receipt and sends its exact immutable version to specialized deletion', async () => {
    const h = setup(); const value = { ...grant('completed'), nativeCompletion: completion };
    await expect(h.service.dispose(input('delete', value))).resolves.toEqual({ action: 'removed' });
    expect(h.storage.removeForensicsEvidence).toHaveBeenCalledWith(value, { ...value.storedObject, version: completion.version }, expect.any(Function));
    h.storage.removeForensicsEvidence.mockResolvedValue('missing');
    await expect(h.service.dispose(input('delete', { ...grant('aborted'), nativeAbort: abort }))).resolves.toEqual({ action: 'missing' });
    expect(h.send).toHaveBeenCalledTimes(2);
  });
  it.each([{ allowed: false }, { allowed: true }, { allowed: true, authorizedUntil: 1 }, { allowed: true, authorizedUntil: Number.MAX_SAFE_INTEGER }])('denies missing, revoked or expired current operator proof before storage: %j', async proof => {
    const h = setup(); h.send.mockReturnValue(of(proof));
    await expect(h.service.dispose(input('abort'))).rejects.toThrow('Forensics purge authority denied');
    expect(h.storage.abortForensicsNativeUploadSession).not.toHaveBeenCalled();
  });
  it('holds unavailable proof and state/source forgery without exposing provider details', async () => {
    const h = setup(); h.send.mockReturnValue(throwError(() => new Error('private provider URL')));
    await expect(h.service.dispose(input('abort'))).rejects.toThrow('Forensics purge authority unavailable');
    await expect(h.service.dispose(input('abort', grant('completing')))).rejects.toThrow('state pending');
    await expect(h.service.dispose({ ...input('abort'), tenantId: 'tenant-b' })).rejects.toThrow();
    expect(h.storage.abortForensicsNativeUploadSession).not.toHaveBeenCalled();
  });
  it('holds changed receipts, retention failures and unknown absence instead of falsely removing metadata', async () => {
    const h = setup(); h.storage.abortForensicsNativeUploadSession.mockResolvedValue({ ...abort, sessionHash: `sha256:${'d'.repeat(64)}` });
    await expect(h.service.dispose(input('abort'))).rejects.toThrow('Forensics native disposal held');
    h.storage.removeForensicsEvidence.mockRejectedValue(new Error('secret provider URI'));
    await expect(h.service.dispose(input('delete', { ...grant('completed'), nativeCompletion: completion }))).rejects.toThrow('Forensics native disposal held');
  });
  it('rereads current authority after settlement and blocks deletion when the approving operator was revoked', async () => {
    const h = setup(); await h.service.dispose(input('abort')); h.send.mockReturnValue(of({ allowed: false }));
    await expect(h.service.dispose(input('delete', { ...grant('completed'), nativeCompletion: completion }))).rejects.toThrow('Forensics purge authority denied');
    expect(h.send).toHaveBeenCalledTimes(2); expect(h.storage.removeForensicsEvidence).not.toHaveBeenCalled();
  });
  it('passes a fresh proof callback for the final irreversible SDK boundary after slow metadata/retention reads', async () => {
    const h = setup(); const physicalDelete = jest.fn();
    h.storage.removeForensicsEvidence.mockImplementation(async (_grant, _reference, authorizeBeforeDelete) => {
      h.send.mockReturnValue(of({ allowed: false })); await authorizeBeforeDelete(); physicalDelete(); return 'removed';
    });
    await expect(h.service.dispose(input('delete', { ...grant('completed'), nativeCompletion: completion }))).rejects.toThrow('Forensics native disposal held');
    expect(h.send).toHaveBeenCalledTimes(2); expect(physicalDelete).not.toHaveBeenCalled();
  });
});
