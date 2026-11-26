import { TicketDrilldownQuerySchema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { createCommandTowerReader } from './command-tower-reader';

const nativeFetch = globalThis.fetch;
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const reader = createCommandTowerReader('current-login-scope', 'tenant-a');
const query = TicketDrilldownQuerySchema.parse({ level: 'tickets', siteId: 'site-a', from: 1, to: 2, limit: 1, cursor: 'YW5jaG9y' });
const selection = { tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a',
  eventId: 'event-a', incidentId: 'incident-a', cycleId: 'cycle-a' };
const { cycleId, ...ticketIdentity } = selection;
const status = { ...ticketIdentity, available: true, actions: [],
  task: { cycleId, eventVersion: 1, state: 'unclaimed', severity: 'critical', assigneeId: null,
    assignedGroupId: 'team-a', staffGroupRevision: 1, workflowId: 'workflow-a', policyRevision: 'policy-a', verificationRequired: false },
};
const detail = { status, timeline: [] };
const page = { tenantId: 'tenant-a', status: 'tickets', query, tickets: [status], nextCursor: 'bmV4dA' };

beforeEach(() => {
  fetcher.mockReset();
  globalThis.fetch = fetcher;
});

afterEach(() => { globalThis.fetch = nativeFetch; });

it('loads the selected site and exact detail through same-origin no-store session requests', async () => {
  const { signal } = new AbortController();
  fetcher.mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(Response.json(detail));
  await expect(reader.readDrilldown(query, signal)).resolves.toEqual(page);
  await expect(reader.read(selection, signal)).resolves.toEqual(detail);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/web-api/ticketing/command-tower/v3/site-tickets?siteId=site-a&from=1&to=2&state=all&limit=1&cursor=YW5jaG9y',
    '/web-api/ticketing/command-tower/v3/ticket?siteId=site-a&registryId=camera-a&incidentId=incident-a&eventId=event-a&cycleId=cycle-a',
  ]);
  for (const [, init] of fetcher.mock.calls) expect(init).toMatchObject({
    cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal,
    headers: { [AUTHENTICATED_SCOPE_HEADER]: 'current-login-scope' },
  });
});

it('preserves denied and unavailable owner statuses without a fallback read', async () => {
  const { signal } = new AbortController();
  fetcher.mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(reader.readDrilldown(query, signal)).rejects.toMatchObject({ status: 403 });
  await expect(reader.read(selection, signal)).rejects.toMatchObject({ status: 503 });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('refuses wrong-scope rows, mismatched ticket cycles and canceled identity results', async () => {
  const request = new AbortController();
  fetcher.mockResolvedValueOnce(Response.json({ ...page, tickets: [{ ...status, siteId: 'other-site' }] }));
  await expect(reader.readDrilldown(query, request.signal)).rejects.toMatchObject({ status: 403 });
  fetcher.mockResolvedValueOnce(Response.json({ ...detail, status: { ...status, task: { ...status.task, cycleId: 'other-cycle' } } }));
  await expect(reader.read(selection, request.signal)).rejects.toMatchObject({ status: 403 });
  await expect(reader.read({ ...selection, tenantId: 'other-tenant' }, request.signal)).rejects.toMatchObject({ status: 403 });
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockImplementationOnce(async () => { request.abort(); return Response.json(detail); });
  await expect(reader.read(selection, request.signal)).rejects.toMatchObject({ name: 'AbortError' });
});