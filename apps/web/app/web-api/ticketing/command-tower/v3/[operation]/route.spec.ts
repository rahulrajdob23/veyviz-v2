import { NextRequest, NextResponse } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { COMMAND_TOWER_ESCALATION_REASONS_HEADER } from '@veyviz/contracts/dist/incident-task-context-v3';
import { GET, POST } from './route';

jest.mock('@/lib/auth/request-auth', () => ({ requireRequestAuth: jest.fn() }));
jest.mock('@/lib/server/upstream-policy', () => ({ resolveCoreApiBase: () => 'http://api-gateway-core:3001' }));

const enabledKey = 'VEYVIZ_COMMAND_TOWER_WEB_ENABLED';
const previousEnabled = process.env[enabledKey];
const actionsKey = 'VEYVIZ_COMMAND_TOWER_ACTIONS_ENABLED';
const previousActions = process.env[actionsKey];
const previousInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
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
  delete process.env[actionsKey];
  delete process.env.INTERNAL_SERVICE_TOKEN;
  globalThis.fetch = fetcher;
  jest.mocked(requireRequestAuth).mockResolvedValue(auth);
});

afterEach(() => {
  globalThis.fetch = nativeFetch;
  if (previousEnabled === undefined) delete process.env[enabledKey];
  else process.env[enabledKey] = previousEnabled;
  if (previousActions === undefined) delete process.env[actionsKey];
  else process.env[actionsKey] = previousActions;
  if (previousInternalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
  else process.env.INTERNAL_SERVICE_TOKEN = previousInternalToken;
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

it('authenticates exact site summary queries without allowing pagination or alternate scopes', async () => {
  const summary = context('site-summary');
  const params = 'siteId=site-a&from=1&to=2&state=all&limit=50';
  expect((await GET(browser(params, null), summary)).status).toBe(401);
  expect((await GET(browser(`${params}&cursor=YW5jaG9y`), summary)).status).toBe(400);
  expect((await GET(browser(`${params}&areaId=other-area`), summary)).status).toBe(400);
  expect((await GET(browser(`${params}&staffGroupId=team-a`), summary)).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();

  fetcher.mockResolvedValueOnce(Response.json({ status: 'sites' }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const response = await GET(browser(params), summary);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe(`http://api-gateway-core:3001/api/ticketing/command-tower/v3/site-summary?${params}`);
  expect(new Headers(init?.headers).get('authorization')).toBe('Bearer server-token');
  expect((await GET(browser(params), summary)).status).toBe(404);
});

it('forwards filter choices only through the summary route and exact selectors only through the ticket list', async () => {
  const params = 'siteId=site-a&from=1&to=2&state=all&limit=50';
  const choices = `${params}&includeFilterChoices=1`;
  const filtered = `${params}&areaId=area-a&staffGroupId=team-a`;
  fetcher.mockImplementation(async () => Response.json({}));
  expect((await GET(browser(choices), context())).status).toBe(400);
  expect((await GET(browser(choices), context('site-summary'))).status).toBe(200);
  expect((await GET(browser(filtered), context())).status).toBe(200);
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
    `http://api-gateway-core:3001/api/ticketing/command-tower/v3/site-summary?${choices}`,
    `http://api-gateway-core:3001/api/ticketing/command-tower/v3/site-tickets?${filtered}`,
  ]);
});

it('forwards the reason opt-in only for an authenticated ticket detail read', async () => {
  fetcher.mockImplementation(async () => Response.json({}));
  const request = browser('siteId=site-a');
  request.headers.set(COMMAND_TOWER_ESCALATION_REASONS_HEADER, '1');
  expect((await GET(request, context('ticket'))).status).toBe(200);
  expect((await GET(request, context('site-summary'))).status).toBe(200);
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(COMMAND_TOWER_ESCALATION_REASONS_HEADER)).toBe('1');
  expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).has(COMMAND_TOWER_ESCALATION_REASONS_HEADER)).toBe(false);
});

const actionQuery = 'siteId=site-a&registryId=camera-a&incidentId=incident-a&eventId=event-a&cycleId=cycle-a';
const release = { action: 'release', eventId: 'event-a', cycleId: 'cycle-a', expectedVersion: 3, commandId: 'command-a' };
const releaseReceipt = { version: 3, eventType: 'operations.ledger.ticket.transition.v3', tenantId: 'tenant-a',
  siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', openingAlertId: 'alert-a',
  sourceEventId: 'source-a', eventId: release.eventId, cycleId: release.cycleId, eventVersion: 4,
  commandId: release.commandId, actorId: 'actor-a', occurredAt: 1, action: 'release', state: 'unclaimed',
  severity: 'critical', assignedGroupId: 'team-a', staffGroupRevision: 1, assigneeId: null, policyRevision: 'policy-a' };
const actionRequest = (command: unknown, query = actionQuery, origin: string | null = 'https://hub.example.test') =>
  new NextRequest(`https://hub.example.test/web-api/ticketing/command-tower/v3/ticket-actions?${query}`, {
    method: 'POST', body: JSON.stringify(command), headers: {
      host: 'hub.example.test', ...(origin && { origin }), 'content-type': 'application/json',
      [AUTHENTICATED_SCOPE_HEADER]: 'scope-a', Authorization: 'Bearer browser-spoof',
    },
  });
const actionRoute = context('ticket-actions');

it('gates action requests and refuses foreign origins, duplicate selectors and unsupported bodies', async () => {
  expect((await POST(actionRequest(release), actionRoute)).status).toBe(404);
  process.env[actionsKey] = 'true';
  expect((await POST(actionRequest(release, actionQuery, 'https://foreign.example.test'), actionRoute)).status).toBe(403);
  expect((await POST(actionRequest(release, actionQuery, null), actionRoute)).status).toBe(403);
  expect(requireRequestAuth).not.toHaveBeenCalled();
  expect((await POST(actionRequest(release, `${actionQuery}&cycleId=other`), actionRoute)).status).toBe(400);
  expect((await POST(actionRequest({ ...release, eventId: 'other' }), actionRoute)).status).toBe(400);
  expect((await POST(actionRequest({ ...release, action: 'reopen' }), actionRoute)).status).toBe(400);
  expect((await POST(actionRequest({ ...release, actorId: 'spoofed' }), actionRoute)).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

it('forwards a note-free release with the current session and exposes only its exact 200 receipt', async () => {
  process.env[actionsKey] = 'true';
  fetcher.mockResolvedValueOnce(Response.json(releaseReceipt));
  const response = await POST(actionRequest(release), actionRoute);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(releaseReceipt);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const [url, init] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe(`http://api-gateway-core:3001/api/ticketing/command-tower/v3/ticket-actions?${actionQuery}`);
  expect(init).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error' });
  expect(JSON.parse(String(init?.body))).toEqual(release);
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe('Bearer server-token');
  expect(headers.has(AUTHENTICATED_SCOPE_HEADER)).toBe(false);

  fetcher.mockResolvedValueOnce(Response.json({ detail: 'private conflict' }, { status: 409 }));
  const conflict = await POST(actionRequest(release), actionRoute);
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).toBe('');
  fetcher.mockResolvedValueOnce(Response.json({ ...releaseReceipt, actorId: 'other' }));
  expect((await POST(actionRequest(release), actionRoute)).status).toBe(502);
});
