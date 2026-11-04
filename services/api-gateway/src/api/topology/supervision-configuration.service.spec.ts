jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
import { of, Subject } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { RequestUser } from '../../auth/types';
import { SupervisionConfigurationService } from './supervision-configuration.service';

const user: RequestUser = { sub: 'user-a', tenantId: 'tenant-a', principalType: 'user', principalIds: ['user-a'], roles: ['viewer'], permissions: [], raw: {} };
const configuration = { configId: 'config', name: 'Private configuration', siteId: 'site',
  cameras: [{ registryId: 'camera-a', geometryRevisionId: 'geometry' }], policyId: 'policy', workflowId: 'workflow' };
const view = { configuration, revision: 1, state: 'draft', cameras: [{ registryId: 'camera-a',
  geometry: 'observed_active_at_snapshot', observedAt: '2026-11-04T00:00:00.000Z' }],
  references: { policy: 'unverified', workflow: 'unverified' }, activation: 'unverified', runtimeAvailable: false };

function fixture() {
  const send = jest.fn().mockReturnValue(of(view));
  jest.mocked(createInternalTcpClient).mockReturnValue({ send } as never);
  const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['camera-a']);
  return { service: new SupervisionConfigurationService({ resolveAllowedCameraIds } as never), send, resolveAllowedCameraIds };
}

describe('supervision Gateway human and current camera boundary', () => {
  const previous = process.env.INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeEach(() => { jest.clearAllMocks(); delete process.env.INTERNAL_SERVICE_TOKEN_FILE; process.env.INTERNAL_SERVICE_TOKEN = 'fixture-only'; });
  afterAll(() => { if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previous;
    if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile; });

  it.each(['list', 'read', 'save'] as const)('binds %s to a real sender and exact current human permission', async method => {
    const { service, send, resolveAllowedCameraIds } = fixture();
    if (method === 'list') { send.mockReturnValue(of({ items: [view], nextCursor: null, runtimeAvailable: false })); await service.list({}, 'tenant-a', user, '192.0.2.1'); }
    else if (method === 'read') await service.read({ configId: 'config' }, 'tenant-a', user, '192.0.2.1');
    else await service.save({ configuration, expectedRevision: 0, commandId: 'command' }, 'tenant-a', user, '192.0.2.1');
    expect(send).toHaveBeenCalledWith({ cmd: `topology.supervision.${method}.v1` }, expect.objectContaining({
      tenantId: 'tenant-a', actorId: 'user-a', actorType: 'user', permissionId: `topology.supervision.${method === 'save' ? 'configure' : 'read'}`,
      allowedCameraIds: ['camera-a'], internalToken: 'fixture-only' }));
    expect(resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
  });

  it('forwards a bounded opaque cursor and preserves an empty partial page', async () => {
    const { service, send } = fixture();
    const body = { cursor: 'opaque-owner-cursor', limit: 2 };
    send.mockReturnValueOnce(of({ items: [], nextCursor: 'next-owner-cursor', runtimeAvailable: false }));
    await expect(service.list(body, 'tenant-a', user)).resolves.toEqual({ items: [], nextCursor: 'next-owner-cursor', runtimeAvailable: false });
    expect(send).toHaveBeenCalledWith({ cmd: 'topology.supervision.list.v1' }, expect.objectContaining(body));
  });

  it('rejects a cursor response when the camera grant changed during the owner read', async () => {
    const { service, send, resolveAllowedCameraIds } = fixture();
    send.mockReturnValue(of({ items: [], nextCursor: null, runtimeAvailable: false }));
    await expect(service.list({}, 'tenant-a', user)).resolves.toMatchObject({ items: [] });
    resolveAllowedCameraIds.mockResolvedValueOnce(['camera-a']).mockResolvedValueOnce([]);
    await expect(service.list({}, 'tenant-a', user)).rejects.toThrow('Supervision unavailable');
  });

  it.each([undefined, { ...user, tenantId: 'other' }, { ...user, principalType: 'client' }])('rejects missing, foreign and machine actors before RPC', async actor => {
    const { service, send } = fixture();
    await expect(service.read({ configId: 'config' }, 'tenant-a', actor as RequestUser)).rejects.toThrow('authenticated tenant user');
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses actor spoofing and a forbidden write from independently valid examples', async () => {
    const { service, send } = fixture();
    const body = { configuration, expectedRevision: 0, commandId: 'command' };
    await expect(service.save(body, 'tenant-a', user)).resolves.toMatchObject({ revision: 1 });
    send.mockClear();
    await expect(service.save({ ...body, tenantId: 'other', allowedCameraIds: ['camera-b'] }, 'tenant-a', user)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    await expect(service.save({ ...body, configuration: { ...configuration, cameras: [{ registryId: 'camera-b', geometryRevisionId: 'geometry' }] } }, 'tenant-a', user)).rejects.toThrow('Supervision unavailable');
    expect(send).not.toHaveBeenCalled();
  });

  it('conceals a formerly authorized response after camera access is revoked during RPC', async () => {
    const { service, send, resolveAllowedCameraIds } = fixture();
    await expect(service.read({ configId: 'config' }, 'tenant-a', user)).resolves.toMatchObject({ configuration });
    const pending = new Subject<unknown>(); let entered!: () => void;
    const sent = new Promise<void>(resolve => { entered = resolve; });
    send.mockImplementationOnce(() => { entered(); return pending; });
    resolveAllowedCameraIds.mockResolvedValueOnce(['camera-a']).mockResolvedValueOnce([]);
    const result = service.read({ configId: 'config' }, 'tenant-a', user);
    await sent;
    pending.next(view); pending.complete();
    await expect(result).rejects.toThrow('Supervision unavailable');
  });

  it.each(['foreign-camera', 'wrong-id', 'extra-field', 'activated'] as const)('refuses malformed owner %s from a valid response', async change => {
    const { service, send } = fixture();
    await expect(service.read({ configId: 'config' }, 'tenant-a', user)).resolves.toMatchObject({ configuration });
    const bad = change === 'foreign-camera' ? { ...view, configuration: { ...configuration, cameras: [{ registryId: 'camera-b', geometryRevisionId: 'geometry' }] }, cameras: [{ ...view.cameras[0], registryId: 'camera-b' }] }
      : change === 'wrong-id' ? { ...view, configuration: { ...configuration, configId: 'other' } }
      : change === 'extra-field' ? { ...view, internalEvidence: 'must-not-leave-owner' }
      : { ...view, runtimeAvailable: true };
    send.mockReturnValueOnce(of(bad));
    await expect(service.read({ configId: 'config' }, 'tenant-a', user)).rejects.toThrow('Supervision unavailable');
  });
});
