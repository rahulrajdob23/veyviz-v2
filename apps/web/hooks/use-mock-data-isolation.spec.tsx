/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useCameras, useLiveCameraPage, useSites } from './use-mock-data';
import { deleteKv, getKv, setKv } from '@/lib/pwa/indexed-db';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';

jest.mock('react', () =>
  jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })),
);
jest.mock('react/jsx-runtime', () =>
  jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })),
);
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
let mockSearch = '';
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mockSearch) }));
jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ loading: false, access: { permissions: [], scopedPermissions: [] } }),
}));

type Identity = { tenant?: string; subject?: string; sessionHandle?: string; user?: { email: string } };
let mockSession: Identity | null;
let mockStatus = 'authenticated';
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: mockSession, status: mockStatus }) }));

const mockDisk = new Map<string, unknown>();
jest.mock('@/lib/pwa/indexed-db', () => ({
  getKv: jest.fn(async (key: string) => mockDisk.get(key) ?? null),
  setKv: jest.fn(async (key: string, value: unknown) => { mockDisk.set(key, value); }),
  deleteKv: jest.fn(async (key: string) => { mockDisk.delete(key); }),
}));
jest.mock('@/store/alertsStream', () => ({
  useAlertsStream: (selector: (state: unknown) => unknown) => selector({
    scope: null, rows: [], countsByCamera: {}, connected: false, connectionRevision: 0,
    connect: jest.fn(), disconnect: jest.fn(),
  }),
}));

type Kind = 'cached sites' | 'uncached cameras';
type ReadView = { ids: string[]; loading: boolean; error: string | null; refetch: () => void };
type PendingRead = {
  url: string;
  scope: string | null;
  signal: AbortSignal;
  resolve: (response: Response) => void;
};
const originalFetch = global.fetch;
const originalOnline = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
let root: Root;
let result: ReadView;
let renders: string[][];
let requests: PendingRead[];
let badgeRequests: PendingRead[];
let counts: Array<number | null | undefined>;
let testNumber = 0;
let siteId: string;

const scopeOf = (identity: Identity) => JSON.stringify([identity.tenant, identity.subject, identity.sessionHandle]);
const response = (id: string, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => ({ data: [{ id, name: `Owned ${id}`, cameraId: id, site: siteId, status: 'active' }] }),
}) as Response;
const online = (value: boolean) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, value });

function observe(ids: string[], read: Omit<ReadView, 'ids'>) {
  result = { ids, loading: read.loading, error: read.error, refetch: read.refetch };
  renders.push(ids);
}
function SitesProbe() {
  const read = useSites();
  observe(read.sites.map((site) => site.id), read);
  return null;
}
function CamerasProbe() {
  const read = useCameras({ useGlobalSiteFilter: false, siteId });
  counts = read.cameras.map((camera) => camera.activeIncidentCountToday);
  observe(read.cameras.map((camera) => camera.id), read);
  return null;
}
let livePage: ReturnType<typeof useLiveCameraPage>;
let linkedCamera = '';
function LivePageProbe() {
  livePage = useLiveCameraPage({ requiredSiteId: siteId, linkedCameraId: linkedCamera });
  renders.push(livePage.cameras.map(camera => camera.id));
  return null;
}
const render = async (kind: Kind) => {
  renders = [];
  await act(async () => { root.render(React.createElement(kind === 'cached sites' ? SitesProbe : CamerasProbe)); });
};
const settle = async (request: PendingRead, id: string, status = 200) => {
  await act(async () => { request.resolve(response(id, status)); });
};

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  testNumber += 1;
  mockSession = {
    tenant: `isolation-${testNumber}`, subject: 'actor-a', sessionHandle: 'login-a',
    user: { email: 'same-alias@example.test' },
  };
  mockStatus = 'authenticated';
  siteId = `site-${testNumber}`;
  mockDisk.clear();
  online(true);
  requests = [];
  badgeRequests = [];
  counts = [];
  linkedCamera = '';
  mockSearch = '';
  renders = [];
  global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((resolve) => {
    // Intentionally ignore abort: late-response protection must also work with an uncooperative transport.
    const target = new URL(String(input), window.location.origin).searchParams.get('includeIncidentCounts') === 'true' ? badgeRequests : requests;
    target.push({
      url: String(input), scope: (init?.headers as Record<string, string>)?.[AUTHENTICATED_SCOPE_HEADER] ?? null,
      signal: init?.signal as AbortSignal, resolve,
    });
  }));
  root = createRoot(document.createElement('div'));
});

it('discards the first 1000 rows before loading the next authorized page and refetches when going back', async () => {
  await act(async () => { root.render(<LivePageProbe />); });
  const first = Array.from({ length: 1000 }, (_, i) => ({ id: `camera-${i}`, cameraId: `camera-${i}`, name: 'Camera', site: siteId }));
  await act(async () => { requests[0].resolve({ ok: true, status: 200, json: async () => ({ data: first, nextCursor: 'next' }) } as Response); });
  expect(livePage.cameras).toHaveLength(1000);
  await act(async () => { livePage.next(); });
  expect(livePage.cameras).toEqual([]);
  expect(livePage.loading).toBe(true);
  await act(async () => { requests[1].resolve(response('camera-1000')); });
  expect(livePage.cameras.map(camera => camera.id)).toEqual(['camera-1000']);
  await act(async () => { livePage.previous(); });
  expect(livePage.cameras).toEqual([]);
  expect(requests[2].url).not.toContain('cursor=');
});

it('does not publish scanned earlier pages while searching for an authorized deep-linked camera', async () => {
  linkedCamera = 'target';
  await act(async () => { root.render(<LivePageProbe />); });
  await act(async () => { requests[0].resolve({ ok: true, status: 200, json: async () => ({ data: [{ id: 'first', cameraId: 'first', name: 'First', site: siteId }], nextCursor: 'next' }) } as Response); });
  expect(livePage.cameras).toEqual([]);
  expect(requests[1].url).toContain('cursor=next');
  await act(async () => { requests[1].resolve(response('target')); });
  expect(livePage.cameras.map(camera => camera.id)).toEqual(['target']);
});

it('keeps old page rows hidden when continuation is denied and when the session changes', async () => {
  await act(async () => { root.render(<LivePageProbe />); });
  await act(async () => { requests[0].resolve({ ok: true, status: 200, json: async () => ({ data: [{ id: 'first', cameraId: 'first', name: 'First', site: siteId }], nextCursor: 'next' }) } as Response); });
  await act(async () => { livePage.next(); });
  expect(livePage.cameras).toEqual([]);
  await act(async () => { requests[1].resolve(response('denied', 403)); });
  expect(livePage.cameras).toEqual([]);
  expect(livePage.error).toContain('403');
  mockSession = { ...mockSession!, subject: 'actor-b' };
  renders = [];
  await act(async () => { root.render(<LivePageProbe />); });
  expect(renders[0]).toEqual([]);
  expect(livePage.cameras).toEqual([]);
});

it('removes a camera absent from the fresh scoped badge-page response', async () => {
  await act(async () => { root.render(<LivePageProbe />); });
  await act(async () => { requests[0].resolve(response('first')); });
  expect(livePage.cameras.map(camera => camera.id)).toEqual(['first']);
  await act(async () => { badgeRequests[0].resolve({ ok: true, status: 200, json: async () => ({ data: [] }) } as Response); });
  expect(livePage.cameras).toEqual([]);
});

it('restarts from the first page after a rejected continuation', async () => {
  await act(async () => { root.render(<LivePageProbe />); });
  await act(async () => { requests[0].resolve({ ok: true, status: 200, json: async () => ({ data: [{ id: 'first', cameraId: 'first', name: 'First', site: siteId }], nextCursor: 'old' }) } as Response); });
  await act(async () => { livePage.next(); });
  await act(async () => { requests[1].resolve(response('rejected', 400)); });
  expect(livePage.cameras).toEqual([]);
  await act(async () => { livePage.retry(); });
  expect(requests[2].url).not.toContain('cursor=');
  expect(livePage.cameras).toEqual([]);
});

it('masks the current page immediately when its required site changes', async () => {
  await act(async () => { root.render(<LivePageProbe />); });
  await act(async () => { requests[0].resolve(response('first')); });
  expect(livePage.cameras.map(camera => camera.id)).toEqual(['first']);
  siteId = 'site-other';
  renders = [];
  await act(async () => { root.render(<LivePageProbe />); });
  expect(renders[0]).toEqual([]);
  expect(livePage.cameras).toEqual([]);
  expect(new URL(requests[1].url, window.location.origin).searchParams.get('siteId')).toBe('site-other');
});

it('does not override a conflicting selected site with a configured site', async () => {
  mockSearch = 'siteId=other-site';
  await act(async () => { root.render(<LivePageProbe />); });
  expect(requests).toHaveLength(0);
  expect(livePage.cameras).toEqual([]);
  expect(livePage.loading).toBe(false);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  global.fetch = originalFetch;
  if (originalOnline) Object.defineProperty(window.navigator, 'onLine', originalOnline);
  else Reflect.deleteProperty(window.navigator, 'onLine');
});

describe.each<Kind>(['cached sites', 'uncached cameras'])('%s authenticated lifetime', (kind) => {
  it.each(['tenant', 'subject', 'sessionHandle'] as const)(
    'masks old data on the first render after %s changes and reads the new identity', async (field) => {
      const identityA = { ...mockSession! };
      await render(kind);
      expect(requests).toHaveLength(1);
      expect(requests[0].scope).toBe(scopeOf(identityA));
      expect(requests[0].signal).toBeInstanceOf(AbortSignal);
      const url = new URL(requests[0].url, window.location.origin);
      expect(url.pathname).toBe(kind === 'cached sites' ? '/web-api/sites' : '/web-api/live/cameras');
      if (kind === 'uncached cameras') expect(url.searchParams.get('siteId')).toBe(siteId);
      await settle(requests[0], 'owned-a');
      expect(result.ids).toEqual(['owned-a']);

      mockSession = { ...identityA, [field]: `${identityA[field]}-b` };
      await render(kind);
      expect(renders[0]).toEqual([]);
      expect(result.ids).toEqual([]);
      expect(requests[0].signal.aborted).toBe(true);
      expect(requests).toHaveLength(2);
      expect(requests[1].scope).toBe(scopeOf(mockSession));
      expect(requests[1].signal.aborted).toBe(false);
      await settle(requests[1], 'owned-b');
      expect(result.ids).toEqual(['owned-b']);
      expect(result.error).toBeNull();
      expect(result.loading).toBe(false);
      if (kind === 'cached sites') {
        expect(setKv).toHaveBeenCalledWith(`read-cache:${scopeOf(mockSession)}:sites`, expect.objectContaining({
          items: [expect.objectContaining({ id: 'owned-b' })],
        }));
      }
    },
  );

  it('aborts A and ignores its delayed response after B succeeds even when fetch ignores abort', async () => {
    await render(kind);
    const a = requests[0];
    mockSession = { ...mockSession!, subject: 'actor-b' };
    await render(kind);
    const b = requests[1];
    expect(renders[0]).toEqual([]);
    expect(a.signal.aborted).toBe(true);
    await settle(b, 'owned-b');
    await settle(a, 'late-a');
    expect(result.ids).toEqual(['owned-b']);
    expect(JSON.stringify(Array.from(mockDisk.values()))).not.toContain('late-a');
    expect(result.error).toBeNull();
  });

  it.each([401, 403])('clears old data on %s and prevents offline reuse', async (status) => {
    await render(kind);
    await settle(requests[0], 'owned-a');
    expect(result.ids).toEqual(['owned-a']);
    await act(async () => { result.refetch(); });
    await settle(requests[1], 'must-not-render', status);
    expect(result.ids).toEqual([]);
    expect(result.error).toContain(String(status));
    if (kind === 'cached sites') {
      const key = `read-cache:${scopeOf(mockSession!)}:sites`;
      expect(deleteKv).toHaveBeenCalledWith(key);
      expect(mockDisk.has(key)).toBe(false);
    }
    online(false);
    await act(async () => { result.refetch(); });
    expect(requests).toHaveLength(2);
    expect(result.ids).toEqual([]);
    if (kind === 'cached sites') expect(getKv).toHaveBeenCalledWith(`read-cache:${scopeOf(mockSession!)}:sites`);
  });

  it.each(['loading', 'unauthenticated', 'incomplete', 'offline new session'])(
    'never reuses A while authority is %s', async (state) => {
      await render(kind);
      await settle(requests[0], 'owned-a');
      if (state === 'incomplete') mockSession = { ...mockSession!, sessionHandle: undefined };
      else if (state === 'offline new session') {
        mockSession = { ...mockSession!, sessionHandle: 'offline-login-b' };
        online(false);
      } else {
        mockStatus = state;
        if (state === 'unauthenticated') mockSession = null;
      }
      await render(kind);
      expect(renders[0]).toEqual([]);
      expect(result.ids).toEqual([]);
      expect(requests[0].signal.aborted).toBe(true);
      expect(requests).toHaveLength(1);
    },
  );
});


it('shows cameras while badges wait and ignores a late badge from an old session', async () => {
  await render('uncached cameras');
  await settle(requests[0], 'owned-a');
  expect(result.ids).toEqual(['owned-a']);
  expect(badgeRequests).toHaveLength(1);
  const oldBadge = badgeRequests[0];
  mockSession = { ...mockSession!, sessionHandle: 'login-b' };
  await render('uncached cameras');
  await settle(requests[1], 'owned-b');
  expect(oldBadge.signal.aborted).toBe(true);
  await act(async () => oldBadge.resolve({ ok: true, status: 200, json: async () => ({
    data: [{ id: 'owned-b', activeIncidentCountToday: 9 }],
  }) } as Response));
  expect(result.ids).toEqual(['owned-b']);
  expect(counts).not.toContain(9);
});


it.each([401, 403])('clears inventory when badge enrichment loses authorization (%s)', async (status) => {
  await render('uncached cameras');
  await settle(requests[0], 'owned-a');
  expect(result.ids).toEqual(['owned-a']);
  await settle(badgeRequests[0], 'denied', status);
  expect(result.ids).toEqual([]);
});
