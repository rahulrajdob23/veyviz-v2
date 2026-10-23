import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { of } from 'rxjs';
import type { ForensicsEvidenceUploadGrant, ForensicsEvidenceUploadRequest } from '@veyviz/contracts';
import { verifyInternalServiceJwt } from '../../common/internal-service-jwt';
import { ForensicsService } from './forensics.service';

jest.mock('../../common/production-observability', () => ({
  recordForensicsCallbackStatus: jest.fn(), recordForensicsProcessorDisabled: jest.fn(),
}));
const request: ForensicsEvidenceUploadRequest = { searchId: 'search-1', taskId: 'task-1', resultId: 'result-1',
  requestId: 'upload-1', kind: 'frame', contentType: 'image/jpeg', byteLength: 42, md5: 'AAAAAAAAAAAAAAAAAAAAAA==' };
const client = { sub: 'client-a', principalType: 'client' as const, principalIds: ['client-a'] };
const grant = (): ForensicsEvidenceUploadGrant => ({ request, tenantId: 'tenant-a', serviceClientId: 'client-a',
  bucket: 'private-evidence', objectKey: 'tenants/tenant-a/forensics/search-1/task-1/result-1/frame-upload-1.jpg',
  locator: 'https://storage.googleapis.com/private-evidence/tenants/tenant-a/forensics/search-1/task-1/result-1/frame-upload-1.jpg',
  retentionPolicyRef: 'existing-tenant-policy', retentionDays: 30,
  expiresAt: Date.now() + 300000 });

describe('Gateway task-bound evidence uploads', () => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env = { ...originalEnv, FORENSICS_SERVICE_JWT_SECRETS: 'current=synthetic-test-secret',
      FORENSICS_SERVICE_JWT_ACTIVE_KID: 'current', FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service',
      FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway', FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
      FORENSICS_ENABLED: 'true', FORENSICS_SEARCH_ENABLED: 'true' };
  });
  afterEach(() => { process.env = { ...originalEnv }; });
  function setup() {
    const storage = { createForensicsEvidenceUploadUrl: jest.fn(async () => ({ uploadUrl: 'https://upload.example/synthetic', method: 'PUT' })),
      inspectForensicsEvidenceObject: jest.fn(async () => ({ byteLength: 42, contentType: request.contentType, md5: request.md5, generation: '1', timeCreated: '2026-10-15T00:05:00.000Z' })) };
    const service = new ForensicsService(storage as never);
    const send = jest.fn(() => of({ data: grant() }));
    Object.defineProperty(service, 'client', { value: { send } });
    return { service, storage, send };
  }
  it('signs only the owner reservation with tenant/principal/purpose-bound authority', async () => {
    const { service, storage, send } = setup();
    const response = await service.createEvidenceUpload(request, 'tenant-a', client as never);
    expect(response.completed).toBe(false);
    expect(storage.createForensicsEvidenceUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', request }));
    const [command, envelope] = send.mock.calls[0] as unknown as [{ cmd: string }, { internalToken: string }];
    expect(command.cmd).toBe('forensics.evidence-upload.reserve');
    const claims = await verifyInternalServiceJwt({ token: envelope.internalToken, audience: 'veyviz-forensics-service',
      expectedPurpose: command.cmd });
    expect(claims.tenantId).toBe('tenant-a');
    expect(claims.requestedBy?.sub).toBe('client-a');
  });
  it('reauthorizes and verifies metadata before owner completion', async () => {
    const { service, storage, send } = setup();
    const response = await service.completeEvidenceUpload({ searchId: request.searchId, taskId: request.taskId, requestId: request.requestId }, 'tenant-a', client as never);
    expect(response.completed).toBe(true);
    expect(storage.inspectForensicsEvidenceObject).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenNthCalledWith(2, { cmd: 'forensics.evidence-upload.complete' }, expect.objectContaining({
      body: { lookup: { searchId: request.searchId, taskId: request.taskId, requestId: request.requestId },
        metadata: { byteLength: 42, contentType: request.contentType, md5: request.md5, generation: '1', timeCreated: '2026-10-15T00:05:00.000Z' } } }));
  });
  it('refuses human authority and wrong-tenant owner replies before signing', async () => {
    const { service, storage, send } = setup();
    await expect(service.createEvidenceUpload(request, 'tenant-a', { ...client, principalType: 'user' } as never)).rejects.toThrow(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
    await expect(service.createEvidenceUpload(request, 'tenant-b', client as never)).rejects.toThrow(ServiceUnavailableException);
    expect(storage.createForensicsEvidenceUploadUrl).not.toHaveBeenCalled();
  });
  it('reuses completed reservations without issuing a new writer URL', async () => {
    const { service, storage, send } = setup();
    send.mockReturnValue(of({ data: { ...grant(), completedAt: Date.now(), generation: '1' } }));
    await expect(service.createEvidenceUpload(request, 'tenant-a', client as never)).resolves.toEqual({ completed: true,
      evidenceUrl: grant().locator, retentionPolicyRef: 'existing-tenant-policy' });
    expect(storage.createForensicsEvidenceUploadUrl).not.toHaveBeenCalled();
  });
  it('returns the completed owner receipt after retention cleanup without another storage read or completion effect', async () => {
    const { service, storage, send } = setup();
    send.mockReturnValue(of({ data: { ...grant(), completedAt: Date.now() - 1000, generation: '1' } }));
    await expect(service.completeEvidenceUpload({ searchId: request.searchId, taskId: request.taskId, requestId: request.requestId },
      'tenant-a', client as never)).resolves.toEqual({ completed: true, evidenceUrl: grant().locator, retentionPolicyRef: 'existing-tenant-policy' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(storage.inspectForensicsEvidenceObject).not.toHaveBeenCalled();
  });
});
