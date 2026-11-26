import { NextRequest, NextResponse } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { GET } from './route';

jest.mock('@/lib/auth/request-auth', () => ({ requireRequestAuth: jest.fn() }));
jest.mock('@/lib/server/upstream-policy', () => ({ resolveCoreApiBase: () => 'http://api-gateway-core:3001' }));

const enabledKey = 'VEYVIZ_COMMAND_TOWER_WEB_ENABLED';
const previousEnabled = process.env[enabledKey];
const nativeFetch = globalThis.fetch;
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const auth = { tenant: 'tenant-a', subject: 'actor-a', roles: ['viewer'], accessToken: 'server-token', token: {} };
const browser = (params: string, scope: string | null = 'scope-a') => new NextRequest(
  `https://hub.example.test/web-api/ticketing/command-tower/v3/site-tickets?${params}`,
  { headers: scope ? { [AUTHENTICATED_SCOPE_HEADER]: scope, Authorization: 'Bearer browser-spoof' } : undefined },
);
const context = (operation = 'site-tickets') => ({ params: Promise.resolve({ operation }) });

beforeEach(() => {
  jest.resetAllMocks();
  process.env[enabledKey] = 'true';
  globalThis.fetch = fetcher;
  jest.mocked(requireRequestAuth).mockResolvedValue(auth);
});

afterEach(() => {
  globalThis.fetch = nativeFetch;
  if (previousEnabled === undefined) delete process.env[enabledKey];
  else process.env[enabledKey] = previousEnabled;
});

it('keeps ticket proxy disabled and rejects unauthorized session identities and unsupported paths', async () => {
  delete process.env[enabledKey];
  expect((await GET(browser('siteId=site-a'), context())).status).toBe(404);
  expect(requireRequestAuth).not.toHaveBeenCalled();
  process.env[enabledKey] = 'true';
  expect((await GET(browser('siteId=site-a'), context('portfolio'))).status).toBe(404);
  expect((await GET(browser('siteId=site-a', null), context())).status).toBe(401);
  jest.mocked(requireRequestAuth).mockResolvedValueOnce({ ...auth, tenant: '' });
  expect((await GET(browser('siteId=site-a'), context())).status).toBe(403);
  jest.mocked(requireRequestAuth).mockResolvedValueOnce({ ...auth, authMode: 'local-e2e' });
  expect((await GET(browser('siteId=site-a'), context())).status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});

it('forwards only exact queries with the gated server session and preserves upstream no-store status', async () => {
  jest.mocked(requireRequestAuth).mockResolvedValueOnce({ ...auth, tenant: 'tenant-b' });
  fetcher.mockResolvedValueOnce(Response.json({ status: 'tickets' }));
  const request = browser('siteId=site-a&from=1&to=2&limit=50');
  const ok = await GET(request, context());
  expect(requireRequestAuth).toHaveBeenCalledWith(request);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe('http://api-gateway-core:3001/api/ticketing/command-tower/v3/site-tickets?siteId=site-a&from=1&to=2&limit=50');
  expect(init).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'error' });
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe('Bearer server-token');
  expect(headers.has(AUTHENTICATED_SCOPE_HEADER)).toBe(false);
  expect(ok.headers.get('cache-control')).toBe('no-store');

  fetcher.mockResolvedValueOnce(Response.json({ detail: 'private owner input' }, { status: 403 }));
  const denied = await GET(browser('siteId=site-a'), context('ticket'));
  expect(denied.status).toBe(403);
  expect(String(fetcher.mock.calls[1]?.[0])).toBe('http://api-gateway-core:3001/api/ticketing/command-tower/v3/ticket?siteId=site-a');
  expect(await denied.text()).toBe('');
  fetcher.mockRejectedValueOnce(new Error('owner unavailable'));
  expect((await GET(browser('siteId=site-a'), context())).status).toBe(503);
});

it('refuses duplicate selectors and preserves the verified stale-session refusal without dispatch', async () => {
  expect((await GET(browser('siteId=site-a&siteId=other-site'), context())).status).toBe(400);
  expect((await GET(browser('siteId=site-a&tenantId=spoofed'), context())).status).toBe(400);
  jest.mocked(requireRequestAuth).mockResolvedValueOnce(NextResponse.json({ error: 'Session changed' },
    { status: 409, headers: { [AUTHENTICATED_SCOPE_HEADER]: 'changed' } }));
  const stale = await GET(browser('siteId=site-a', 'old-scope'), context());
  expect(stale.status).toBe(409);
  expect(stale.headers.get(AUTHENTICATED_SCOPE_HEADER)).toBe('changed');
  expect(stale.headers.get('cache-control')).toBe('no-store');
  expect(fetcher).not.toHaveBeenCalled();
});