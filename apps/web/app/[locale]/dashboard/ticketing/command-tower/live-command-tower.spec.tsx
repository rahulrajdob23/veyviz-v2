/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { randomUUID } from 'node:crypto';
import type { IncidentTaskStatusV3Result, TicketTransitionV3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { TicketDetailRequestError } from '@/components/operations-ledger/ticket-command-tower';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { LiveCommandTower, type CommandTowerReader } from './live-command-tower';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => mockLocale }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: {
  tenant: 'tenant-a', subject: 'actor-a',
} }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'scope-a' }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: {
  tenant: { realm: 'tenant-a' }, principalType: 'user', principalIds: ['actor-a'], permissions: [],
  scopedPermissions: ['operations.ledger.read', ...(mockCanReadAlerts ? ['alerts.alerts.read'] : [])],
}, loading: false }) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({
  ready: true, requestSiteId: mockSiteId, sites: [{ id: 'site-a', name: 'North' }, { id: 'site-b', name: 'South' }],
}) }));

const selection = { tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a',
  eventId: 'event-a', incidentId: 'incident-a', cycleId: 'cycle-a' };
const status: Extract<IncidentTaskStatusV3Result, { available: true }> = {
  available: true, tenantId: selection.tenantId, siteId: selection.siteId,
  registryId: selection.registryId, eventId: selection.eventId, incidentId: selection.incidentId,
  task: { cycleId: selection.cycleId, eventVersion: 1, state: 'unclaimed', severity: 'critical', assigneeId: null,
    assignedGroupId: 'team-a', staffGroupRevision: 3, workflowId: 'workflow-a', policyRevision: 'policy-a',
    verificationRequired: false, acceptanceDueAt: Date.UTC(2025, 0, 1) },
  actions: [{ action: 'claim', evidenceRefs: {} }],
};

let mockLocale = 'en';
let mockSiteId: string | undefined;
let mockCanReadAlerts = false;
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;

const drilldown = () => jest.fn<ReturnType<CommandTowerReader['readDrilldown']>, Parameters<CommandTowerReader['readDrilldown']>>();
const read = () => jest.fn<ReturnType<CommandTowerReader['read']>, Parameters<CommandTowerReader['read']>>();
const ticketRows = (current = () => status) => drilldown().mockImplementation(async query => query.level === 'site'
  ? { status: 'unavailable', tenantId: selection.tenantId, query }
  : { status: 'tickets', tenantId: selection.tenantId, query, tickets: [current()] });
const render = (reader?: CommandTowerReader, gatewayActionsEnabled = false) =>
  act(async () => root.render(<LiveCommandTower tenantId="tenant-a" actorId="actor-a" reader={reader} {...{ gatewayActionsEnabled }} />));

beforeEach(() => {
  mockLocale = 'en';
  mockSiteId = undefined;
  mockCanReadAlerts = false;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it('shows unavailable in Arabic without an adapter and waits for a chosen site before requests', async () => {
  mockLocale = 'ar';
  await render();
  expect(host.querySelector('section')?.dir).toBe('rtl');
  expect(host.textContent).toContain('خدمة التذاكر المباشرة غير متاحة.');
  const readDrilldown = drilldown();
  await render({ readDrilldown, read: read() });
  expect(host.textContent).toContain('اختر موقعًا متاحًا');
  expect(readDrilldown).not.toHaveBeenCalled();
});

it('reads only the selected site and opens its exact ticket with no mutation controls', async () => {
  mockSiteId = 'site-a';
  const readDrilldown = drilldown().mockImplementation(async query => query.level === 'site' ? {
    status: 'sites', tenantId: selection.tenantId, query, sites: [{ siteId: 'site-a', label: 'North',
      total: 11, unattended: 5, sla_breached: 3, pending_verify: 2, in_progress: 3, resolved: 1 }],
  } : { status: 'tickets', tenantId: selection.tenantId, query, tickets: [status] });
  const readTicket = read().mockResolvedValue({ status, timeline: [] });
  await render({ readDrilldown, read: readTicket });
  expect(readDrilldown).toHaveBeenCalledTimes(2);
  expect(readDrilldown).toHaveBeenCalledWith(expect.objectContaining({ level: 'site', siteId: 'site-a' }), expect.any(AbortSignal));
  expect(readDrilldown).toHaveBeenCalledWith(expect.objectContaining({ level: 'tickets', siteId: 'site-a' }), expect.any(AbortSignal));
  expect(Array.from(host.querySelectorAll('dl dd'), value => value.textContent)).toEqual(['5', '3', '2', '11']);
  expect(host.textContent).toContain('Unattended ticket past acceptance due');
  expect(host.textContent).toContain('Owner · Unassigned');
  expect(host.textContent).toContain('Acceptance due');
  expect(host.querySelector('button[aria-label="Open ticket event-a"]')).not.toBeNull();
  const open = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Inspect ticket');
  if (!open) throw new Error('Expected selected-site ticket');
  await act(async () => open.click());
  expect(readTicket).toHaveBeenCalledWith(selection, expect.any(AbortSignal));
  const detail = document.querySelector('[role="dialog"]');
  expect(detail?.textContent).toContain('Ticket reference');
  const closure = Array.from(detail?.querySelectorAll('dt') ?? []).find(label => label.textContent === 'Closure requirement');
  expect(closure?.nextElementSibling?.textContent).toBe('Close');
  expect(detail?.textContent).not.toContain('Waiting for independent verification.');
  expect(detail?.textContent).not.toContain('Claim');
});

it('shows committed assignment and escalation history and links evidence only for the same readable incident', async () => {
  mockSiteId = 'site-a';
  const current: typeof status = { ...status, task: {
    ...status.task, state: 'resolved', eventVersion: 3, assigneeId: 'backup-b', verificationRequired: true,
  }, actions: [] };
  const opened: TicketTransitionV3 = {
    ...selection, version: 3, eventType: 'operations.ledger.ticket.transition.v3',
    openingAlertId: 'alert-a', sourceEventId: 'source-a', eventVersion: 1,
    commandId: 'open-a', actorId: 'actor-a', occurredAt: 1, action: 'open',
    state: 'unclaimed', severity: 'high', assigneeId: null, assignedGroupId: 'team-a',
    staffGroupRevision: 3, policyRevision: 'policy-a',
  };
  const escalated: TicketTransitionV3 = { ...opened, eventVersion: 2, commandId: 'escalation-a',
    occurredAt: 2, action: 'escalate', state: 'assigned', severity: 'critical', assigneeId: 'backup-b', escalationLevel: 2 };
  const closed: TicketTransitionV3 = { ...opened, eventVersion: 3, commandId: 'close-a',
    actorId: 'backup-b', occurredAt: 3, action: 'resolve', state: 'resolved', severity: 'critical', assigneeId: 'backup-b' };
  const readDrilldown = ticketRows(() => current);
  const reason = { eventVersion: escalated.eventVersion, commandId: escalated.commandId, reason: 'no_eligible_members' } as const;
  const readTicket = read().mockResolvedValue({ status: current, timeline: [opened, escalated, closed], escalationReasons: [reason] });
  const reader = { readDrilldown, read: readTicket };
  const openTicket = async () => {
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="Open ticket event-a"]');
    if (!button) throw new Error('Expected selected-site ticket');
    await act(async () => button.click());
    return document.querySelector('[role="dialog"]');
  };

  await render(reader);
  const withoutAlertAccess = await openTicket();
  expect(withoutAlertAccess?.textContent).toContain('Effective priority: Critical');
  expect(withoutAlertAccess?.textContent).toContain('Waiting for independent verification.');
  expect(withoutAlertAccess?.querySelector('ol')?.textContent).toContain('Escalation level: 2');
  expect(withoutAlertAccess?.querySelector('ol')?.textContent).toContain('Escalation reason: No eligible staff members');
  expect(withoutAlertAccess?.querySelector('ol')?.textContent).not.toContain('no_eligible_members');
  expect(withoutAlertAccess?.querySelector('ol')?.textContent).toContain('Assigned staff: backup-b');
  expect(withoutAlertAccess?.querySelector('a[href^="/alerts?"]')).toBeNull();

  mockCanReadAlerts = true;
  await render(reader);
  const withAlertAccess = await openTicket();
  expect(withAlertAccess?.querySelector('a')?.getAttribute('href')).toBe('/alerts?alertId=alert-a&incidentId=incident-a');

  readTicket.mockResolvedValue({ status: current, timeline: [opened, escalated, { ...closed, openingAlertId: 'different-alert' }],
    escalationReasons: [{ ...reason, commandId: 'different-command' }] });
  const refresh = Array.from(withAlertAccess?.querySelectorAll('button') ?? []).find(button => button.textContent === 'Refresh ticket');
  if (!refresh) throw new Error('Expected ticket refresh');
  await act(async () => refresh.click());
  expect(withAlertAccess?.querySelector('a[href^="/alerts?"]')).toBeNull();
  expect(withAlertAccess?.querySelector('ol')?.textContent).not.toContain('No eligible staff members');
});

it('rejects a cross-site result without exposing a ticket from the previous site', async () => {
  mockSiteId = 'site-a';
  const readDrilldown = ticketRows();
  const reader = { readDrilldown, read: read() };
  await render(reader);
  expect(host.textContent).toContain(selection.eventId);
  mockSiteId = 'site-b';
  await render(reader);
  expect(host.textContent).toContain('This site is unavailable for your access.');
  expect(host.textContent).not.toContain(selection.eventId);
  expect(reader.read).not.toHaveBeenCalled();
});

it('filters the ticket list using authorized choices while preserving the overall site totals', async () => {
  mockSiteId = 'site-a';
  let summaryUnavailable = false;
  const other = { ...status, eventId: 'event-b', task: { ...status.task, assignedGroupId: 'team-b' } };
  const readDrilldown = drilldown().mockImplementation(async query => {
    const scope = { tenantId: selection.tenantId, query };
    if (query.level !== 'site') return { ...scope, status: 'tickets',
      tickets: query.areaId === 'area-a' || query.staffGroupId === 'team-a' ? [status] : [status, other] };
    if (summaryUnavailable) return { ...scope, status: 'unavailable' };
    return { ...scope, status: 'sites',
      sites: [{ siteId: 'site-a', label: 'North', total: 11, unattended: 5, sla_breached: 3,
        pending_verify: 2, in_progress: 3, resolved: 1 }],
      filterChoices: { areas: [{ areaId: 'area-a', label: 'Front desk' }, { areaId: 'area-b' }], staffGroupIds: ['team-a', 'team-b'] },
    };
  });
  await render({ readDrilldown, read: read() });
  expect(host.textContent).toContain('event-b');
  expect(readDrilldown).toHaveBeenCalledWith(expect.objectContaining({ level: 'site', includeFilterChoices: '1' }), expect.any(AbortSignal));
  const [area, group] = host.querySelectorAll('select');
  if (!area || !group) throw new Error('Expected owner-provided ticket filters');
  expect(Array.from(area.options, option => option.textContent)).toEqual(['All areas', 'Front desk', 'area-b']);
  await act(async () => { area.value = 'area-a'; area.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { group.value = 'team-a'; group.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(readDrilldown.mock.calls.at(-1)?.[0]).toMatchObject({ level: 'tickets', siteId: 'site-a', areaId: 'area-a', staffGroupId: 'team-a' });
  expect(readDrilldown.mock.calls.filter(([query]) => query.level === 'site')).toHaveLength(1);
  expect(Array.from(host.querySelectorAll('dl dd'), value => value.textContent)).toEqual(['5', '3', '2', '11']);
  expect(host.textContent).not.toContain('event-b');
  const click = async (label: string) => {
    const button = Array.from(host.querySelectorAll('button')).find(item => item.textContent === label);
    if (!button) throw new Error(`Expected button ${label}`);
    await act(async () => button.click());
  };
  summaryUnavailable = true;
  readDrilldown.mockClear();
  await click('Refresh site');
  expect(host.textContent).toContain('The selected filters are unavailable.');
  expect(readDrilldown.mock.calls.map(([query]) => query.level)).toEqual(['site']);
  expect(host.textContent).not.toContain('event-b');
  await click('Clear area and group filters');
  expect(readDrilldown.mock.calls.at(-1)?.[0]).toMatchObject({ level: 'tickets', siteId: 'site-a' });
  expect(readDrilldown.mock.calls.at(-1)?.[0]).not.toHaveProperty('staffGroupId');
  expect(host.textContent).toContain('event-b');
});

it('mounts the authenticated browser reader when the server enables Gateway reads', async () => {
  mockSiteId = 'site-a';
  const previousFetch = globalThis.fetch;
  const fetcher = jest.fn(async (resource: string) => {
    const url = new URL(resource, 'https://hub.example.test');
    if (url.pathname.endsWith('/site-summary')) return { ok: false, status: 404 };
    const params = Object.fromEntries(url.searchParams.entries());
    return { ok: true, json: async () => ({ status: 'tickets', tenantId: selection.tenantId,
      query: { ...params, level: 'tickets', from: Number(params.from), to: Number(params.to), limit: Number(params.limit) },
      tickets: [status] }) };
  });
  const needsAbortCheck = typeof AbortSignal.prototype.throwIfAborted !== 'function';
  if (needsAbortCheck) {
    // Jest's jsdom supplies AbortSignal without the browser's synchronous abort check.
    Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', {
      configurable: true,
      value(this: AbortSignal) {
        if (this.aborted) throw this.reason;
      },
    });
  }
  globalThis.fetch = fetcher as unknown as typeof fetch;
  try {
    await act(async () => root.render(<LiveCommandTower tenantId="tenant-a" actorId="actor-a" gatewayReadsEnabled />));
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(
      /^\/web-api\/ticketing\/command-tower\/v3\/site-summary\?siteId=site-a&/,
    ), expect.objectContaining({ cache: 'no-store', headers: { [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' } }));
    expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(
      /^\/web-api\/ticketing\/command-tower\/v3\/site-tickets\?siteId=site-a&/,
    ), expect.objectContaining({ cache: 'no-store', headers: { [AUTHENTICATED_SCOPE_HEADER]: 'scope-a' } }));
    expect(host.textContent).toContain('Site totals could not be read.');
    expect(host.querySelector('select')).toBeNull();
    expect(host.querySelector('button[aria-label="Open ticket event-a"]')).not.toBeNull();
  } finally {
    globalThis.fetch = previousFetch;
    if (needsAbortCheck) Reflect.deleteProperty(AbortSignal.prototype, 'throwIfAborted');
  }
});

it('reuses the exact note-free Release command on an uncertain result and reviews current actions after a 409', async () => {
  mockSiteId = 'site-a';
  const uuid = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: randomUUID });
  let current: Extract<IncidentTaskStatusV3Result, { available: true }> = {
    ...status, task: { ...status.task, state: 'accepted', assigneeId: 'actor-a' },
    actions: [{ action: 'release', evidenceRefs: {} }],
  };
  const readDrilldown = ticketRows(() => current);
  const readTicket = read().mockImplementation(async () => ({ status: current, timeline: [] }));
  const transition = jest.fn<ReturnType<NonNullable<CommandTowerReader['transition']>>, Parameters<NonNullable<CommandTowerReader['transition']>>>()
    .mockRejectedValueOnce(new TicketDetailRequestError(503))
    .mockImplementationOnce(async (_, command) => {
      current = { ...status, task: { ...status.task, eventVersion: 2 } };
      return { ...selection, version: 3, eventType: 'operations.ledger.ticket.transition.v3', eventVersion: 2,
        openingAlertId: 'alert-a', sourceEventId: 'source-a', commandId: command.commandId, actorId: 'actor-a',
        occurredAt: 1, action: 'release', state: 'unclaimed', assigneeId: null, severity: 'critical',
        assignedGroupId: 'team-a', staffGroupRevision: 3, policyRevision: 'policy-a' };
    })
    .mockImplementationOnce(async () => {
      current = { ...status, task: { ...status.task, eventVersion: 3, state: 'accepted', assigneeId: 'other' }, actions: [] };
      throw new TicketDetailRequestError(409);
    });
  const click = async (text: string) => {
    const button = Array.from(document.querySelectorAll('button')).find(item => item.textContent?.trim() === text);
    if (!button) throw new Error(`Expected button ${text}`);
    await act(async () => button.click());
  };
  try {
    await render({ readDrilldown, read: readTicket, transition }, true);
    await click('Open ticket');
    await click('Release to group');
    expect(document.querySelector('textarea')?.required).toBe(false);
    await click('Confirm action');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('The change could not be confirmed');
    await click('Confirm action');
    expect(transition.mock.calls[0]?.[1]).toEqual(transition.mock.calls[1]?.[1]);
    expect(transition.mock.calls[1]?.[1]).not.toHaveProperty('note');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Ticket updated.');

    await click('Claim');
    await click('Confirm action');
    expect(transition).toHaveBeenCalledTimes(3);
    expect(transition.mock.calls[2]?.[1]).toMatchObject({ action: 'claim', expectedVersion: 2 });
    expect(readTicket).toHaveBeenLastCalledWith(selection, expect.any(AbortSignal));
    const reconciled = document.querySelector('[role="dialog"]');
    expect(reconciled?.textContent).toContain('Review the latest ticket before acting.');
    expect(reconciled?.textContent).toContain('No actions are available');
    expect(reconciled?.querySelector('form')).toBeNull();
    await click('Close investigation');
    expect(readDrilldown.mock.calls.map(([query]) => query.level)).toEqual(['site', 'tickets', 'site', 'tickets']);
    expect(host.textContent).toContain('other');
  } finally {
    if (uuid) Object.defineProperty(crypto, 'randomUUID', uuid);
    else Reflect.deleteProperty(crypto, 'randomUUID');
  }
});
