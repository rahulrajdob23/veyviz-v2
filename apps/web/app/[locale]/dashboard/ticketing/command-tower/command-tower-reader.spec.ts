import { TicketDrilldownQuerySchema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { COMMAND_TOWER_ESCALATION_REASONS_HEADER } from '@veyviz/contracts/dist/incident-task-context-v3';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { createCommandTowerReader } from './command-tower-reader';

const nativeFetch = globalThis.fetch;
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const reader = createCommandTowerReader('current-login-scope', 'tenant-a');
const query = TicketDrilldownQuerySchema.parse({ level: 'tickets', siteId: 'site-a', from: 1, to: 2, limit: 1, cursor: 'YW5jaG9y' });
const summaryQuery = TicketDrilldownQuerySchema.parse({ level: 'site', siteId: 'site-a', from: 1, to: 2 });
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
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).has(COMMAND_TOWER_ESCALATION_REASONS_HEADER)).toBe(false);
  expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get(COMMAND_TOWER_ESCALATION_REASONS_HEADER)).toBe('1');
});

it('preserves denied and unavailable owner statuses without a fallback read', async () => {
  const { signal } = new AbortController();
  fetcher.mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(reader.readDrilldown(query, signal)).rejects.toMatchObject({ status: 403 });
  await expect(reader.read(selection, signal)).rejects.toMatchObject({ status: 503 });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('reads one owner site summary and keeps an older 404 separate from paginated tickets', async () => {
  const { signal } = new AbortController();
  const site = { siteId: 'site-a', label: 'North', total: 12, unattended: 3, sla_breached: 2,
    in_progress: 3, pending_verify: 2, resolved: 4 };
  const summary = { tenantId: 'tenant-a', status: 'sites', query: summaryQuery, sites: [site] };
  fetcher.mockResolvedValueOnce(Response.json(summary))
    .mockResolvedValueOnce(Response.json({ ...summary, sites: [{ ...site, siteId: 'other-site' }] }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json(page));
  await expect(reader.readDrilldown(summaryQuery, signal)).resolves.toEqual(summary);
  await expect(reader.readDrilldown(summaryQuery, signal)).rejects.toMatchObject({ status: 403 });
  await expect(reader.readDrilldown(summaryQuery, signal)).resolves.toEqual({
    tenantId: 'tenant-a', query: summaryQuery, status: 'unavailable',
  });
  await expect(reader.readDrilldown(query, signal)).resolves.toEqual(page);
  await expect(reader.readDrilldown({ ...summaryQuery, cursor: 'YW5jaG9y' }, signal)).rejects.toMatchObject({ status: 400 });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    ...Array(3).fill('/web-api/ticketing/command-tower/v3/site-summary?siteId=site-a&from=1&to=2&state=all&limit=50'),
    '/web-api/ticketing/command-tower/v3/site-tickets?siteId=site-a&from=1&to=2&state=all&limit=1&cursor=YW5jaG9y',
  ]);
});

it('uses signed-summary choices where available and reads the older summary on a rejected opt-in', async () => {
  const { signal } = new AbortController();
  const site = { siteId: 'site-a', label: 'North', total: 4, unattended: 1, sla_breached: 0,
    in_progress: 2, pending_verify: 0, resolved: 1 };
  const base = { tenantId: 'tenant-a', status: 'sites', query: summaryQuery, sites: [site] };
  const requested = TicketDrilldownQuerySchema.parse({ ...summaryQuery, includeFilterChoices: '1' });
  const extended = { ...base, query: requested, filterChoices: { areas: [{ areaId: 'area-a', label: 'Front' }], staffGroupIds: ['team-a'] } };
  fetcher.mockResolvedValueOnce(Response.json(extended))
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
    .mockResolvedValueOnce(Response.json(base));
  await expect(reader.readDrilldown(requested, signal)).resolves.toEqual(extended);
  await expect(reader.readDrilldown(requested, signal)).resolves.toEqual({ ...base, query: requested });
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url), 'https://hub.example.test').searchParams.get('includeFilterChoices')))
    .toEqual(['1', '1', null]);
});

it('sends both Ticketing filters and refuses a row whose assigned group disagrees', async () => {
  const { signal } = new AbortController();
  const filtered = TicketDrilldownQuerySchema.parse({ ...query, areaId: 'area-a', staffGroupId: 'team-a' });
  fetcher.mockResolvedValueOnce(Response.json({ ...page, query: filtered }))
    .mockResolvedValueOnce(Response.json({ ...page, query: filtered, tickets: [{ ...status, task: { ...status.task,
      assignedGroupId: 'team-b' } }] }));
  await expect(reader.readDrilldown(filtered, signal)).resolves.toMatchObject({ tickets: [status] });
  await expect(reader.readDrilldown(filtered, signal)).rejects.toMatchObject({ status: 403 });
  const url = new URL(String(fetcher.mock.calls[0]?.[0]), 'https://hub.example.test');
  expect(url.searchParams.get('areaId')).toBe('area-a');
  expect(url.searchParams.get('staffGroupId')).toBe('team-a');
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

it('admits only Claim and Release, preserves conflict status and sends an exact authenticated command', async () => {
  expect(reader.transition).toBeUndefined();
  const active = createCommandTowerReader('current-login-scope', 'tenant-a', true);
  const transition = active.transition;
  if (!transition) throw new Error('Expected gated action adapter');
  const { signal } = new AbortController();
  const actions = [{ action: 'release', evidenceRefs: {} }, { action: 'force_assign', evidenceRefs: {} }];
  fetcher.mockResolvedValueOnce(Response.json({ ...detail, status: { ...status, actions } }));
  await expect(active.read(selection, signal)).resolves.toMatchObject({ status: { actions: [actions[0]] } });

  const command = { action: 'release', eventId: selection.eventId, cycleId, commandId: 'release-command', expectedVersion: 1 } as const;
  const receipt = { ...selection, version: 3, eventType: 'operations.ledger.ticket.transition.v3', eventVersion: 2,
    openingAlertId: 'alert-a', sourceEventId: 'source-a', commandId: command.commandId, actorId: 'actor-a',
    occurredAt: 1, action: command.action, state: 'unclaimed', severity: 'critical', assignedGroupId: 'team-a',
    staffGroupRevision: 1, assigneeId: null, policyRevision: 'policy-a' };
  await expect(transition(selection, { ...command, action: 'reopen' }, signal)).rejects.toMatchObject({ status: 400 });
  await expect(transition({ ...selection, tenantId: 'other-tenant' }, command, signal)).rejects.toMatchObject({ status: 403 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 409 })).mockResolvedValueOnce(Response.json(receipt));
  await expect(transition(selection, command, signal)).rejects.toMatchObject({ status: 409 });
  await expect(transition(selection, command, signal)).resolves.toEqual(receipt);
  for (const [url, init] of fetcher.mock.calls.slice(1)) {
    expect(url).toBe('/web-api/ticketing/command-tower/v3/ticket-actions?siteId=site-a&registryId=camera-a&incidentId=incident-a&eventId=event-a&cycleId=cycle-a');
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal,
      headers: { [AUTHENTICATED_SCOPE_HEADER]: 'current-login-scope', 'content-type': 'application/json' } });
    expect(JSON.parse(String(init?.body))).toEqual(command);
  }
});
