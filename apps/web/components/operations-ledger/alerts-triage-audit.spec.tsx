/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsLedgerPage from '@/app/[locale]/operations-ledger/page';
import { AlertsTriageAudit } from './alerts-triage-audit';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { readOperationsAlertTriage } from '@/lib/operations-ledger';
import type { AlertTriageEvent } from '@veyviz/contracts/dist/alerts-workspace';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope = 'tenant-a:account-a:session-a';
let mockTenant = 'tenant-a';
let mockLocale = 'en';
let mockPermission = true;
let mockScopedPermission = false;
let mockGate = true;
let mockSite = 'all';
let mockSiteReady = true;
const mockGateCalls = jest.fn();
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: ({ children, menuId }: { children: React.ReactNode; menuId: string }) => {
  mockGateCalls(menuId); return mockGate ? children : null;
} }));
jest.mock('./operations-ledger-workspace', () => ({ OperationsLedgerWorkspace: () => <div data-testid="legacy-ledger">Existing ledger workspace</div> }));
jest.mock('@/components/ui/button', () => ({ Button: ({ variant: _variant, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) => <button {...props} /> }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a> }));
jest.mock('next-intl', () => ({ useLocale: () => mockLocale, useTranslations: () => {
  const messages = require('@/i18n/messages/alerts-workspace').ALERTS_WORKSPACE_MESSAGES[mockLocale].alertsWorkspace;
  return (key: string, values: Record<string, unknown> = {}) => String(messages[key] ?? key).replace(/\{(\w+)\}/g, (_match, name) => String(values[name] ?? ''));
} }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { tenant: mockTenant } }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ loading: false, error: null,
  access: { roles: ['viewer'], permissions: mockPermission ? ['operations.ledger.read'] : [],
    scopedPermissions: mockScopedPermission ? ['operations.ledger.read'] : [] } }) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ ready: mockSiteReady, siteId: mockSite }) }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;
const response = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body } as Response);
const event = (version: number, overrides: Partial<AlertTriageEvent> = {}): AlertTriageEvent => ({
  tenantId: 'tenant-a', transitionId: `transition-${version}`, incidentId: 'incident-a', cameraId: 'camera-a',
  triageStatus: version === 1 ? 'acknowledged' : 'resolved', previousTriageStatus: version === 1 ? 'new' : 'acknowledged',
  triageVersion: version, occurredAt: version * 100, actorId: `operator-${version}`, ...overrides,
});
const result = (items = [event(2), event(1)]) => ({ items, total: items.length, latest: items[0] ?? null, generatedAt: 300 });
const settle = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

describe('Selected incident audit in the existing Operations Ledger route', () => {
  beforeEach(() => {
    mockScope = 'tenant-a:account-a:session-a'; mockLocale = 'en'; mockPermission = true; mockGate = true; mockSite = 'all';
    mockScopedPermission = false; mockSiteReady = true;
    mockTenant = 'tenant-a'; fetchMock.mockReset(); mockGateCalls.mockClear();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fetchMock.mockResolvedValue(response(result()));
  });

  it('keeps the ordinary workspace and existing menu gate, and selects audit only for an incident query', async () => {
    const host = document.createElement('div'); const root = createRoot(host);
    const ordinary = await OperationsLedgerPage({});
    await act(async () => { root.render(ordinary); await settle(); });
    expect(host.querySelector('[data-testid="legacy-ledger"]')).not.toBeNull(); expect(fetchMock).not.toHaveBeenCalled();
    const selected = await OperationsLedgerPage({ searchParams: Promise.resolve({ incidentId: 'incident-a', allowedCameraIds: 'forged' }) });
    mockGate = false;
    await act(async () => { root.render(selected); await settle(); });
    expect(host.textContent).toBe(''); expect(fetchMock).not.toHaveBeenCalled(); expect(mockGateCalls).toHaveBeenLastCalledWith('operationsLedger');
    mockGate = true;
    // This mock grant is outside React context; a new element makes React re-evaluate the gate.
    await act(async () => { root.render(React.cloneElement(selected)); await settle(); });
    expect(host.querySelector('[data-testid="legacy-ledger"]')).toBeNull(); expect(host.textContent).toContain('Latest projected status: Resolved');
    expect(fetchMock).toHaveBeenCalledWith(mockScope, '/web-api/operations-ledger/alert-triage?incidentId=incident-a&limit=200', expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }));
    await act(async () => root.unmount());
  });

  it.each([undefined, '', ['incident-a', 'incident-b'], 'a'.repeat(201)])('rejects a malformed incident query without a read: %j', async (incidentId) => {
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId={incidentId} />); await settle(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('incident link is invalid'); expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('requires the actual Ledger read permission even when mounted beneath another caller', async () => {
    mockPermission = false; const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(host.textContent).toContain('current authorised scope'); expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('reads Ledger-only grants without requiring camera registry permission or intersecting a different camera scope', async () => {
    fetchMock.mockResolvedValue(response(result([event(1, { cameraId: 'ledger-only-camera' })])));
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(host.textContent).toContain('ledger-only-camera'); expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it('allows a scoped-permission-only Ledger reader while a fresh Gateway refusal still clears its audit', async () => {
    mockPermission = false; mockScopedPermission = true;
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(fetchMock).toHaveBeenCalledTimes(1); expect(host.textContent).toContain('operator-2');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    fetchMock.mockResolvedValue(response({}, 403));
    await act(async () => { (host.querySelector('button') as HTMLButtonElement).click(); await settle(); });
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(host.textContent).not.toContain('operator-2');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('current authorised scope');
    await act(async () => root.unmount());
  });

  it('reads with Ledger permission when unrelated site and camera catalogues are unavailable, then honors a fresh refusal', async () => {
    mockSiteReady = false;
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(fetchMock).toHaveBeenCalledWith(mockScope, '/web-api/operations-ledger/alert-triage?incidentId=incident-a&limit=200', expect.any(Object));
    expect(host.textContent).toContain('operator-2'); expect(host.querySelector('[role="alert"]')).toBeNull();
    fetchMock.mockResolvedValue(response({}, 403));
    await act(async () => { (host.querySelector('button') as HTMLButtonElement).click(); await settle(); });
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(host.textContent).not.toContain('operator-2');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('current authorised scope');
    await act(async () => root.unmount());
  });

  it('shows immutable transitions in version order, actual projected totals, notes and a return link', async () => {
    fetchMock.mockResolvedValue(response({ ...result([event(1), event(2, { note: 'Operator decision' })]), latest: event(2), total: 3 }));
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    const rows = [...host.querySelectorAll('ol li')];
    expect(rows).toHaveLength(2); expect(rows[0].textContent).toContain('transition-2'); expect(rows[1].textContent).toContain('transition-1');
    expect(host.textContent).toContain('3 projected transitions'); expect(host.textContent).toContain('Additional records exist and are not shown');
    expect(host.textContent).toContain('Operator decision'); expect(host.textContent).toContain('Ledger projection may still be synchronising');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/alerts');
    await act(async () => root.unmount());
  });

  it.each([401, 403, 410, 500])('clears a loaded audit after refresh receives HTTP %s', async (status) => {
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(host.textContent).toContain('operator-2'); fetchMock.mockResolvedValue(response({}, status));
    await act(async () => { (host.querySelector('button') as HTMLButtonElement).click(); await settle(); });
    expect(host.textContent).not.toContain('operator-2'); expect(host.querySelector('ol')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(status === 500 ? 'could not be loaded' : 'current authorised scope');
    expect(host.textContent).not.toContain('0 projected transitions');
    await act(async () => root.unmount());
  });

  it('does not label an empty projection as a completed audit', async () => {
    fetchMock.mockResolvedValue(response(result([]))); const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(host.textContent).toContain('0 projected transitions'); expect(host.textContent).toContain('A recent action may still be synchronising');
    expect(host.textContent).toContain('Latest projected status: Unavailable');
    await act(async () => root.unmount());
  });

  it.each(['focus', 'visibility', 'IAM mutation'] as const)('rechecks actual camera authority on %s and clears a fresh server refusal', async (signal) => {
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(host.textContent).toContain('operator-2'); fetchMock.mockResolvedValue(response({}, 403));
    await act(async () => {
      if (signal === 'focus') window.dispatchEvent(new Event('focus'));
      else if (signal === 'visibility') document.dispatchEvent(new Event('visibilitychange'));
      else window.dispatchEvent(new Event('veyviz:iam-access-mutated'));
      await settle();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(host.textContent).not.toContain('operator-2');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('current authorised scope');
    await act(async () => root.unmount());
  });

  it.each(['account', 'camera-grant signal', 'site', 'permission'] as const)('hides loaded data on %s authority changes', async (change) => {
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    expect(host.textContent).toContain('operator-2');
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));
    if (change === 'account') { mockScope = 'tenant-b:account-b:session-b'; mockTenant = 'tenant-b'; }
    if (change === 'site') mockSite = 'site-b';
    if (change === 'permission') mockPermission = false;
    await act(async () => {
      if (change === 'camera-grant signal') window.dispatchEvent(new Event('veyviz:iam-access-mutated'));
      root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle();
    });
    expect(host.textContent).not.toContain('operator-2'); expect(host.querySelector('ol')).toBeNull();
    await act(async () => root.unmount());
  });

  it('ignores a late A1 reply after changing to B and back to A2', async () => {
    let release!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    mockScope = 'tenant-b:account-b:session-b';
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    mockScope = 'tenant-a:account-a:session-a'; fetchMock.mockResolvedValue(response(result([event(2, { note: 'Current A2 audit' })])));
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    await act(async () => { release(response(result([event(1, { note: 'Stale A1 audit' })]))); await settle(); });
    expect(host.textContent).toContain('Current A2 audit'); expect(host.textContent).not.toContain('Stale A1 audit');
    await act(async () => root.unmount());
  });

  it('refuses a foreign-tenant response and renders Arabic via the existing catalogue', async () => {
    mockLocale = 'ar'; fetchMock.mockResolvedValue(response(result([event(1, { tenantId: 'foreign-tenant' })])));
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<AlertsTriageAudit incidentId="incident-a" />); await settle(); });
    const copy = require('@/i18n/messages/alerts-workspace').ALERTS_WORKSPACE_MESSAGES.ar.alertsWorkspace;
    expect(host.querySelector('section')?.dir).toBe('rtl'); expect(host.textContent).toContain(copy.auditDenied);
    expect(host.textContent).not.toContain('operator-1');
    await act(async () => root.unmount());
  });

  it('uses only the encoded incident and bounded limit, and rejects a foreign incident reply', async () => {
    const id = 'incident & / α'; fetchMock.mockResolvedValue(response(result([event(1, { incidentId: id })])));
    await readOperationsAlertTriage(mockScope, id);
    const url = new URL(String(fetchMock.mock.calls[0][1]), 'https://staging.veyviz.com');
    expect([...url.searchParams.entries()]).toEqual([['incidentId', id], ['limit', '200']]);
    fetchMock.mockResolvedValue(response(result([event(1, { incidentId: 'foreign-incident' })])));
    await expect(readOperationsAlertTriage(mockScope, 'incident-a')).rejects.toThrow('502');
    const count = fetchMock.mock.calls.length;
    await expect(readOperationsAlertTriage(mockScope, 'a'.repeat(201))).rejects.toThrow('400'); expect(fetchMock).toHaveBeenCalledTimes(count);
  });
});
