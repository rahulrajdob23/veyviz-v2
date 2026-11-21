import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { BASE_TOOL_CAPABILITIES } from '@veyviz/contracts';
import { TenantCapabilityAccess, tenantCapabilityAccess } from './tenant-capability-access';
import { PermissionsGuard } from './permissions.guard';
import { PermissionsResolverService } from './permissions-resolver.service';
import { authorizeWsTicket } from './tenant-state-ws-gate';
import { tenantState } from './tenant-state';
import { RealtimeWsService } from '../ws/realtime-ws.service';
import { WebSocket } from 'ws';
import { expandPermissionAliases } from './permission-aliases';

const snapshot = (capabilities: readonly string[] = BASE_TOOL_CAPABILITIES) => ({
  realm: 'customer', moduleRevision: 2, capabilities: [...capabilities],
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it('subtracts removed modules from custom/built-in/legacy grants without granting other permissions', async () => {
  const access = new TenantCapabilityAccess(async () => snapshot());
  const result = await access.filterPermissions('customer', 'user', [
    'watchlist.view', 'watchlist.manage', 'analytics.lnpr.read', 'lpr.settings.configure',
    'forensics.searches.read', 'topology.device_identity.configure', 'topology.polygons.write',
    'dashboard.snapshots.read', 'custom.workflow.read',
  ]);
  expect(result).toEqual(expect.arrayContaining(['topology.polygons.write', 'dashboard.snapshots.read', 'custom.workflow.read']));
  expect(result.some(key => /watchlist|lpr|lnpr|forensics|device_identity/.test(key))).toBe(false);
  expect(result).not.toContain('iam.roles.write');
});

it('keeps remaining module grants and shared base permissions when a mixed legacy alias is removed', async () => {
  const access = new TenantCapabilityAccess(async () => snapshot([...BASE_TOOL_CAPABILITIES, 'analytics']));
  const result = await access.filterPermissions('customer', 'user', ['analytics.view', 'lpr.recordings.read']);
  expect(result).toContain('analytics.history.read');
  expect(result).toContain('lpr.recordings.read');
  expect(result).not.toContain('analytics.view');
  const effective = expandPermissionAliases(result);
  expect(effective).toContain('recording.files.read');
  expect(effective).not.toContain('analytics.lnpr.read');
});

it.each(['watchlist.matches.read', 'watchlist.view'])('blocks a legacy-only removed module permission: %s', async key => {
  const access = new TenantCapabilityAccess(async () => snapshot());
  const result = await access.filterPermissions('customer', 'user', [key]);
  expect(result).toEqual([]);
  expect(await access.filterPermissions('customer', 'user', [...expandPermissionAliases(result)])).toEqual([]);
});

it('does not change machine grants or the operator realm', async () => {
  const read = jest.fn();
  const access = new TenantCapabilityAccess(read);
  const permissions = ['watchlist.people.write'];
  expect(await access.filterPermissions('customer', 'client', permissions)).toEqual(permissions);
  const realm = process.env.PLATFORM_OPERATOR_REALM;
  process.env.PLATFORM_OPERATOR_REALM = 'staff';
  try { expect(await access.filterPermissions('staff', 'user', permissions)).toEqual(permissions); }
  finally { if (realm === undefined) delete process.env.PLATFORM_OPERATOR_REALM; else process.env.PLATFORM_OPERATOR_REALM = realm; }
  expect(read).not.toHaveBeenCalled();
});

it('rechecks the owner after the bounded window and never serves an expired allow on failure', async () => {
  jest.useFakeTimers();
  const read = jest.fn().mockResolvedValueOnce(snapshot([...BASE_TOOL_CAPABILITIES, 'watchlist']))
    .mockResolvedValueOnce(snapshot()).mockRejectedValueOnce(new Error('unavailable'));
  const access = new TenantCapabilityAccess(read);
  expect(await access.filterPermissions('customer', 'user', ['watchlist.people.read'])).toEqual(['watchlist.people.read']);
  jest.advanceTimersByTime(1001);
  expect(await access.filterPermissions('customer', 'user', ['watchlist.people.read'])).toEqual([]);
  jest.advanceTimersByTime(1001);
  await expect(access.filterPermissions('customer', 'user', ['watchlist.people.read'])).rejects.toBeInstanceOf(ServiceUnavailableException);
});

it.each([{ ...snapshot(), realm: 'other' }, { ...snapshot(), capabilities: ['invented-module'] }, null])(
  'refuses malformed or mismatched owner replies', async value => {
    const access = new TenantCapabilityAccess(async () => value);
    await expect(access.filterPermissions('customer', 'user', ['watchlist.people.read'])).rejects.toBeInstanceOf(ServiceUnavailableException);
  },
);

it('prevents the administrator bypass and raw token permissions from restoring a removed module', async () => {
  const access = new TenantCapabilityAccess(async () => snapshot());
  jest.spyOn(tenantCapabilityAccess, 'filterPermissions').mockImplementation(access.filterPermissions.bind(access));
  const env = process.env.IAM_ADMIN_PERMISSION_BYPASS;
  process.env.IAM_ADMIN_PERMISSION_BYPASS = 'true';
  const guard = new PermissionsGuard({ getAllAndOverride: () => ['watchlist.people.read'] } as unknown as Reflector,
    { recordPolicyDecision: jest.fn().mockResolvedValue(undefined) } as unknown as PermissionsResolverService);
  const request = { user: { tenantId: 'customer', sub: 'user', principalType: 'user', roles: ['admin'], permissions: ['watchlist.people.read'] } };
  const context = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
  try { await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException); }
  finally { if (env === undefined) delete process.env.IAM_ADMIN_PERMISSION_BYPASS; else process.env.IAM_ADMIN_PERMISSION_BYPASS = env; }
});

it('applies the ceiling after cached global/scoped IAM answers and before camera authorization', async () => {
  const access = new TenantCapabilityAccess(async () => snapshot());
  jest.spyOn(tenantCapabilityAccess, 'filterPermissions').mockImplementation(access.filterPermissions.bind(access));
  const resolver = Object.create(PermissionsResolverService.prototype) as PermissionsResolverService;
  Object.assign(resolver, { iamToken: () => 'test-only', authorizationBinding: () => undefined,
    resolveAndTrace: jest.fn().mockResolvedValue(['watchlist.people.read']) });
  expect(await resolver.resolvePermissions('customer', 'user', 'user')).toEqual([]);
  expect(await resolver.resolveScopedPermissionsInAnyScope('customer', 'user', 'user', ['watchlist.people.read'])).toEqual([]);
  expect(await resolver.resolveAllowedCameraIds('customer', 'user', ['user'], 'watchlist.people.read')).toEqual([]);
});

it('sends only enabled scope keys to IAM and ignores an unrelated returned key', async () => {
  const access = new TenantCapabilityAccess(async () => snapshot([...BASE_TOOL_CAPABILITIES, 'watchlist']));
  jest.spyOn(tenantCapabilityAccess, 'filterPermissions').mockImplementation(access.filterPermissions.bind(access));
  const resolver = Object.create(PermissionsResolverService.prototype) as PermissionsResolverService;
  const resolve = jest.fn().mockResolvedValue(['watchlist.matches.read', 'analytics.history.read']);
  Object.assign(resolver, {
    iamToken: () => 'test-only',
    authorizationBinding: () => undefined,
    resolveAndTrace: resolve,
  });
  await expect(resolver.hasAnyScopedPermission('customer', 'user', 'user', [
    'watchlist.people.read', 'analytics.history.read',
  ])).resolves.toBe(false);
  expect(resolve).toHaveBeenCalledWith('iam.permissions.resolve_allowed_in_any_scope', 'customer', undefined,
    expect.objectContaining({ body: expect.objectContaining({ requiredPermissions: ['watchlist.people.read'] }) }),
    undefined);
});

it('refuses an old ticket after its module is removed', async () => {
  jest.spyOn(tenantState, 'verdictFor').mockResolvedValue({ decision: 'serve', reason: 'ACTIVE' });
  const access = new TenantCapabilityAccess(async () => snapshot());
  jest.spyOn(tenantCapabilityAccess, 'scopeAllowed').mockImplementation(access.scopeAllowed.bind(access));
  expect(await authorizeWsTicket({ tenantId: 'customer', sub: 'user', roles: ['viewer'], scope: 'lnpr', expiresAt: Date.now()+60000 }, async () => false))
    .toEqual({ ok: false, code: 403, reason: 'workspace feature disabled' });
});

it('stops delivery to already-open removed-module sockets while retaining enabled scopes', async () => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockResolvedValue(snapshot());
  const removed = { tenantId: 'customer', ticketScope: 'lnpr', readyState: WebSocket.OPEN, close: jest.fn(), send: jest.fn() };
  const retained = { tenantId: 'customer', ticketScope: 'alerts', readyState: WebSocket.OPEN, close: jest.fn(), send: jest.fn() };
  const service = new RealtimeWsService();
  Object.assign(service, { wss: { clients: new Set([removed, retained]) } });
  await service.broadcast({ kind: 'alert' }, { tenantId: 'customer' });
  expect(removed.close).toHaveBeenCalled();
  expect(removed.send).not.toHaveBeenCalled();
  expect(retained.send).toHaveBeenCalled();
});
