import { headers } from 'next/headers';
import { LiveTicketRoutingMatrix } from '@/components/alerts/response-policy/live-ticket-routing-matrix';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import TicketingRoutingMatrixPage from './page';

jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); } }));
jest.mock('@/lib/auth/request-auth', () => ({ requireRequestAuth: jest.fn() }));
jest.mock('@/lib/server/upstream-policy', () => ({ resolveCoreApiBase: () => 'http://api-gateway-core:3001' }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: () => null }));
jest.mock('@/components/alerts/response-policy/live-ticket-routing-matrix', () => ({ LiveTicketRoutingMatrix: () => null }));

const params = Promise.resolve({ locale: 'en' });
const tenant = 'tenant-a';
const session = { tenant, subject: 'person-a', roles: ['viewer'], accessToken: 'fixture-auth', token: {} };
const access = { tenant: { realm: tenant }, principalType: 'user', principalIds: ['person-a'],
  permissions: [], scopedPermissions: ['alerts.response_policies.read', 'alerts.response_policies.configure'] };
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const previousFetch = globalThis.fetch;
const previousTenant = process.env.VEYVIZ_TICKETING_ROUTING_MATRIX_WEB_TENANT;
const reply = (data: unknown) => ({ ok: true, json: async () => data } as Response);

beforeEach(() => {
  jest.resetAllMocks();
  process.env.VEYVIZ_TICKETING_ROUTING_MATRIX_WEB_TENANT = tenant;
  globalThis.fetch = fetcher;
  jest.mocked(headers).mockResolvedValue(new Headers() as Awaited<ReturnType<typeof headers>>);
  jest.mocked(requireRequestAuth).mockResolvedValue(session);
  fetcher.mockResolvedValue(reply(access));
});

afterEach(() => {
  globalThis.fetch = previousFetch;
  if (previousTenant === undefined) delete process.env.VEYVIZ_TICKETING_ROUTING_MATRIX_WEB_TENANT;
  else process.env.VEYVIZ_TICKETING_ROUTING_MATRIX_WEB_TENANT = previousTenant;
});

it('keeps the standalone Routing Matrix off without its exact deployment tenant', async () => {
  delete process.env.VEYVIZ_TICKETING_ROUTING_MATRIX_WEB_TENANT;
  await expect(TicketingRoutingMatrixPage({ params })).rejects.toThrow('NOT_FOUND');
  expect(requireRequestAuth).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('withholds the standalone Routing Matrix for a foreign or unauthorized current principal', async () => {
  jest.mocked(requireRequestAuth).mockResolvedValueOnce({ ...session, tenant: 'foreign' });
  await expect(TicketingRoutingMatrixPage({ params })).rejects.toThrow('NOT_FOUND');
  expect(fetcher).not.toHaveBeenCalled();
  for (const denied of [
    { ...access, principalType: 'client' }, { ...access, principalIds: ['other-person'] },
    { ...access, tenant: { realm: 'foreign' } }, { ...access, scopedPermissions: ['alerts.response_policies.read'] },
  ]) {
    fetcher.mockResolvedValueOnce(reply(denied));
    await expect(TicketingRoutingMatrixPage({ params })).rejects.toThrow('NOT_FOUND');
  }
  fetcher.mockRejectedValueOnce(new Error('IAM unavailable'));
  await expect(TicketingRoutingMatrixPage({ params })).rejects.toThrow('NOT_FOUND');
});

it('renders the live form for the exact current scoped human at the standalone route', async () => {
  const page = await TicketingRoutingMatrixPage({ params });
  expect(page.props.children.type).toBe(LiveTicketRoutingMatrix);
  expect(page.props.children.props).toEqual({ tenantId: tenant, principalId: 'person-a', locale: 'en', dedicatedRoute: true });
  expect(jest.mocked(requireRequestAuth).mock.calls[0][0].nextUrl.pathname).toBe('/en/dashboard/ticketing/routing-matrix');
  expect(fetcher).toHaveBeenCalledWith('http://api-gateway-core:3001/api/iam/me', expect.objectContaining({
    headers: { Authorization: 'Bearer fixture-auth' }, cache: 'no-store', redirect: 'error',
  }));
});
