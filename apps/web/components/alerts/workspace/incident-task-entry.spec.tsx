/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { IncidentTaskEntry } from './incident-task-entry';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope = 'scope-a'; let mockAllowed = true; let mockSite = 'site-a'; let mockAdmin = false; let mockConfigure = true;
const mockPush = jest.fn();
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { tenant: 'tenant-a' } }) }));
const mockReadEvent = jest.fn(); const mockReadCapabilities = jest.fn();
jest.mock('@/lib/operations-ledger', () => ({ readLinkedIncidentEvent: (...args: unknown[]) => mockReadEvent(...args), readLinkedTaskCapabilities: (...args: unknown[]) => mockReadCapabilities(...args) }));
jest.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: mockPush }), Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { scope: mockScope, roles: mockAdmin ? ['admin'] : ['staff'] }, loading: false, error: null }) }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: mockSite, ready: true }) }));
jest.mock('@/lib/access-control', () => ({ hasAccess: (_access: unknown, rule: { all?: string[] }) => mockAllowed && (!rule.all?.includes('alerts.response_policies.configure') || mockConfigure) }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = jest.mocked(authenticatedFetch);
const response = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
let container: HTMLDivElement; let root: ReturnType<typeof createRoot>;
beforeEach(() => { Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => '00000000-0000-4000-8000-000000000001' }); mockScope = 'scope-a'; mockAllowed = true; mockSite = 'site-a'; mockAdmin = false; mockConfigure = true; sessionStorage.clear(); mockPush.mockReset(); fetchMock.mockReset(); container = document.createElement('div'); document.body.append(container); root = createRoot(container); Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true }); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
async function render() { await act(async () => root.render(<IncidentTaskEntry owner="owner-a" incidentId="incident-a" incidentSiteId="site-a" />)); }
async function click() { await act(async () => { container.querySelector('button')!.click(); await Promise.resolve(); await Promise.resolve(); }); }
async function status() { await act(async () => { Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Show staff response status')!.click(); for (let i=0;i<8;i++) await Promise.resolve(); }); }

it('offers an authorized admin the existing editor and permits a fresh context retry on return', async () => {
  mockAdmin = true;
  fetchMock.mockResolvedValueOnce(response({ available: false, reason: 'configuration_required' })).mockResolvedValueOnce(response({ available: true, eventId: 'event-a' }));
  await render(); await click(); expect(container.textContent).toContain('Staff response must be configured first.');
  expect(container.querySelector('a')?.getAttribute('href')).toBe('/alerts/response-policies');
  await act(async () => root.unmount()); root = createRoot(container); await render(); await click();
  expect(mockPush).toHaveBeenCalledWith('/operations-ledger?eventId=event-a&siteId=site-a');
  expect(JSON.parse(String(fetchMock.mock.calls[0][2]?.body))).toEqual(JSON.parse(String(fetchMock.mock.calls[1][2]?.body)));
});

it('shows staff safe guidance without configuration access or identifying details', async () => {
  fetchMock.mockResolvedValueOnce(response({ available: false, reason: 'configuration_required' }));
  await render(); await click(); expect(container.textContent).toContain('Staff response must be configured first.');
  expect(container.textContent).not.toContain('Configure response policy'); expect(container.textContent).not.toContain('camera-a'); expect(mockPush).not.toHaveBeenCalled();
});

it('does not offer the editor to an admin without configure permission', async () => {
  mockAdmin = true; mockConfigure = false; fetchMock.mockResolvedValueOnce(response({ available: false, reason: 'configuration_required' }));
  await render(); await click(); expect(container.textContent).toContain('Staff response must be configured first.');
  expect(container.textContent).not.toContain('Configure response policy');
});

it('treats ambiguous unavailable results as errors and discards late configuration results after a scope change', async () => {
  mockAdmin = true; fetchMock.mockResolvedValueOnce(response({ available: false, reason: 'configuration_required', policyId: 'private' }));
  await render(); await click(); expect(container.textContent).toContain('Staff response is unavailable.'); expect(container.textContent).not.toContain('Configure response policy');
  let finish!: (value: Response) => void; fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { container.querySelector('button')!.click(); }); mockScope = 'scope-b'; await render();
  await act(async () => { finish(response({ available: false, reason: 'configuration_required' })); await Promise.resolve(); });
  expect(container.textContent).not.toContain('Configure response policy'); expect(container.textContent).not.toContain('configured first');
});

it('opens only the server-confirmed context and reuses its command on retry', async () => {
  fetchMock.mockResolvedValueOnce(response({ available: false })).mockResolvedValueOnce(response({ available: true, eventId: 'event-a' }));
  await render(); await click(); expect(container.textContent).toContain('unavailable'); await click();
  const calls = fetchMock.mock.calls; const first = JSON.parse(String(calls[0][2]?.body)); const second = JSON.parse(String(calls[1][2]?.body));
  expect(first).toEqual({ incidentId: 'incident-a', commandId: expect.any(String) }); expect(second).toEqual(first);
  expect(mockPush).toHaveBeenCalledWith('/operations-ledger?eventId=event-a&siteId=site-a');
});

it('shows only trusted labels matching the current assignee and backup', async () => {
  fetchMock.mockResolvedValue(response({ available: true, eventId: 'event-a' }));
  mockReadEvent.mockResolvedValueOnce({ task: { state: 'assigned', assigneeId: 'private-a', backupId: 'private-b' }, taskLabels: [{ id: 'private-a', label: 'Alice' }, { id: 'private-b', label: 'Blair' }] });
  mockReadCapabilities.mockResolvedValueOnce({ available: true, actions: [{ action: 'accept', evidenceRefs: {} }] });
  await render(); await status();
  expect(container.textContent).toContain('Responsible person: Alice'); expect(container.textContent).toContain('Backup: Blair');
  expect(container.textContent).toContain('Permitted actions: accept'); expect(container.textContent).not.toContain('private-');
});

it.each([
  { taskLabels: undefined },
  { taskLabels: [{ id: 'other', label: 'Wrong person' }] },
  { taskLabels: [{ id: 'private-a', label: 'Alice' }, { id: 'private-a', label: 'Other' }] },
  { taskLabels: [{ id: 'private-a', label: '' }] },
  { taskLabels: [{ id: 'private-a', label: 'private-a' }] },
])('keeps unavailable names when labels are missing, mismatched, ambiguous or invalid', async ({ taskLabels }) => {
  fetchMock.mockResolvedValue(response({ available: true, eventId: 'event-a' }));
  mockReadEvent.mockResolvedValueOnce({ task: { state: 'assigned', assigneeId: 'private-a', backupId: 'private-b' }, taskLabels });
  mockReadCapabilities.mockResolvedValueOnce({ available: true, actions: [] });
  await render(); await status();
  expect(container.textContent).toContain('Responsible person: Unavailable'); expect(container.textContent).toContain('Backup: Unavailable');
  expect(container.textContent).not.toContain('private-'); expect(container.textContent).not.toContain('Wrong person'); expect(container.textContent).not.toContain('Alice');
});

it('does not show names from a denied or stale authority read', async () => {
  fetchMock.mockResolvedValue(response({ available: true, eventId: 'event-a' }));
  mockReadEvent.mockRejectedValueOnce(new Error('denied'));
  mockReadCapabilities.mockResolvedValueOnce({ available: true, actions: [] });
  await render(); await status(); expect(container.textContent).toContain('Staff response is unavailable.');
  let finish!: (value: unknown) => void;
  mockReadEvent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mockReadCapabilities.mockResolvedValueOnce({ available: true, actions: [{ action: 'resolve', evidenceRefs: {} }] });
  await status(); mockScope = 'scope-b'; await render();
  await act(async () => { finish({ task: { state: 'assigned', assigneeId: 'private-a' }, taskLabels: [{ id: 'private-a', label: 'Old name' }] }); for (let i=0;i<8;i++) await Promise.resolve(); });
  expect(container.textContent).not.toContain('Old name'); expect(container.textContent).not.toContain('resolve'); expect(container.textContent).not.toContain('private-a');
});
it('hides the action on denial or a different site', async () => {
  mockAllowed = false; await render(); expect(container.querySelector('button')).toBeNull();
  mockAllowed = true; mockSite = 'site-b'; await render(); expect(container.querySelector('button')).toBeNull(); expect(fetchMock).not.toHaveBeenCalled();
});
it('discards a late completion after account or site changes', async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(); await act(async () => { container.querySelector('button')!.click(); });
  mockScope = 'scope-b'; await render(); await act(async () => { finish(response({ available: true, eventId: 'private-event' })); await Promise.resolve(); });
  expect(mockPush).not.toHaveBeenCalled(); expect(container.textContent).not.toContain('private-event');
});
it('rejects malformed results without navigating', async () => {
  fetchMock.mockResolvedValueOnce(response({ available: true, eventId: 'event-a', cameraId: 'extra' }));
  await render(); await click(); expect(mockPush).not.toHaveBeenCalled(); expect(container.textContent).toContain('unavailable');
});

it('shows owner task status and capabilities, and discards late status after authority changes', async () => {
  fetchMock.mockResolvedValue(response({ available: true, eventId: 'event-a' }));
  mockReadEvent.mockResolvedValueOnce({ task: { state: 'accepted', assigneeId: 'private-id' } });
  mockReadCapabilities.mockResolvedValueOnce({ available: true, actions: [{ action: 'attend', evidenceRefs: {} }] });
  await render();
  await act(async () => { Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Show staff response status')!.click(); for (let i=0;i<8;i++) await Promise.resolve(); });
  expect(container.textContent).toContain('Task state: accepted'); expect(container.textContent).toContain('Permitted actions: attend');
  expect(container.textContent).toContain('Responsible person: Unavailable'); expect(container.textContent).not.toContain('private-id');
  let finish!: (value: unknown) => void; mockReadEvent.mockImplementationOnce(() => new Promise(resolve => { finish=resolve; }));
  mockReadCapabilities.mockResolvedValueOnce({ available: true, actions: [{ action: 'resolve', evidenceRefs: {} }] });
  await act(async () => { Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Show staff response status')!.click(); for (let i=0;i<5;i++) await Promise.resolve(); });
  mockScope='scope-b'; await render(); await act(async () => { finish({ task: { state: 'private-state' } }); for (let i=0;i<5;i++) await Promise.resolve(); });
  expect(container.textContent).not.toContain('private-state');expect(container.textContent).not.toContain('resolve');
});
