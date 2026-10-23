import { RpcException } from '@nestjs/microservices';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import { MobileExperienceController } from './mobile-experience.controller';
import { MobileExperienceService } from './mobile-experience.service';
import { MobileExperiencePolicy } from './policy.service';
import { MobileOwnerClients } from './internal-tcp-client';
import type { MobilePrincipal } from './contracts';

const principal: MobilePrincipal = {
  tenantId: 'gated-community', sub: 'admin-a', principalType: 'user', principalIds: ['admin-a'],
  roles: ['admin'], permissions: [], scopedPermissions: [], allowedCameraIds: [],
  permissionCameraIds: {}, accessRevision: 'fixture-access-revision',
};
const catalog = {
  revision: 1, generatedAt: '2026-10-12T00:00:00.000Z',
  discovery: { tenants: [{ realm: 'gated-community', displayName: 'Gated Community', emails: [], emailDomains: [] }] },
  workspaceCatalog: { 'gated-community': { displayName: 'Gated Community' } },
  reportCatalog: { 'gated-community': {} },
  operationsLedgerConfig: { 'gated-community': { enabled: true } },
  allowlists: { keycloakAllowedTenants: [], mobileApiV1AllowedTenants: [], mobileNativeCredentialLoginAllowedTenants: [] },
  lifecycle: { 'gated-community': 'ACTIVE' },
};
const envKeys = ['MOBILE_API_V1_ENABLED', 'MOBILE_API_V1_ALLOWED_TENANTS', 'MOBILE_PUSH_ENABLED', 'MOBILE_STREAM_TOKEN_ENABLED', 'MOBILE_RECORDING_EXPORT_ENABLED', 'MOBILE_LNPR_ENABLED', 'INTERNAL_SERVICE_TOKEN'] as const;
const original = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
let send: jest.Mock;
let policy: MobileExperiencePolicy;

beforeEach(() => {
  for (const key of envKeys) delete process.env[key];
  process.env.MOBILE_API_V1_ENABLED = 'true';
  send = jest.fn().mockResolvedValue(catalog);
  policy = new MobileExperiencePolicy({ send } as unknown as MobileOwnerClients);
});
afterAll(() => {
  for (const key of envKeys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

async function denies(promise: Promise<unknown>, statusCode: number) {
  try {
    await promise;
    throw new Error('expected refusal');
  } catch (error) {
    expect(error).toBeInstanceOf(RpcException);
    expect((error as RpcException).getError()).toEqual(expect.objectContaining({ statusCode }));
  }
}

it('admits published GC without any static or catalog mobile allowlist, over the platform read contract', async () => {
  await expect(policy.assertAvailable('gated-community', principal)).resolves.toBeUndefined();
  expect(send).toHaveBeenCalledWith('tenancy', 'tenancy.catalog.get', { tenantId: PLATFORM_TENANT_ID });
  expect(send).toHaveBeenCalledTimes(1);
});

it('retains static normalization and does not depend on catalog availability for static tenants', async () => {
  process.env.MOBILE_API_V1_ALLOWED_TENANTS = ' GATED-COMMUNITY ';
  send.mockRejectedValue(new Error('unreachable'));
  await expect(policy.assertAvailable(' Gated-Community ', principal)).resolves.toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

it('global kill switch prevents catalog reads and is rechecked after a pending read', async () => {
  process.env.MOBILE_API_V1_ENABLED = 'false';
  await denies(policy.assertAvailable('gated-community', principal), 404);
  expect(send).not.toHaveBeenCalled();
  process.env.MOBILE_API_V1_ENABLED = 'true';
  let resolve!: (value: unknown) => void;
  send.mockReturnValue(new Promise((done) => { resolve = done; }));
  const pending = policy.assertAvailable('gated-community', principal);
  process.env.MOBILE_API_V1_ENABLED = 'false';
  resolve(catalog);
  await denies(pending, 404);
});

it.each([null, {}, { ...catalog, revision: 0 }, { ...catalog, lifecycle: { 'gated-community': 'UNKNOWN' } }, { ...catalog, lifecycle: {} }])('fails closed for missing or malformed catalog %#', async (raw) => {
  send.mockResolvedValue(raw);
  await denies(policy.assertAvailable('gated-community', principal), 404);
});

it('fails closed for catalog transport refusal and for an unpublished tenant', async () => {
  send.mockRejectedValue(new Error('internal token refused'));
  await denies(policy.assertAvailable('gated-community', principal), 404);
  send.mockResolvedValue(catalog);
  await denies(policy.assertAvailable('unknown-tenant', { ...principal, tenantId: 'unknown-tenant' }), 404);
});

it.each(['', 'bad/realm', 'x'.repeat(101)])('rejects unsafe/empty realm %s before catalog read', async (tenantId) => {
  await denies(policy.assertAvailable(tenantId, { ...principal, tenantId }), 404);
  expect(send).not.toHaveBeenCalled();
});

it.each([{ tenantId: 'another-tenant' }, { principalIds: [] }, { principalIds: ['another-user'] }])('retains principal and tenant scope checks after catalog admission %#', async (patch) => {
  await denies(policy.assertAvailable('gated-community', { ...principal, ...patch }), 403);
});

it.each([
  ['push', 'MOBILE_PUSH_ENABLED'], ['streamToken', 'MOBILE_STREAM_TOKEN_ENABLED'],
  ['recordingExport', 'MOBILE_RECORDING_EXPORT_ENABLED'], ['lnpr', 'MOBILE_LNPR_ENABLED'],
] as const)('retains the published tenant capability kill switch %s', async (capability, flag) => {
  await denies(policy.assertCapability('gated-community', principal, capability), 404);
  process.env[flag] = 'true';
  await expect(policy.assertCapability('gated-community', principal, capability)).resolves.toBeUndefined();
});

it.each(['SUSPENDED', 'DELETION_REQUESTED'])('aligns only published-realm admission for %s; upstream lifecycle refusal remains authoritative', async (state) => {
  send.mockResolvedValue({ ...catalog, lifecycle: { 'gated-community': state } });
  await expect(policy.assertAvailable('gated-community', principal)).resolves.toBeUndefined();
});

it('me and preference writes await catalog admission and fail without executing the store', async () => {
  let resolve!: (value: unknown) => void;
  send.mockReturnValue(new Promise((done) => { resolve = done; }));
  const update = jest.fn();
  const service = new MobileExperienceService({ send } as unknown as MobileOwnerClients, policy, {} as never, { update } as never);
  const pending = service.updatePreferences({ tenantId: 'gated-community', principal, preferences: {} } as never);
  expect(update).not.toHaveBeenCalled();
  resolve(null);
  await denies(pending, 404);
  expect(update).not.toHaveBeenCalled();
  send.mockResolvedValue(catalog);
  await expect(service.me({ tenantId: 'gated-community', principal } as never)).resolves.toMatchObject({ tenantId: 'gated-community', id: 'admin-a' });
});

it('capability RPC does not authorize while catalog read is pending or after it is refused', async () => {
  process.env.INTERNAL_SERVICE_TOKEN = 'fixture-internal';
  process.env.MOBILE_PUSH_ENABLED = 'true';
  let resolve!: (value: unknown) => void;
  send.mockReturnValue(new Promise((done) => { resolve = done; }));
  const controller = new MobileExperienceController({} as never, policy, {} as never);
  const pending = controller.capabilityAuthorize({ tenantId: 'gated-community', principal, capability: 'push', internalToken: 'fixture-internal' });
  resolve(null);
  await denies(pending, 404);
});

it('capability RPC refuses an invalid internal token before any catalog read', async () => {
  process.env.INTERNAL_SERVICE_TOKEN = 'fixture-internal';
  const controller = new MobileExperienceController({} as never, policy, {} as never);
  await expect(controller.capabilityAuthorize({ tenantId: 'gated-community', principal, capability: 'push', internalToken: 'wrong-fixture' })).rejects.toThrow('invalid internal token');
  expect(send).not.toHaveBeenCalled();
});

it('notification store calls wait for admission and never run for a refused catalog', async () => {
  send.mockResolvedValue(null);
  const list = jest.fn();
  const service = new MobileExperienceService({ send } as unknown as MobileOwnerClients, policy, { list } as never, {} as never);
  await denies(service.listNotifications({ tenantId: 'gated-community', principal: { ...principal, permissions: ['alerts.alerts.read'] }, query: {} } as never), 404);
  expect(list).not.toHaveBeenCalled();
});
