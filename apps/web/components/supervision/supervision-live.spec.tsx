/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SupervisionLive } from './supervision-live';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockAllowed = true;
let mockWrite = true;
const mockPush = jest.fn();
const mockGrid = jest.fn();
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'scope-a' }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: mockPush }), Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { allowed: mockAllowed }, loading: false, error: null }) }));
jest.mock('@/lib/access-control', () => ({ LIVE_NAV_ACCESS: 'live', ALERTS_NAV_ACCESS: 'alerts', hasAccess: (access: { allowed: boolean }, rule: string | { any: string[] }) => access.allowed && (typeof rule === 'string' || !rule.any.includes('alerts.alerts.write') || mockWrite) }));
let mockPage: Array<{ id: string; site?: string; name: string; zoneLabel?: string; lastFrameAt?: string }> = [
  { id: 'a', site: 'site', name: 'Entrance', zoneLabel: 'Lobby', lastFrameAt: '2026-01-01T00:00:00.000Z' },
  { id: 'b', name: 'Private' },
];
let mockPageUnavailable = false;
jest.mock('./supervision-incidents', () => ({ SupervisionIncidents: ({cameraId}: {cameraId: string}) => <p>Incident queue {cameraId}</p> }));
jest.mock('@/components/live/live-grid', () => ({ LiveGrid: (props: { allowedCameraIds: readonly string[]; requiredSiteId: string; renderCurrentPage: (rows: typeof mockPage) => React.ReactNode }) => {
  mockGrid(props);
  const rows = mockPage.filter(camera => props.allowedCameraIds.includes(camera.id) && camera.site === props.requiredSiteId);
  return <div>Live tiles{!mockPageUnavailable && props.renderCurrentPage(rows)}</div>;
} }));
it('shows only configured authorized labels and conceals live content on access loss', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionLive cameraIds={['a']} siteId="site" />));
    expect(mockGrid).toHaveBeenLastCalledWith(expect.objectContaining({ allowedCameraIds: ['a'], requiredSiteId: 'site', renderCurrentPage: expect.any(Function) }));
    expect(host.textContent).toContain('Entrance'); expect(host.textContent).toContain('Lobby'); expect(host.textContent).not.toContain('Private');
    expect(host.textContent).toContain('Source-reported last frame'); expect(host.textContent).toContain('last human confirmation are unavailable');
    expect(host.textContent).toContain('Review existing incidents');
    mockAllowed = false; await act(async () => root.render(<SupervisionLive cameraIds={['a']} siteId="site" />));
    expect(host.textContent).toContain('Live view is unavailable'); expect(host.textContent).not.toContain('Entrance'); expect(host.textContent).not.toContain('Live tiles');
  } finally { mockAllowed = true; mockGrid.mockClear(); await act(async () => root.unmount()); }
});
it('passes no camera to the wall when the requested owner row has no matching current site', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionLive cameraIds={['b']} siteId="site" />));
    expect(mockGrid).toHaveBeenLastCalledWith(expect.objectContaining({ allowedCameraIds: ['b'], requiredSiteId: 'site', renderCurrentPage: expect.any(Function) }));
    expect(host.textContent).not.toContain('Private'); expect(host.textContent).toContain('Only cameras on this page are shown');
  } finally { mockGrid.mockClear(); await act(async () => root.unmount()); }
});

it('keeps reporting on the current authorized page and hides it while the page is unavailable', async () => {
  const oldPage = mockPage; const host = document.createElement('div'); const root = createRoot(host);
  try {
    mockPage = [{ id: 'a', site: 'site', name: 'Entrance' }];
    await act(async () => root.render(<SupervisionLive cameraIds={['a', 'c']} siteId="site" />));
    expect(host.textContent).toContain('Source-reported last frame: unavailable');
    expect(host.textContent).toContain('Entrance'); expect(host.textContent).not.toContain('Loading bay');
    mockPageUnavailable = true;
    await act(async () => root.render(<SupervisionLive cameraIds={['a', 'c']} siteId="site" />));
    expect(host.textContent).not.toContain('Entrance'); expect(host.textContent).not.toContain('Create manual incident');
    mockPageUnavailable = false; mockPage = [{ id: 'c', site: 'site', name: 'Loading bay' }];
    await act(async () => root.render(<SupervisionLive cameraIds={['a', 'c']} siteId="site" />));
    expect(host.textContent).toContain('Loading bay'); expect(host.textContent).not.toContain('Entrance');
  } finally { mockPage = oldPage; mockPageUnavailable = false; await act(async () => root.unmount()); }
});

it('creates a manual incident for the configured current camera and opens only the returned case', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const fetchMock = jest.mocked(authenticatedFetch); const oldUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => 'command-a' });
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ incidentId: 'incident-a', eventId: 'event-a', manual: true }) } as Response);
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionLive cameraIds={['a']} siteId="site" />));
    expect(host.textContent).toContain('Automation status is unavailable in this view');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Create manual incident')!.click());
    expect(host.textContent).toContain('Staff report for camera: Entrance');
    const text = host.querySelector('textarea')!; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(text, 'Staff observed a problem'); text.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Submit report')!.click());
    expect(JSON.parse(String(fetchMock.mock.calls[0][2]?.body))).toMatchObject({ registryId: 'a', summary: 'Staff observed a problem' });
    expect(mockPush).toHaveBeenCalledWith('/alerts?alertId=event-a&incidentId=incident-a');
  } finally { await act(async () => root.unmount()); fetchMock.mockReset(); mockPush.mockReset(); if (oldUuid) Object.defineProperty(globalThis.crypto, 'randomUUID', oldUuid); else delete (globalThis.crypto as Partial<Crypto>).randomUUID; }
});

it('conceals manual creation on revoked write access or a foreign-site camera', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const fetchMock = jest.mocked(authenticatedFetch);
  try {
    mockWrite = false; await act(async () => root.render(<SupervisionLive cameraIds={['a']} siteId="site" />));
    expect(host.textContent).not.toContain('Create manual incident'); expect(host.textContent).toContain('Entrance');
    mockWrite = true; await act(async () => root.render(<SupervisionLive cameraIds={['b']} siteId="site" />));
    expect(host.textContent).not.toContain('Create manual incident'); expect(host.textContent).not.toContain('Private');
    expect(fetchMock).not.toHaveBeenCalled();
  } finally { mockWrite = true; fetchMock.mockReset(); await act(async () => root.unmount()); }
});


it.each([403, 404])('keeps an owner-denied manual case unavailable in supervision (%s)', async status => {
  const fetchMock = jest.mocked(authenticatedFetch); const responseBody = jest.fn(async () => ({ incidentId: 'foreign-incident', eventId: 'foreign-event', manual: true }));
  const oldUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID'); Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => 'command-a' });
  fetchMock.mockResolvedValueOnce({ ok: false, status, json: responseBody } as unknown as Response);
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<SupervisionLive cameraIds={['a']} siteId="site" />));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Create manual incident')!.click());
    const text = host.querySelector('textarea')!; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(text, 'Staff report'); text.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Submit report')!.click());
    expect(fetchMock).toHaveBeenCalledTimes(1); expect(responseBody).not.toHaveBeenCalled(); expect(mockPush).not.toHaveBeenCalled();
    expect(host.textContent).toContain('The report could not be confirmed'); expect(host.textContent).not.toContain('foreign-incident');
  } finally { await act(async () => root.unmount()); fetchMock.mockReset(); mockPush.mockReset(); if (oldUuid) Object.defineProperty(globalThis.crypto, 'randomUUID', oldUuid); else delete (globalThis.crypto as Partial<Crypto>).randomUUID; }
});

it('opens the actual incident owner only for a currently visible configured camera', async () => {
  const previous = mockPage; const host = document.createElement('div'); const root = createRoot(host);
  try {
    mockPage = [{ id: 'camera & a', site: 'site & a', name: 'Entrance' }, { id: 'other', site: 'site & a', name: 'Private' }];
    await act(async () => root.render(<SupervisionLive cameraIds={['camera & a']} siteId="site & a" />));
    const link = Array.from(host.querySelectorAll('a')).find(a => a.textContent === 'Incidents for this camera');
    expect(link?.getAttribute('href')).toBe('/alerts?siteId=site+%26+a&cameraId=camera+%26+a');
    expect(host.textContent).toContain('Incident queue camera & a'); expect(host.textContent).not.toContain('Private');
    mockPageUnavailable = true; await act(async () => root.render(<SupervisionLive cameraIds={['camera & a']} siteId="site & a" />));
    expect(host.textContent).not.toContain('Incident queue'); expect(host.textContent).not.toContain('Incidents for this camera');
  } finally { mockPageUnavailable = false; mockPage = previous; await act(async () => root.unmount()); }
});
