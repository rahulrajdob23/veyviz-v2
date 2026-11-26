import { headers } from 'next/headers';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import TicketingStaffGroupsPage from './page';

jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); } }));
jest.mock('@/lib/auth/request-auth', () => ({ requireRequestAuth: jest.fn() }));
jest.mock('@/lib/server/upstream-policy', () => ({ resolveCoreApiBase: () => 'http://api-gateway-core:3001' }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: () => null }));
jest.mock('@/components/iam/iam-page', () => ({ IamPage: () => null }));

const params = Promise.resolve({ locale: 'ar' });
const access = { tenant: { realm: 'tenant-a' }, principalType: 'user', principalIds: ['person-a'],
  roles: ['admin'], permissions: ['iam.bindings.read'] };
const session = { tenant: 'tenant-a', subject: 'person-a', roles: ['admin'], accessToken: 'fixture-auth', token: {} };
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const previousFetch = globalThis.fetch;
const previousTenant = process.env.VEYVIZ_STAFF_GROUPS_WEB_TENANT;
const previousManagement = process.env.VEYVIZ_STAFF_GROUPS_WEB_MANAGEMENT;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.VEYVIZ_STAFF_GROUPS_WEB_TENANT = 'tenant-a';
  delete process.env.VEYVIZ_STAFF_GROUPS_WEB_MANAGEMENT;
  globalThis.fetch = fetcher;
  jest.mocked(headers).mockResolvedValue(new Headers() as Awaited<ReturnType<typeof headers>>);
  jest.mocked(requireRequestAuth).mockResolvedValue(session);
  fetcher.mockResolvedValue({ ok: true, json: async () => access } as Response);
});

afterEach(() => {
  globalThis.fetch = previousFetch;
  if (previousTenant === undefined) delete process.env.VEYVIZ_STAFF_GROUPS_WEB_TENANT;
  else process.env.VEYVIZ_STAFF_GROUPS_WEB_TENANT = previousTenant;
  if (previousManagement === undefined) delete process.env.VEYVIZ_STAFF_GROUPS_WEB_MANAGEMENT;
  else process.env.VEYVIZ_STAFF_GROUPS_WEB_MANAGEMENT = previousManagement;
});

it('keeps the native route off without the explicit deployment tenant', async () => {
  delete process.env.VEYVIZ_STAFF_GROUPS_WEB_TENANT;
  await expect(TicketingStaffGroupsPage({ params })).rejects.toThrow('NOT_FOUND');
  expect(requireRequestAuth).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('rejects a foreign tenant and withholds the panel from scoped-only IAM access', async () => {
  jest.mocked(requireRequestAuth).mockResolvedValueOnce({ ...session, tenant: 'wrong-tenant' });
  await expect(TicketingStaffGroupsPage({ params })).rejects.toThrow('NOT_FOUND');
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({ ...access, permissions: [], scopedPermissions: ['iam.bindings.read'] }) } as Response);
  await expect(TicketingStaffGroupsPage({ params })).rejects.toThrow('NOT_FOUND');
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('mounts the read-only native workspace for the exact authenticated IAM actor', async () => {
  const page = await TicketingStaffGroupsPage({ params });
  expect(page.props).toMatchObject({ menuId: 'iam', children: { props: {
    staffGroupsOnly: true, staffGroupsDeployment: { enabled: true, tenantId: 'tenant-a', allowManagement: false },
  } } });
  expect(fetcher).toHaveBeenCalledWith('http://api-gateway-core:3001/api/iam/me', expect.objectContaining({
    cache: 'no-store', redirect: 'error',
  }));
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('enables management only for the configured direct IAM writer', async () => {
  process.env.VEYVIZ_STAFF_GROUPS_WEB_MANAGEMENT = 'true';
  const readonly = await TicketingStaffGroupsPage({ params });
  expect(readonly.props.children.props.staffGroupsDeployment.allowManagement).toBe(false);
  fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({
    ...access, permissions: ['iam.bindings.read', 'iam.roles.write'],
  }) } as Response);
  const writer = await TicketingStaffGroupsPage({ params });
  expect(writer.props.children.props.staffGroupsDeployment.allowManagement).toBe(true);
});
