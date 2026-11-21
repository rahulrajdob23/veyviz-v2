import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from './tenant-capability-access';
jest.mock('@nestjs/microservices', () => ({ ClientProxyFactory: { create: jest.fn(() => ({ send: jest.fn() })) }, Transport: { TCP: 'TCP' } }));
import { ClientProxyFactory } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { PermissionsResolverService } from './permissions-resolver.service';
import { AuthorizationSnapshotCache, IamCircuitBreaker } from './iam-authorization-cache';

describe('PermissionsResolverService sensitive actions never reuse read snapshots', () => {
  const environment = process.env;
  const identity = { operation: 'read' as const, sessionId: 'session-A', sessionKind: 'sid' as const, sessionVersion: 1 };
  const oldPermissions = ['camera.registry.read', 'recording.files.delete', 'recording.delete', 'platform.tenants.purge'];
  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...environment, IAM_INTERNAL_SERVICE_TOKEN: 'test-iam', NODE_ENV: 'test' };
    jest.spyOn(AuthorizationSnapshotCache.prototype, 'isEnabled').mockReturnValue(true);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => { jest.restoreAllMocks(); process.env = environment; });
  it.each(['hit', 'stale'] as const)('preserves normal %s read access while stripping old deletion and purge grants', async status => {
    const lookup = jest.spyOn(AuthorizationSnapshotCache.prototype, 'lookup');
    if (status === 'hit') lookup.mockReturnValue({ status: 'hit', permissions: oldPermissions } as never);
    else {
      lookup.mockReturnValueOnce({ status: 'miss' } as never).mockReturnValue({ status: 'stale', permissions: oldPermissions } as never);
      jest.spyOn(IamCircuitBreaker.prototype, 'canRequest').mockReturnValue(false);
    }
    const service = new PermissionsResolverService();
    expect(await service.resolvePermissions('tenant-A', 'user', 'human-A', undefined, 'request-A', identity)).toEqual(['camera.registry.read']);
    expect((ClientProxyFactory.create as jest.Mock).mock.results[0].value.send).not.toHaveBeenCalled();
  });
  it('resolves an explicitly requested sensitive action freshly even when a caller labels the lookup as read', async () => {
    const lookup = jest.spyOn(AuthorizationSnapshotCache.prototype, 'lookup').mockReturnValue({ status: 'stale', permissions: oldPermissions } as never);
    const service = new PermissionsResolverService();
    const send = (ClientProxyFactory.create as jest.Mock).mock.results[0].value.send;
    send.mockReturnValue(of({ data: ['recording.files.delete'] }));
    expect(await service.resolveScopedPermissionsInAnyScope('tenant-A', 'user', 'human-A', ['recording.files.delete'], undefined, 'request-A', identity)).toEqual(['recording.files.delete']);
    expect(lookup).not.toHaveBeenCalled();
    expect(send.mock.calls[0][1].body.authorizationContext).toBeUndefined();
    send.mockReturnValue(of({ data: [] }));
    expect(await service.resolveScopedPermissionsInAnyScope('tenant-A', 'user', 'human-A', ['recording.files.delete'], undefined, 'request-B', identity)).toEqual([]);
  });
  it('does not rescue revoked or unavailable explicit permission using stale reads', async () => {
    jest.spyOn(AuthorizationSnapshotCache.prototype, 'lookup').mockReturnValue({ status: 'stale', permissions: oldPermissions } as never);
    const service = new PermissionsResolverService();
    const send = (ClientProxyFactory.create as jest.Mock).mock.results[0].value.send;
    send.mockReturnValue(throwError(() => new Error('owner unavailable')));
    await expect(service.resolveScopedPermissionsInAnyScope('tenant-A', 'user', 'human-A', ['platform.tenants.purge'], undefined, 'request-A', identity)).rejects.toMatchObject({ code: 'IAM_UNAVAILABLE' });
  });
});

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
