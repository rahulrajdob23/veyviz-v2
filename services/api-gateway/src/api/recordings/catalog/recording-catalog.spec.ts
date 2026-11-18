import { GatewayRecordingCatalogService } from './recording-catalog.service';
import type { RequestUser } from '../../../auth/types';
import { throwError } from 'rxjs';
import { createInternalTcpClient } from '../../../common/internal-tcp-client';

jest.mock('../../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));

const user = { sub: 'human', tenantId: 'tenant-a', principalType: 'user', principalIds: ['group'], roles: ['viewer'], permissions: [] } as unknown as RequestUser;
describe('catalog Gateway current actor authority', () => {
  const previous = process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN_FILE;
  beforeAll(() => { process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN = 'test-only-owner-token'; delete process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN_FILE; });
  afterAll(() => {
    if (previous === undefined) delete process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN; else process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN = previous;
    if (previousFile === undefined) delete process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN_FILE; else process.env.RECORDINGS_INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  });
  it('resolves each owner and action independently without accepting browser scope', async () => {
    const resolve = jest.fn(async (_tenant: string, _type: string, _principals: string[], permission: string) => permission === 'recording.files.read' ? ['recording-camera'] : []);
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: resolve } as never);
    const send = jest.fn().mockResolvedValue({ data: [] });
    (service as unknown as { send: typeof send }).send = send;
    await service.list({ limit: 40, kind: 'all' }, 'tenant-a', { ...user, roles: ['admin'] }, '127.0.0.2');
    expect(resolve).toHaveBeenCalledTimes(4);
    expect(resolve).toHaveBeenCalledWith('tenant-a', 'user', ['human', 'group'], 'alerts.alerts.read', '127.0.0.2');
    const payload = send.mock.calls[0][1] as { authority: { recordingCameraIds: string[]; alertCameraIds: string[] }; tenantId: string };
    expect(payload).toMatchObject({ tenantId: 'tenant-a', authority: { recordingCameraIds: ['recording-camera'], alertCameraIds: [] } });
  });
  it.each(['viewer', 'admin'])('advertises Delete only for the existing eligible %s actor with a fresh canonical grant', async role => {
    const resolve = jest.fn(async (_tenant: string, _type: string, _principals: string[], permission: string) =>
      permission === 'recording.files.delete' ? ['canonical-camera'] : []);
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: resolve } as never);
    const send = jest.fn().mockResolvedValue({ data: [] });
    (service as unknown as { send: typeof send }).send = send;
    await service.list({ limit: 40, kind: 'all' }, 'tenant-a', { ...user, roles: [role] });
    expect(send.mock.calls[0][1].authority.deleteCameraIds).toEqual(role === 'admin' ? ['canonical-camera'] : []);
    expect(resolve.mock.calls.some(call => call[3] === 'recording.files.delete')).toBe(role === 'admin');
  });
  it.each([undefined, { ...user, tenantId: 'other' }, { ...user, principalType: 'device' }, { ...user, principalType: 'client' }])('rejects absent/wrong tenant or machine actor before IAM or owner calls', async actor => {
    const resolve = jest.fn();
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: resolve } as never);
    await expect(service.list({ limit: 40, kind: 'all' }, 'tenant-a', actor as RequestUser)).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
  });
  it('propagates unavailable IAM instead of presenting an empty authorized count', async () => {
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: jest.fn().mockRejectedValue(new Error('IAM unavailable')) } as never);
    await expect(service.list({ limit: 40, kind: 'all' }, 'tenant-a', user)).rejects.toThrow('IAM unavailable');
  });
  it('forwards opt-in clip metadata flags without changing the legacy lookup shape', async () => {
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue([]) } as never);
    const send = jest.fn().mockResolvedValue({});
    (service as unknown as { send: typeof send }).send = send;
    await service.read('alerts', 'clip', 'tenant-a', user);
    await service.read('alerts', 'clip', 'tenant-a', user, undefined,
      { includeFidelity: true, includeContinuousContext: true });
    expect(send.mock.calls[0][1]).not.toHaveProperty('includeFidelity');
    expect(send.mock.calls[0][1]).not.toHaveProperty('includeContinuousContext');
    expect(send.mock.calls[1][1]).toMatchObject({ includeFidelity: true, includeContinuousContext: true });
  });
  it('returns the same safe 404 for absent or denied catalog sources over RPC', async () => {
    const close = jest.fn();
    const send = jest.fn(() => throwError(() => ({ statusCode: 404, message: 'private owner details' })));
    jest.mocked(createInternalTcpClient).mockReturnValueOnce({ send, close } as never)
      .mockReturnValueOnce({ send, close } as never);
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue([]) } as never);
    await expect(service.read('alerts', 'missing-clip', 'tenant-a', user))
      .rejects.toMatchObject({ status: 404, message: 'Catalog source not found' });
    await expect(service.events('alerts', 'outside-scope', { limit: 10 }, 'tenant-a', user))
      .rejects.toMatchObject({ status: 404, message: 'Catalog source not found' });
    expect(close).toHaveBeenCalledTimes(2);
  });
  it('does not replace a failing catalog owner or list route with a missing source result', async () => {
    const upstreamMiss = { statusCode: 404, message: 'upstream route missing' };
    const upstreamDown = new Error('upstream unavailable');
    const send = jest.fn()
      .mockReturnValueOnce(throwError(() => upstreamMiss))
      .mockReturnValueOnce(throwError(() => upstreamDown));
    const close = jest.fn();
    jest.mocked(createInternalTcpClient).mockReturnValueOnce({ send, close } as never)
      .mockReturnValueOnce({ send, close } as never);
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue([]) } as never);
    await expect(service.list({ limit: 10, kind: 'all' }, 'tenant-a', user)).rejects.toBe(upstreamMiss);
    await expect(service.read('alerts', 'clip', 'tenant-a', user)).rejects.toBe(upstreamDown);
    expect(close).toHaveBeenCalledTimes(2);
  });
  it('forwards a canonical camera window with freshly resolved independent Alert scope and no invented source ID', async () => {
    const resolve = jest.fn(async (_tenant: string, _type: string, _principals: string[], permission: string) => permission === 'alerts.alerts.read' ? ['canonical-camera'] : []);
    const service = new GatewayRecordingCatalogService({ resolveAllowedCameraIds: resolve } as never);
    const send = jest.fn().mockResolvedValue({ data: [] });
    (service as unknown as { send: typeof send }).send = send;
    await service.windowEvents({ cameraId: 'canonical-camera', from: 0, to: 0, limit: 100 }, 'tenant-a', user, '127.0.0.2');
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith('tenant-a', 'user', ['human', 'group'], 'alerts.alerts.read', '127.0.0.2');
    const payload = send.mock.calls[0][1];
    expect(payload).toMatchObject({ tenantId: 'tenant-a', authority: { recordingCameraIds: [], alertCameraIds: ['canonical-camera'] }, query: { cameraId: 'canonical-camera', from: 0, to: 0 } });
    expect(payload.sourceId).toBeUndefined(); expect(payload.owner).toBeUndefined();
  });
});
