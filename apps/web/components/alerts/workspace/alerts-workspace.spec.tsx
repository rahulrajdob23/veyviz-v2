/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertsWorkspace } from './alerts-workspace';
import type { useAlertsWorkspace } from './use-alerts-workspace';
import type { WorkspaceAlert } from './workspace-state';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('./workspace.module.css', () => ({ __esModule: true, default: new Proxy({}, { get: (_target, key) => String(key) }) }));
let mockLocale = 'en';
let mockLedgerEnabled = false;
let mockLedgerAllowed = false;
let mockPolicyAllowed = false;
jest.mock('next-intl', () => {
  const workspace = require('@/i18n/messages/alerts-workspace').ALERTS_WORKSPACE_MESSAGES;
  const dashboard = require('@/i18n/messages/dashboard').DASHBOARD_MESSAGES;
  const base: Record<string, any> = { en: require('@/i18n/messages/en.json'), ar: require('@/i18n/messages/ar.json') };
  const cache = new Map();
  return { useLocale: () => mockLocale, useTranslations: (namespace: string) => {
    const cacheKey = mockLocale + ':' + namespace;
    if (!cache.has(cacheKey)) {
      const locale = mockLocale;
      cache.set(cacheKey, (key: string, values: Record<string, unknown> = {}) => {
        const dictionary = namespace === 'alertsWorkspace' ? workspace[locale].alertsWorkspace : namespace === 'alerts' ? base[locale].alerts : dashboard[locale].dashboard;
        const template = key.split('.').reduce((value: any, part: string) => value?.[part], dictionary);
        return String(template ?? key).replace(/\{(\w+)\}/g, (_match, name) => String(values[name] ?? ''));
      });
    }
    return cache.get(cacheKey);
  } };
});
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ loading: false, access: { roles: ['viewer'], permissions: ['alerts.alerts.read', 'alerts.alerts.write', 'camera.streams.read', ...(mockLedgerAllowed ? ['operations.ledger.read'] : []), ...(mockPolicyAllowed ? ['alerts.response_policies.read'] : [])] } }) }));
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => ({ topLevel: { operationsLedger: mockLedgerEnabled } }) }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { tenant: 'tenant-a' } }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant-a:user-a:session-a' }));
jest.mock('@/hooks/use-mock-data', () => ({ useCameras: () => ({ cameras: [], loading: false }) }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn(async () => ({ ok: true, json: async () => ({ data: [] }) })) }));
jest.mock('@/components/live/sd-playback-surface', () => () => null);
jest.mock('@/components/PTZPad', () => () => null);
jest.mock('@/components/alerts/incident-summary-details', () => ({ IncidentSummaryDetails: () => null }));
jest.mock('@/components/alerts/alert-replay-badge', () => ({ AlertReplayBadge: () => null }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a> }));

const incident: WorkspaceAlert = { id: 'event-a', incidentId: 'incident-a', cameraId: 'camera-a', cameraName: 'Entrance', ts: 100,
  severity: 'critical', category: 'suspicious', type: 'intrusion', payloadShort: 'Perimeter intrusion', payload: {},
  detectionCount: 19, incidentStatus: 'active', triageStatus: 'resolved', triageVersion: 2 };
function data(): ReturnType<typeof useAlertsWorkspace> {
  return { owner: 'tenant-a:user-a:session-a:site-all', rows: [incident], facets: undefined, meta: undefined,
    loading: false, loadingMore: false, error: null, forbidden: false, refreshing: false,
    previousFilters: false, connected: false, hasUpdates: false, refresh: jest.fn(), loadMore: jest.fn(),
    preferences: { revision: 0, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [] },
    preferencesReady: true, preferencesError: null, savingPreferences: false, savePreferences: jest.fn(async () => true), reloadPreferences: jest.fn(),
    detail: { triageStatus: 'resolved', triageVersion: 2 }, detailLoading: false, detailError: null, detailRevision: 0, retryDetail: jest.fn(),
    triage: jest.fn(), mutation: null, mutationError: null };
}

describe('Alerts reference workspace interactions', () => {
  it('uses the server summary for both titles while showing the separate policy response', async () => {
    const host = document.createElement('div'); const root = createRoot(host); const current = data();
    const policyResponse = { version: 1, tenantId: 'tenant', decisionId: 'decision', policyId: 'policy', policyRevision: 1,
      caseId: 'case', stageId: 'stage', state: 'active', severity: 'low', occurredAt: 100,
      policyName: 'Lower response', explanation: 'Lower response explanation', registryIds: ['camera-a'],
      incidentIds: ['incident-a'], facts: [{ id: 'fact', incidentId: 'incident-a', eventId: 'event-a', registryId: 'camera-a',
        eventName: 'Entry', sourceAt: 100, confirmedAt: 100, originalSeverity: 'low' }] } as WorkspaceAlert['policyResponse'];
    const secondResponse = { ...policyResponse!, decisionId: 'decision-two', explanation: 'Other authorized response' };
    const item = { ...incident, payloadShort: 'Higher unresolved server summary', policyResponse, policyResponses: [policyResponse!, secondResponse] };
    current.rows = [item]; current.detail = { summary: item.payloadShort, policyResponse, policyResponses: item.policyResponses };
    try {
      await act(async () => root.render(<AlertsWorkspace data={current} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()}
        taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={item} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />));
      expect(host.querySelector('[data-testid="alert-row-event-a"]')?.textContent).toContain(item.payloadShort);
      expect(Array.from(host.querySelectorAll('h2')).some((heading) => heading.textContent?.includes(item.payloadShort))).toBe(true);
      const panels = host.querySelectorAll('[aria-label="Policy response"]');
      expect(panels).toHaveLength(2);expect(panels[0].textContent).toContain(policyResponse!.explanation);
      expect(panels[1].textContent).toContain(secondResponse.explanation);
    } finally { await act(async () => root.unmount()); }
  });

  it('labels a manual source as a staff report rather than a detector occurrence', async () => {
    const host = document.createElement('div'); const root = createRoot(host); const manual = { ...incident, sourceKind: 'manual' as const, detectionCount: 1 };
    const current = data(); current.rows = [manual]; current.detail = { sourceKind: 'manual', sourceEvents: [{ id: 'event-a', ts: 100, summary: 'Staff report' }] };
    try {
      await act(async () => root.render(<AlertsWorkspace data={current} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={manual} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />));
      expect(host.textContent).toContain('Manual report'); expect(host.textContent).toContain('Manual staff report.'); expect(host.textContent).not.toContain('1 det');
    } finally { await act(async () => root.unmount()); }
  });
  it('offers response policies only with their effective read permission', async () => {
    const host = document.createElement('div'); const root = createRoot(host);
    const render = () => <AlertsWorkspace data={data()} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()}
      taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    mockPolicyAllowed = false; await act(async () => root.render(render()));
    expect(host.querySelector('a[href="/alerts/response-policies"]')).toBeNull();
    mockPolicyAllowed = true; await act(async () => root.render(render()));
    expect(host.querySelector('a[href="/alerts/response-policies"]')?.textContent).toBe('Response policies');
    await act(async () => root.unmount()); mockPolicyAllowed = false;
  });
  it('opens only an authorized source event and hides its action while detail is unavailable', async () => {
    const host = document.createElement('div'); const root = createRoot(host); const current = data(); const onFilters = jest.fn();
    current.detail = { sourceEvents: [
      { id: 'event-b', ts: 200, summary: 'Event B' },
      { id: '  ', ts: 300, summary: 'Missing identity' },
      { ts: 400, summary: 'No identity' },
    ] };
    const render = () => <AlertsWorkspace data={current} filters={{ windowMs: 7_200_000 }} onFilters={onFilters} onReset={jest.fn()}
      taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render()));
    await act(async () => Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('View Full Audit History'))!.click());
    const actions = () => Array.from(host.querySelectorAll('button')).filter((button) => button.textContent === 'Open this alert');
    expect(actions()).toHaveLength(1);
    await act(async () => actions()[0].click());
    expect(onFilters).toHaveBeenCalledWith({ alertId: 'event-b', incidentId: incident.incidentId }, true);
    current.detailLoading = true;
    await act(async () => root.render(render()));
    expect(actions()).toHaveLength(0);
    current.detailLoading = false; current.detailError = 'Detail unavailable';
    await act(async () => root.render(render()));
    expect(actions()).toHaveLength(0);
    await act(async () => root.unmount());
  });
  it('pins only the linked event returned in the authorized incident and reports a missing member', async () => {
    const host = document.createElement('div'); const root = createRoot(host); const current = data();
    current.detail = { sourceEvents: [
      { id: 'event-a', ts: 100, severity: 'high', summary: 'Linked evidence' },
      { id: 'event-b', ts: 200, severity: 'low', summary: 'Later evidence' },
    ] };
    const render = (alertId: string, linked = true) => <AlertsWorkspace data={current} filters={{ windowMs: 7_200_000, alertId }} onFilters={jest.fn()} onReset={jest.fn()}
      taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={incident} onSelect={jest.fn()} linked={linked} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render('event-a')));
    const pinned = host.querySelector('[data-testid="linked-alert-event"]');
    expect(pinned?.textContent).toContain('Linked alert');
    expect(pinned?.textContent).toContain('Linked evidence');
    expect(pinned?.textContent).toContain('High');
    expect(pinned?.querySelector('time')?.textContent).toBe(new Date(100).toLocaleString('en'));
    expect(pinned?.textContent).not.toContain('Later evidence');
    current.detailLoading = true;
    await act(async () => root.render(render('event-a')));
    expect(host.querySelector('[data-testid="linked-alert-event"]')).toBeNull();
    current.detailLoading = false;
    await act(async () => root.render(render('event-a', false)));
    expect(host.querySelector('[data-testid="linked-alert-event"]')).toBeNull();
    current.detailError = 'Detail unavailable';
    await act(async () => root.render(render('event-a')));
    expect(host.querySelector('[data-testid="linked-alert-event"]')).toBeNull();
    current.detailError = null;
    await act(async () => root.render(render('missing')));
    expect(host.querySelector('[data-testid="linked-alert-event"]')).toBeNull();
    expect(host.textContent).toContain('Linked alert is unavailable.');
    await act(async () => root.unmount());
  });
  it('loads incident deliveries without diagnostic anchors and reloads an empty result on refresh', async () => {
    const fetch = jest.mocked(authenticatedFetch); let sent = false;
    fetch.mockImplementation(async () => ({ ok: true, json: async () => ({ data: sent ? [{ id: 'delivery-opener', channel: 'whatsapp', status: 'sent' }] : [] }) } as Response));
    const host = document.createElement('div'); const root = createRoot(host); const current = data();
    const render = () => <AlertsWorkspace data={current} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()}
      taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render()));
    expect(fetch).toHaveBeenLastCalledWith(expect.any(String), '/web-api/alerts/incidents/incident-a/deliveries', expect.objectContaining({ cache: 'no-store' }));
    expect(host.textContent).toContain('No delivery records.');
    sent = true; current.detailRevision += 1;
    await act(async () => root.render(render()));
    expect(host.textContent).toContain('WhatsApp'); expect(host.textContent).toContain('Submitted to messaging service');
    await act(async () => root.unmount());
  });
  it('keeps exact-event delivery lookup for a linked raw alert', async () => {
    const fetch = jest.mocked(authenticatedFetch);
    fetch.mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response);
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => root.render(<AlertsWorkspace data={data()} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()}
      taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={{ ...incident, incidentId: undefined }} onSelect={jest.fn()} linked onExitLinked={jest.fn()} />));
    expect(fetch).toHaveBeenLastCalledWith(expect.any(String), '/web-api/alerts/event-a/deliveries', expect.any(Object));
    await act(async () => root.unmount());
  });
  it('refuses a late delivery result after the authorised owner changes', async () => {
    const fetch = jest.mocked(authenticatedFetch); let release!: (value: Response) => void;
    fetch.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }))
      .mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response);
    const host = document.createElement('div'); const root = createRoot(host);
    const render = (owner: string) => <AlertsWorkspace data={{ ...data(), owner }} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()}
      taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render('authority-a')));
    await act(async () => root.render(render('authority-b')));
    await act(async () => release({ ok: true, json: async () => ({ data: [{ id: 'private-old', recipient: { label: 'Previous tenant recipient' }, status: 'sent' }] }) } as Response));
    expect(host.textContent).not.toContain('Previous tenant recipient');
    await act(async () => root.unmount());
  });
  it('offers a retry for a successful empty delivery read', async () => {
    const fetch = jest.mocked(authenticatedFetch);
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) } as Response)
      .mockResolvedValue({ ok: true, json: async () => ({ data: [{ id: 'later', channel: 'whatsapp', status: 'sent' }] }) } as Response);
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => root.render(<AlertsWorkspace data={data()} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()}
      taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />));
    const delivery = Array.from(host.querySelectorAll('details')).find((node) => node.querySelector('summary')?.textContent === 'Delivery')!;
    await act(async () => (delivery.querySelector('button') as HTMLButtonElement).click());
    expect(delivery.textContent).toContain('Submitted to messaging service');
    await act(async () => root.unmount());
  });

  beforeEach(() => { mockLocale = 'en'; mockLedgerEnabled = false; mockLedgerAllowed = false; jest.mocked(authenticatedFetch).mockReset().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) } as Response); });
  it.each([[true, true], [false, true], [true, false]])('carries the exact incident to its audit only with menu %s and read access %s', async (enabled, allowed) => {
    mockLedgerEnabled = enabled; mockLedgerAllowed = allowed;
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => root.render(<AlertsWorkspace data={data()} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()}
      onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={{ ...incident, incidentId: 'incident/a?b' }} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />));
    const link = Array.from(host.querySelectorAll('a')).find(anchor => anchor.textContent?.includes('View Full Audit Ledger'));
    expect(link?.getAttribute('href')).toBe(enabled && allowed ? '/operations-ledger?incidentId=incident%2Fa%3Fb' : undefined);
    await act(async () => root.unmount());
  });
  it('keeps queue and evidence inspector, four dimensions, and resolved operator intent together', async () => {
    const host = document.createElement('div'); const root = createRoot(host);
    const onSelect = jest.fn(); const onFilters = jest.fn();
    await act(async () => { root.render(<AlertsWorkspace data={data()} filters={{ windowMs: 7_200_000 }} onFilters={onFilters}
      onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={incident} onSelect={onSelect} linked={false} onExitLinked={jest.fn()} />); });
    for (const heading of ['1. Criticality', '2. Category', '3. Alert Type', 'Hotspots']) expect(host.textContent).toContain(heading);
    expect(host.querySelector('[aria-label="Incident queue"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Incident inspector"]')).not.toBeNull();
    expect(host.textContent).toContain('Still being detected');
    expect(host.textContent).toContain('19 Detections Deduplicated');
    expect(host.textContent).not.toContain('Confidence 96%');
    const row = host.querySelector('[data-testid="alert-row-event-a"]') as HTMLButtonElement;
    await act(async () => row.click()); expect(onSelect).toHaveBeenCalledWith(incident);
    const severity = host.querySelector('[aria-label="critical alerts"]') as HTMLButtonElement;
    await act(async () => severity.click()); expect(onFilters).toHaveBeenCalledWith({ severity: 'critical', olderCritical: undefined });
    const resolve = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Resolve');
    expect(resolve?.disabled).toBe(true);
    await act(async () => root.unmount());
  });
  it('switches Older C and normal criticality into mutually exclusive views', async () => {
    const host = document.createElement('div'); const root = createRoot(host); const onFilters = jest.fn();
    const render = (olderCritical: boolean) => <AlertsWorkspace data={data()}
      filters={{ windowMs: 7_200_000, severity: 'high', olderCritical }} onFilters={onFilters}
      onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={null} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render(false)));
    await act(async () => (host.querySelector('button.olderCritical') as HTMLButtonElement).click());
    expect(onFilters).toHaveBeenLastCalledWith({ olderCritical: true, severity: undefined });
    await act(async () => root.render(render(true)));
    await act(async () => (host.querySelector('[aria-label="medium alerts"]') as HTMLButtonElement).click());
    expect(onFilters).toHaveBeenLastCalledWith({ severity: 'medium', olderCritical: undefined });
    await act(async () => (host.querySelector('.severityGrid button') as HTMLButtonElement).click());
    expect(onFilters).toHaveBeenLastCalledWith({ severity: undefined, olderCritical: undefined });
    await act(async () => root.unmount());
  });
  it('does not display a successful empty count while facets are unavailable', async () => {
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => root.render(<AlertsWorkspace data={{ ...data(), rows: [] }} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()}
      onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={null} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />));
    expect(host.querySelector('[aria-label="critical alerts"]')?.textContent).toContain('—');
    expect(host.textContent).toContain('No incidents match this scope.');
    await act(async () => root.unmount());
  });
  it('shows unavailable facet counts beside a refreshed critical row until matching counts arrive', async () => {
    const host=document.createElement('div');const root=createRoot(host);const previous=data();
    previous.facets={window:{from:1,to:200},generatedAt:200,total:2,detectionCount:2,olderCriticalCount:0,dimensions:{severity:[{id:'critical',count:2,critical:2,high:0,medium:0,low:0}],category:[],type:[],topology:[]}};
    const render=(value:ReturnType<typeof data>)=><AlertsWorkspace data={value} filters={{windowMs:7_200_000,severity:'critical'}} onFilters={jest.fn()} onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={null} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    try{await act(async()=>root.render(render(previous)));expect(host.querySelector('[aria-label="critical alerts"]')?.textContent).toContain('2');
      const refreshed={...previous,rows:[{...incident,incidentSummary:'Unresolved critical reason'}],facets:undefined};await act(async()=>root.render(render(refreshed)));
      expect(host.textContent).toContain('Unresolved critical reason');expect(host.querySelector('[aria-label="critical alerts"]')?.textContent).toContain('—');expect(host.querySelector('[aria-label="critical alerts"]')?.textContent).not.toContain('2');
    }finally{await act(async()=>root.unmount());}
  });
  it('resolves the floating player incident after the inspector selection moves to another incident', async () => {
    const host = document.createElement('div'); const root = createRoot(host);
    const first = { ...incident, triageStatus: 'new' as const, triageVersion: 0 };
    const second = { ...first, id: 'event-b', incidentId: 'incident-b', cameraId: 'camera-b', cameraName: 'Exit' };
    const current = { ...data(), rows: [first, second], detail: { triageStatus: 'new' as const, triageVersion: 0 }, triage: jest.fn(async () => undefined) };
    const render = (selected: WorkspaceAlert) => <AlertsWorkspace data={current} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()}
      onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={selected} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render(first)));
    const article = host.querySelector('[data-testid="alert-row-event-a"]')!.closest('article')!;
    const open = Array.from(article.querySelectorAll('button')).find((button) => button.textContent?.includes('Live View'))!;
    await act(async () => open.click());
    await act(async () => root.render(render(second)));
    const floating = host.querySelector('[aria-label="Floating live camera"]')!;
    expect(floating.textContent).toContain('incident-a');
    const resolve = Array.from(floating.querySelectorAll('button')).find((button) => button.textContent === 'Resolve')!;
    await act(async () => resolve.click());
    expect(current.triage).toHaveBeenCalledWith(first, 'resolved');
    await act(async () => root.unmount());
  });
  it('opens a newly selected incident at the inspector top without moving the queue', async () => {
    const first = { ...incident };
    const second = { ...first, id: 'event-b', incidentId: 'incident-b', payloadShort: 'Exit intrusion' };
    const current = { ...data(), rows: [first, second], detail: null };
    function Harness() { const [selected, setSelected] = React.useState<WorkspaceAlert>(first); return <AlertsWorkspace data={current}
      filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()} onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()}
      topology={[]} selected={selected} onSelect={setSelected} linked={false} onExitLinked={jest.fn()} />; }
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => root.render(<Harness />));
    const queue = host.querySelector('.queueRows') as HTMLElement;
    const inspector = host.querySelector('[data-testid="alerts-inspector"]') as HTMLElement;
    queue.scrollTop = 812; inspector.scrollTop = 195;
    expect(queue.scrollTop).toBe(812); expect(inspector.scrollTop).toBe(195);
    await act(async () => (host.querySelector('[data-testid="alert-row-event-b"]') as HTMLButtonElement).click());
    const visibleInspector = host.querySelector('[data-testid="alerts-inspector"]') as HTMLElement;
    expect(visibleInspector.classList.contains('mobileHidden')).toBe(false);
    expect(visibleInspector.querySelector('h2')?.textContent).toContain('Exit intrusion');
    expect(visibleInspector.scrollTop).toBe(0);
    expect(host.querySelector('.queueRows')).toBe(queue);
    expect(queue.scrollTop).toBe(812);
    await act(async () => root.unmount());
  });
  it('starts the clicked thumbnail clip and keeps breadcrumb buttons independent from row inspection', async () => {
    const first = { ...incident, alertRecordingUrl: '/web-api/media/alerts/event-a/clip', siteId: 'site-a', zoneId: 'zone-a', zoneName: 'Entrance' };
    const second = { ...first, id: 'event-b', incidentId: 'incident-b', cameraId: 'camera-b', payloadShort: 'Exit intrusion', alertRecordingUrl: '/web-api/media/alerts/event-b/clip' };
    const onFilters = jest.fn(); const current = { ...data(), rows: [first, second], detail: null };
    function Harness() { const [selected, setSelected] = React.useState<WorkspaceAlert>(first); return <AlertsWorkspace data={current}
      filters={{ windowMs: 7_200_000 }} onFilters={onFilters} onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()}
      topology={[{ kind: 'site', id: 'site-a', label: 'Main Site' }]} selected={selected} onSelect={setSelected} linked={false} onExitLinked={jest.fn()} />; }
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => root.render(<Harness />));
    const article = host.querySelector('[data-testid="alert-row-event-b"]')!.closest('article')!;
    await act(async () => (article.querySelector('button') as HTMLButtonElement).click());
    expect(host.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/alerts/event-b/clip');
    const site = Array.from(article.querySelectorAll('button')).find((button) => button.textContent === 'Main Site')!;
    await act(async () => site.click()); expect(onFilters).toHaveBeenLastCalledWith(expect.objectContaining({ siteId: 'site-a' }));
    const zone = Array.from(article.querySelectorAll('button')).find((button) => button.textContent === 'Entrance')!;
    await act(async () => zone.click()); expect(onFilters).toHaveBeenLastCalledWith(expect.objectContaining({ topologyKind: 'zone', topologyId: 'zone-a' }));
    await act(async () => root.unmount());
  });
  it('closes the old floating stream when the authorised site lifetime changes', async () => {
    const first = { ...incident, triageStatus: 'new' as const }; const host = document.createElement('div'); const root = createRoot(host);
    const render = (owner: string) => <AlertsWorkspace data={{ ...data(), owner, rows: [first] }} filters={{ windowMs: 7_200_000 }}
      onFilters={jest.fn()} onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={first} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render('site-a-lifetime-1')));
    const live = Array.from(host.querySelectorAll('article button')).find((button) => button.textContent?.includes('Live View')) as HTMLButtonElement;
    await act(async () => live.click()); expect(host.querySelector('[aria-label="Floating live camera"]')).not.toBeNull();
    await act(async () => root.render(render('site-b-lifetime-2')));
    expect(host.querySelector('[aria-label="Floating live camera"]')).toBeNull();
    await act(async () => root.unmount());
  });
  it('retains the saved receipt in the floating target after a triaged incident leaves the queue', async () => {
    const first = { ...incident, triageStatus: 'new' as const, triageVersion: 0 }; const host = document.createElement('div'); const root = createRoot(host);
    const current = { ...data(), rows: [first], detail: { triageStatus: 'new' as const, triageVersion: 0 }, triage: jest.fn(async () => ({
      incidentId: first.incidentId!, triageStatus: 'resolved' as const, triageVersion: 1, transitionId: 'transition-a', updatedAt: 200,
      updatedBy: 'operator-a', generation: 1, projectionStatus: 'pending' as const,
    })) };
    const render = (selected: WorkspaceAlert | null) => <AlertsWorkspace data={current} filters={{ windowMs: 7_200_000, triageStatus: 'new' }}
      onFilters={jest.fn()} onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={selected} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render(first)));
    const live = Array.from(host.querySelectorAll('article button')).find((button) => button.textContent?.includes('Live View')) as HTMLButtonElement;
    await act(async () => live.click());
    const resolve = Array.from(host.querySelector('[data-testid="alerts-inspector"]')!.querySelectorAll('button')).find((button) => button.textContent === 'Resolve')!;
    await act(async () => resolve.click());
    current.rows = [];
    await act(async () => root.render(render(null)));
    const floating = host.querySelector('[aria-label="Floating live camera"]')!;
    expect(floating.textContent).toContain('incident-a');
    expect(Array.from(floating.querySelectorAll('button')).find((button) => button.textContent === 'Resolve')?.disabled).toBe(true);
    await act(async () => root.unmount());
  });
  it('renders Arabic labels through the existing message catalogue in an RTL surface', async () => {
    mockLocale = 'ar'; const host = document.createElement('div'); host.dir = 'rtl'; const root = createRoot(host);
    const messages = require('@/i18n/messages/alerts-workspace').ALERTS_WORKSPACE_MESSAGES.ar.alertsWorkspace;
    await act(async () => root.render(<AlertsWorkspace data={data()} filters={{ windowMs: 7_200_000 }} onFilters={jest.fn()}
      onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]}
      selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />));
    expect(host.textContent).toContain(messages.criticality); expect(host.textContent).toContain(messages.stillDetected);
    expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent === messages.resolve)).toBe(true);
    await act(async () => root.unmount()); mockLocale = 'en';
  });
  it('removes a selected type pin and exposes Restore after a default pin was removed', async () => {
    const host = document.createElement('div'); const root = createRoot(host); const onFilters = jest.fn();
    const current = data(); current.preferences.typePins = ['intrusion'];
    const render = () => <AlertsWorkspace data={current} filters={{ windowMs: 7_200_000, type: 'intrusion' }} onFilters={onFilters}
      onReset={jest.fn()} taxonomy={[{ key: 'intrusion', label: 'Intrusion', category: 'suspicious', enabled: true, isDefault: false }]}
      taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
    await act(async () => root.render(render()));
    const unpin = host.querySelector('[aria-label="Unpin ◈ Intrusion"]') as HTMLButtonElement;
    await act(async () => { unpin.click(); });
    expect(current.savePreferences).toHaveBeenCalledWith([{ op: 'unpinType', type: 'intrusion' }]);
    expect(onFilters).toHaveBeenCalledWith({ type: undefined });
    const removeDefault = host.querySelector('[aria-label="Remove saved view All C (2h)"]') as HTMLButtonElement;
    await act(async () => removeDefault.click());
    expect(current.savePreferences).toHaveBeenCalledWith([{ op: 'removeView', id: 'sv-crit' }]);
    current.preferences.removedDefaultViewIds = ['sv-crit'];
    await act(async () => root.render(render()));
    expect(host.querySelector('[aria-label="Remove saved view All C (2h)"]')).toBeNull();
    const restore = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Restore')!;
    await act(async () => restore.click()); expect(current.savePreferences).toHaveBeenCalledWith([{ op: 'restoreDefaultViews' }]);
    await act(async () => root.unmount());
  });
  it('shows permitted zero-count zones and sends the explicit missing-topology discriminator', async () => {
    const host = document.createElement('div'); const root = createRoot(host); const onFilters = jest.fn(); const current = data();
    current.facets = { window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0,
      dimensions: { severity: [], category: [], type: [], topology: [{ id: 'unassigned', kind: 'zone', unassigned: true, count: 1, critical: 1, high: 0, medium: 0, low: 0 }] } };
    await act(async () => root.render(<AlertsWorkspace data={current} filters={{ windowMs: 7_200_000 }} onFilters={onFilters}
      onReset={jest.fn()} taxonomy={[]} taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[{ kind: 'zone', id: 'empty-zone', label: 'Empty Zone' }]}
      selected={incident} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />));
    const zones = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Zones')!;
    await act(async () => zones.click());
    const empty = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Empty Zone'))!;
    expect(empty.textContent).toContain('0'); expect(empty.textContent).not.toContain('—');
    const unassigned = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Unassigned Zones'))!;
    await act(async () => unassigned.click());
    expect(onFilters).toHaveBeenLastCalledWith(expect.objectContaining({ topologyKind: 'zone', topologyId: 'unassigned', topologyUnassigned: true }));
    await act(async () => root.unmount());
  });
});
