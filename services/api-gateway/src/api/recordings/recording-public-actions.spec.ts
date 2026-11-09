jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { RecordingsService } from './recordings.service';
import { RecordingsController } from './recordings.controller';
import { MobileReadController } from '../mobile/mobile-read.controller';
import { MobileReadService } from '../mobile/mobile-read.service';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';

describe('Public recording retention and native delete boundaries', () => {
  const environment = process.env;
  const user = (): RequestUser => ({ sub: 'human-A', tenantId: 'tenant-A', principalType: 'user', authnMethod: 'bearer',
    roles: ['admin'], permissions: [], raw: { exp: Math.floor(Date.now() / 1000) + 60 } });
  beforeEach(() => { jest.clearAllMocks(); process.env = { ...environment, INTERNAL_SERVICE_TOKEN: 'unit-internal' }; delete process.env.INTERNAL_SERVICE_TOKEN_FILE; });
  afterEach(() => { process.env = environment; });
  function fixture(reply: unknown) {
    const send = jest.fn(() => of(reply));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send, close: jest.fn() });
    const resolver = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['resource-A']) };
    const issuer = { issueRecordingManualActionTicket: jest.fn().mockResolvedValue('signed-human-proof') };
    const service = new RecordingsService(resolver as never, issuer as never);
    return { service, send, resolver, issuer };
  }
  it('declares independent retention configure and native delete action requirements', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RecordingsController.prototype.configureRetention)).toEqual(['recording.retention.configure']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, MobileReadController.prototype.deleteRecording)).toEqual(['recording.files.delete']);
  });
  it('publishes only future-capture configuration with a human proof for the canonical camera', async () => {
    const reply = { revision: 2, effectiveFrom: new Date().toISOString(), enabled: true, retentionMs: 60000, appliesTo: 'future_captures' };
    const f = fixture(reply);
    expect(await f.service.configureRetention('resource-A', { expectedRevision: 1, enabled: true, retentionMs: 60000 }, 'tenant-A', user(), '127.0.0.1', 'policy-confirmation-A')).toEqual(reply);
    expect(f.send).toHaveBeenCalledWith({ cmd: 'recordings.retention.configure' }, expect.objectContaining({ tenantId: 'tenant-A', cameraId: 'resource-A',
      input: { expectedRevision: 1, enabled: true, retentionMs: 60000 }, actor: expect.objectContaining({ principalId: 'human-A', assertion: 'signed-human-proof', idempotencyKey: 'policy-confirmation-A' }) }));
    expect(f.issuer.issueRecordingManualActionTicket).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'recording.retention.configure', resourceId: 'resource-A' }));
  });
  it('rejects retroactive/hold-release fields and wrong-camera grants without owner mutation', async () => {
    const f = fixture({});
    for (const extra of [{ retroactive: true }, { releaseHold: true }, { mode: 'retention' }]) {
      await expect(f.service.configureRetention('resource-A', { expectedRevision: 1, enabled: true, retentionMs: 1, ...extra }, 'tenant-A', user())).rejects.toThrow();
    }
    expect(f.issuer.issueRecordingManualActionTicket).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled();
    f.resolver.resolveAllowedCameraIds.mockResolvedValueOnce(['other-camera']);
    await expect(f.service.configureRetention('resource-A', { expectedRevision: 1, enabled: false }, 'tenant-A', user())).rejects.toMatchObject({ status: 403 });
    expect(f.send).not.toHaveBeenCalled();
  });
  it('rejects untruthful configuration responses instead of reporting success', async () => {
    const f = fixture({ revision: 2, enabled: true, appliesTo: 'all_existing_footage' });
    await expect(f.service.configureRetention('resource-A', { expectedRevision: 1, enabled: true, retentionMs: 1 }, 'tenant-A', user())).rejects.toMatchObject({ status: 502 });
  });
  it.each(['pending', 'blocked'])('native deletion preserves a %s owner failure without a successful mobile envelope', async status => {
    const f = fixture({ deleted: false, status, operationId: 'operation-A', reasonCode: 'STORAGE_OBJECT_HELD' });
    const mobile = new MobileReadService({} as never, f.service);
    const controller = new MobileReadController(mobile, {} as never);
    await expect(controller.deleteRecording('tenant-A', 'recording-A', { id: 'request-A', headers: { 'idempotency-key': 'confirmation-A' }, ip: '127.0.0.1', user: user() } as never))
      .rejects.toMatchObject({ status: status === 'pending' ? 503 : 409 });
    expect(f.send).toHaveBeenCalledWith({ cmd: 'recordings.delete' }, expect.objectContaining({ actor: expect.objectContaining({ idempotencyKey: 'confirmation-A', sourceIp: '127.0.0.1' }) }));
  });
  it('native deletion wraps only a completed physical disposition and denies machine or expired callers', async () => {
    const receipt = { deleted: true, status: 'completed', operationId: 'operation-A' };
    const f = fixture(receipt);
    const controller = new MobileReadController(new MobileReadService({} as never, f.service), {} as never);
    expect(await controller.deleteRecording('tenant-A', 'recording-A', { id: 'request-A', headers: {}, user: user() } as never)).toMatchObject({ data: receipt });
    for (const actor of [{ ...user(), principalType: 'device' }, { ...user(), raw: { exp: 1 } }]) {
      await expect(controller.deleteRecording('tenant-A', 'recording-A', { headers: {}, user: actor } as never)).rejects.toMatchObject({ status: 403 });
    }
    expect(f.send).toHaveBeenCalledTimes(1);
  });
});
