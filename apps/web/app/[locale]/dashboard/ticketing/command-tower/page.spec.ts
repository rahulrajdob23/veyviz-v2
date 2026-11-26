import { headers } from 'next/headers';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import CommandTowerPage from './page';

jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); } }));
jest.mock('@/lib/auth/request-auth', () => ({ requireRequestAuth: jest.fn() }));
jest.mock('@/lib/server/upstream-policy', () => ({ resolveCoreApiBase: () => 'http://api-gateway-core:3001' }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: () => null }));
jest.mock('./live-command-tower', () => ({ LiveCommandTower: () => null }));

const params = Promise.resolve({ locale: 'ar' });
const auth = { tenant: 'tenant-a', subject: 'actor-a', roles: [], accessToken: 'fixture-auth', token: {} };
const scoped = { tenant: { realm: 'tenant-a' }, principalType: 'user', principalIds: ['actor-a'],
  permissions: [], scopedPermissions: ['operations.ledger.read'] };
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const previousFetch = globalThis.fetch;
const previousEnabled = process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED = 'true';
  globalThis.fetch = fetcher;
  jest.mocked(headers).mockResolvedValue(new Headers() as Awaited<ReturnType<typeof headers>>);
  jest.mocked(requireRequestAuth).mockResolvedValue(auth);
  fetcher.mockResolvedValue({ ok: true, json: async () => scoped } as Response);
});

afterEach(() => {
  globalThis.fetch = previousFetch;
  if (previousEnabled === undefined) delete process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED;
  else process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED = previousEnabled;
});

it('keeps the live route off when installation is disabled', async () => {
  delete process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED;
  await expect(CommandTowerPage({ params })).rejects.toThrow('NOT_FOUND');
  expect(requireRequestAuth).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('denies IAM tenant or actor mismatches', async () => {
  jest.mocked(requireRequestAuth).mockResolvedValueOnce({ ...auth, tenant: 'different-tenant' });
  await expect(CommandTowerPage({ params })).rejects.toThrow('NOT_FOUND');
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({ ...scoped, principalIds: ['other-actor'] }) } as Response);
  await expect(CommandTowerPage({ params })).rejects.toThrow('NOT_FOUND');
});

it('admits the exact actor with scoped Ledger read and passes no credential to the browser', async () => {
  jest.mocked(requireRequestAuth).mockResolvedValueOnce({ ...auth, tenant: 'tenant-b' });
  fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({ ...scoped, tenant: { realm: 'tenant-b' } }) } as Response);
  const page = await CommandTowerPage({ params });
  expect(page.props.menuId).toBe('operationsLedger');
  expect(page.props.children.props).toEqual({ tenantId: 'tenant-b', actorId: 'actor-a', gatewayReadsEnabled: true });
  expect(fetcher).toHaveBeenCalledWith('http://api-gateway-core:3001/api/iam/me',
    expect.objectContaining({ cache: 'no-store', redirect: 'error' }));
});
