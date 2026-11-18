/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import RecordingsPage from './page';
import { useFiltersStore } from '@/store/filters';
import { readRecordingDeepLink } from '@/lib/recordings-query';
import { authenticatedScope } from '@/lib/authenticated-scope';
import { catalogItem } from '@/components/recordings/catalog-test-data';
import { catalogSegment } from '@/components/recordings/catalog';

const nativeSizeDescriptor = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size');
// The pinned jsdom 20 environment predates the target browser's size accessor.
if (!('size' in URLSearchParams.prototype)) {
  Object.defineProperty(URLSearchParams.prototype, 'size', {
    configurable: true,
    enumerable: true,
    get: function (this: URLSearchParams) { return Array.from(this.entries()).length; },
  });
}

it('matches the target browser size accessor without replacing a native implementation', () => {
  expect(new URLSearchParams().size).toBe(0);
  expect(new URLSearchParams('a=1&a=2&b=3').size).toBe(3);
  if (nativeSizeDescriptor) expect(Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size')).toEqual(nativeSizeDescriptor);
});

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTranslate = (key: string) => key;
const mockRouter = { push: jest.fn(), replace: jest.fn() };
let mockSearch = '';
const mockSession = { tenant: 'gated-community', subject: 'recording-reader', sessionHandle: 'recordings-fixture-session' };
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: mockSession, status: 'authenticated' }) }));
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mockSearch), usePathname: () => '/ar/recordings', useRouter: () => mockRouter }));
jest.mock('next-intl', () => ({ useTranslations: () => mockTranslate, useLocale: () => 'ar' }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('@/components/live/sd-playback-surface', () => {
  const R = require('react') as typeof React;
  return { __esModule: true, default: ({ camera, demandActive }: { camera: { id: string }; demandActive: boolean }) => R.createElement('div', { 'data-testid': 'live-surface', 'data-camera-id': camera.id, 'data-demand-active': String(demandActive) }) };
});
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: ({ children }: { children: React.ReactNode }) => children }));
let mockLiveMenu = false;
let mockForensicsMenu = false;
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => ({ topLevel: { forensics: mockForensicsMenu, live: mockLiveMenu }, forensicsFeatures: { search: mockForensicsMenu } }) }));
let mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [] as string[], permissions: ['recording.files.read'] };
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: mockAccess }) }));
const defaultMockCameras = [
  { id: 'registry-1', cameraId: 'camera-01', name: 'Camera01', site: 'site-a', agentId: 'agent-1', zoneId: 'zone-1', streamStatus: 'down' },
  { id: 'registry-2', cameraId: 'camera-02', name: 'Camera02', site: 'site-a', agentId: 'agent-2', zoneId: 'zone-2', streamStatus: 'down' },
];
let mockCameras = defaultMockCameras;
let mockLiveCameras: Array<Record<string, unknown>> = [];
const mockSegment = { id: 'recording-1', cameraId: 'camera-01', siteId: 'site-a', floorId: 'agent-1', zoneId: 'zone-1', start: new Date(500).toISOString(), end: new Date(1500).toISOString(), tStart: 500, tEnd: 1500, hasMedia: true, label: 'owned clip', meta: {} };
const mockItem = (id = 'recording-1') => catalogItem({ id, cameraId: 'camera-01', siteId: 'site-a', floorId: 'agent-1', zoneId: 'zone-1', capture: { from: 500, to: 1500 }, sortAt: 500 });
const mockUseRecordings = jest.fn();
jest.mock('@/hooks/use-mock-data', () => ({
  useCameras: () => ({ cameras: mockLiveCameras }), useInventoryCameras: () => ({ cameras: mockCameras }),
  useZonesRegistry: () => ({ zones: [] }), useAgents: () => ({ agents: [] }),
  useSites: () => ({ sites: [] }),
}));
jest.mock('@/components/recordings/use-recording-workspace-data', () => ({
  readCatalogPage: jest.requireActual('@/components/recordings/use-recording-workspace-data').readCatalogPage,
  useRecordingWorkspaceData: (filters: unknown) => ({ page: 1, total: null, hasNextPage: false, setPage: jest.fn(), ...mockUseRecordings(filters) }),
}));
jest.mock('@/components/ui/select', () => {
  const R = require('react') as typeof React;
  return {
    Select: ({ value, onValueChange, children }: { value: string; onValueChange: (value: string) => void; children: React.ReactNode }) => R.createElement('select', { value, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onValueChange(e.target.value) }, children),
    SelectTrigger: () => null, SelectValue: () => null,
    SelectContent: ({ children }: { children: React.ReactNode }) => children,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => R.createElement('option', { value }, children),
  };
});
jest.mock('@/components/ui/sheet', () => {
  const R = require('react') as typeof React;
  const Open = R.createContext<{ isOpen: boolean; open: () => void }>({ isOpen: false, open: () => undefined });
  return {
    Sheet: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) =>
      R.createElement(Open.Provider, { value: { isOpen: open, open: () => onOpenChange(true) } }, children),
    SheetTrigger: ({ children }: { children: React.ReactElement<{ onClick?: () => void }> }) =>
      R.cloneElement(children, { onClick: R.useContext(Open).open }),
    SheetContent: ({ children }: { children: React.ReactNode }) =>
      R.useContext(Open).isOpen ? R.createElement('section', { role: 'dialog' }, children) : null,
    SheetTitle: 'h2',
  };
});
jest.mock('@/components/ui/drawer', () => {
  const R = require('react') as typeof React;
  const box = ({ children }: { children: React.ReactNode }) => R.createElement('div', null, children);
  return { Drawer: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? children : null, DrawerContent: box, DrawerDescription: box, DrawerFooter: box, DrawerHeader: box, DrawerTitle: box };
});

describe('Recordings filter and detail navigation', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let originalFetch: typeof fetch;
  const render = async () => { await act(async () => { root.render(React.createElement(RecordingsPage)); }); };
  const selectPlayerCamera = async (value: string) => {
    const filter = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.startsWith('عوامل التصفية'))!;
    const toolbar = filter.closest('header')!;
    expect(toolbar.classList.contains('sticky')).toBe(true);
    expect(toolbar.textContent).toContain('العودة إلى التسجيلات');
    await act(async () => filter.click());
    const panel = container.querySelector('[role="dialog"]')!;
    const camera = Array.from(panel.querySelectorAll('select')).find(select => [...select.options].some(option => option.value === value))!;
    await act(async () => { camera.value = value; camera.dispatchEvent(new Event('change', { bubbles: true })); });
    const apply = Array.from(panel.querySelectorAll('button')).find(button => button.textContent === 'تطبيق عوامل التصفية')!;
    await act(async () => apply.click());
  };
  const navigate = (href: string) => {
    const url = new URL(href, window.location.origin);
    mockSearch = url.search.slice(1);
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  };
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
    mockRouter.push.mockReset(); mockRouter.replace.mockReset();
    mockCameras = defaultMockCameras;
    mockLiveCameras = []; mockLiveMenu = false; mockForensicsMenu = false;
    mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['recording.files.read'] };
    mockRouter.push.mockImplementation(navigate); mockRouter.replace.mockImplementation(navigate);
    mockUseRecordings.mockImplementation((filters: { cameraId?: string }) => ({ segments: filters.cameraId === 'registry-2' ? [] : [mockSegment], loading: false, error: null, refetch: jest.fn() }));
    originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ item: mockItem() }) } as Response));
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    useFiltersStore.getState().resetSiteFilter();
    useFiltersStore.getState().setSiteAuthority(authenticatedScope(mockSession, 'authenticated'), [
      { id: 'site-a', name: 'Site A', registered: true },
      { id: 'aluva-ekm', name: 'Aluva', registered: true },
      { id: 'other-site', name: 'Other site', registered: true },
    ], true);
    useFiltersStore.getState().setSiteId('stale-provider-site');
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); globalThis.fetch = originalFetch; jest.restoreAllMocks(); });


  it('batches hierarchy, recording type and date in one committed filter update', async () => {
    navigate('/ar/recordings?siteId=site-a'); await render();
    const filter = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.startsWith('عوامل التصفية'))!;
    await act(async () => filter.click());
    const panel = container.querySelector('[role="dialog"]')!;
    const choose = async (value: string) => {
      const select = Array.from(panel.querySelectorAll('select')).find(element => Array.from(element.options).some(option => option.value === value))!;
      await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
    };
    mockRouter.replace.mockClear();
    await choose('agent-2');
    await choose('zone-2');
    await choose('registry-2');
    await choose('event_clip');
    await choose('today');
    expect(mockRouter.replace).not.toHaveBeenCalled();
    const apply = Array.from(panel.querySelectorAll('button')).find(button => button.textContent === 'تطبيق عوامل التصفية')!;
    await act(async () => apply.click());
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(readRecordingDeepLink(new URLSearchParams(mockSearch))).toMatchObject({
      siteId: 'site-a', floorId: 'agent-2', zoneId: 'zone-2', cameraId: 'registry-2', kind: 'event_clip',
      from: expect.any(Number), to: expect.any(Number),
    });
  });

  it('searches loaded recording labels and camera names without inventing matches', async () => {
    navigate('/ar/recordings?siteId=site-a&label=Camera01'); await render();
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).not.toBeNull();
    navigate('/ar/recordings?siteId=site-a&label=owned'); await render();
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).not.toBeNull();
    navigate('/ar/recordings?siteId=site-a&label=not-present'); await render();
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).toBeNull();
  });

  it('keeps an exact deep link passive until Play and closes its reader when the camera filter changes', async () => {
    navigate('/ar/recordings?siteId=site-a&cameraId=camera-01&recordingId=recording-1'); await render();
    expect(container.querySelector('video')).toBeNull();
    const play = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('تشغيل التسجيل'))!;
    expect(play).toBeDefined();
    await act(async () => play.click());
    const video = container.querySelector('video')!;
    expect(video.getAttribute('src')).toBe('/web-api/media/recordings/recording-1/clip');

    await selectPlayerCamera('registry-2'); await render();
    expect(new URLSearchParams(mockSearch).has('recordingId')).toBe(false);
    expect(container.querySelector('video')).toBeNull();
    expect(video.getAttribute('src')).toBeNull();
  });

  it('returns keyboard focus to the recording card after closing details', async () => {
    navigate('/ar/recordings?siteId=site-a'); await render();
    const card = container.querySelector<HTMLButtonElement>('button[aria-label^="فتح المشغل:"]')!;
    card.focus(); await act(async () => card.click()); await render();
    const close = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.startsWith('العودة إلى التسجيلات'))!;
    await act(async () => { close.click(); await new Promise(resolve => window.setTimeout(resolve, 0)); }); await render();
    expect(document.activeElement).toBe(card);
  });

  it('does not close a new selection when a previous recording delete finishes late', async () => {
    mockAccess.roles = ['admin']; mockAccess.permissions = ['recording.files.read', 'recording.files.delete'];
    let finishDelete: (value: Response) => void = () => undefined;
    globalThis.fetch = jest.fn(async (url, init) => {
      if (init?.method === 'DELETE') return new Promise<Response>(resolve => { finishDelete = resolve; });
      return { ok: true, json: async () => ({ item: mockItem(String(url).endsWith('recording-2') ? 'recording-2' : 'recording-1') }) } as Response;
    });
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1'); await render();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'deleteRecording')!.click());
    const input = container.querySelector<HTMLInputElement>('#recording-delete-confirm')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'recording-1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'deletePermanently')!.click());
    expect(globalThis.fetch).toHaveBeenCalledWith('/web-api/recordings/recording-1', expect.objectContaining({ method: 'DELETE' }));
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-2'); await render(); mockRouter.replace.mockClear();
    await act(async () => finishDelete({ ok: true } as Response));
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(readRecordingDeepLink(new URLSearchParams(mockSearch)).recordingId).toBe('recording-2');
  });

  it('restores an empty originating list after off-page exact-ID details, Close and browser Back', async () => {
    const origin = '/ar/recordings?siteId=site-a&cameraId=camera-02&floorId=agent-2&zoneId=zone-2&from=0&to=2000&opaque=keep#position';
    navigate(origin); await render();
    expect(useFiltersStore.getState().siteId).toBe('site-a');
    expect(mockUseRecordings).toHaveBeenLastCalledWith({ siteId: 'site-a', cameraId: 'registry-2', floorId: 'agent-2', zoneId: 'zone-2', from: 0, to: 2000 });
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).toBeNull();
    navigate(origin.replace('#position', '&recordingId=recording-1#position')); await render();
    expect(globalThis.fetch).toHaveBeenCalledWith('/web-api/recording-catalog/recordings/recording-1?includeFidelity=1', expect.objectContaining({ cache: 'no-store' }));
    expect(mockUseRecordings).toHaveBeenLastCalledWith({ siteId: 'site-a', cameraId: 'registry-2', floorId: 'agent-2', zoneId: 'zone-2', from: 0, to: 2000 });
    const close = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.startsWith('العودة إلى التسجيلات'));
    expect(close).toBeDefined();
    await act(async () => { close!.click(); }); await render();
    expect(mockRouter.replace).toHaveBeenLastCalledWith(origin, { scroll: false });
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(readRecordingDeepLink(new URLSearchParams(mockSearch))).toMatchObject({ cameraId: 'camera-02', floorId: 'agent-2', zoneId: 'zone-2', from: 0, to: 2000 });
    navigate(origin.replace('#position', '&recordingId=recording-1#position')); await render();
    navigate(origin); await render(); // ordinary Back supplies the preceding URL
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).toBeNull();
    expect(mockUseRecordings).toHaveBeenLastCalledWith({ siteId: 'site-a', cameraId: 'registry-2', floorId: 'agent-2', zoneId: 'zone-2', from: 0, to: 2000 });
  });

  it('replaces filter history, pushes row detail once and restores explicit all on cold reload', async () => {
    navigate('/ar/recordings?siteId=all&from=0&to=2000&opaque=keep#position'); await render();
    expect(useFiltersStore.getState().siteId).toBe('all');
    const row = container.querySelector<HTMLButtonElement>('button[aria-label^="فتح المشغل:"]');
    expect(row).not.toBeNull();
    await act(async () => { row!.click(); }); await render();
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenLastCalledWith('/ar/recordings?siteId=all&from=0&to=2000&opaque=keep&recordingId=recording-1#position', { scroll: false });
    navigate('/ar/recordings?siteId=all&from=0&to=2000&opaque=keep#position'); await render();
    const camera = Array.from(container.querySelectorAll('select')).find(select => Array.from(select.options).some(option => option.value === 'registry-2'))!;
    await act(async () => { camera.value = 'registry-2'; camera.dispatchEvent(new Event('change', { bubbles: true })); }); await render();
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(readRecordingDeepLink(new URLSearchParams(mockSearch))).toMatchObject({ siteId: 'all', cameraId: 'registry-2', floorId: 'agent-2', zoneId: 'zone-2', from: 0, to: 2000 });
    await act(async () => { root.unmount(); }); root = createRoot(container);
    useFiltersStore.getState().setSiteId('other-site'); await render();
    expect(useFiltersStore.getState().siteId).toBe('all');
    expect(mockUseRecordings).toHaveBeenLastCalledWith({ siteId: undefined, cameraId: 'registry-2', floorId: 'agent-2', zoneId: 'zone-2', from: 0, to: 2000 });
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
  });

  it('retains originating filters when the owner denies exact-ID metadata', async () => {
    globalThis.fetch = jest.fn(async () => ({ ok: false, status: 403 } as Response));
    navigate('/ar/recordings?siteId=site-a&cameraId=camera-02&floorId=agent-2&zoneId=zone-2&recordingId=denied');
    await render();
    expect(container.textContent).toContain('The linked recording is unavailable or you do not have access.');
    expect(mockUseRecordings).toHaveBeenLastCalledWith({ siteId: 'site-a', cameraId: 'registry-2', floorId: 'agent-2', zoneId: 'zone-2', from: undefined, to: undefined });
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('shows one canonical Floor Entrance clip and uses its registered ID for camera filtering', async () => {
    const camera = { id: 'kgf-studio-cam-05', cameraId: 'cam-05', name: 'Floor Entrance', site: 'aluva-ekm', agentId: 'kgf-studio', zoneId: 'kgf-studio-entrance', streamStatus: 'down' };
    mockCameras = [camera, { ...camera }, { ...camera, id: 'other-floor-cam-05', name: 'Other site camera', site: 'other-site' }];
    const owned = { ...mockSegment, id: 'gated-demo-floor-entrance-20261029-v1', cameraId: camera.id, siteId: camera.site, floorId: camera.agentId, zoneId: camera.zoneId, start: new Date(1793278421088).toISOString(), end: new Date(1793278437555).toISOString(), tStart: 1793278421088, tEnd: 1793278437555 };
    mockUseRecordings.mockReturnValue({ segments: [owned, { ...owned, id: 'wrong-site', siteId: 'other-site' }], loading: false, error: null, refetch: jest.fn() });
    navigate('/ar/recordings?siteId=aluva-ekm&from=1793275341204&to=1793278941204'); await render();
    expect(container.querySelectorAll('button[aria-label^="فتح المشغل:"]')).toHaveLength(1);
    expect(container.textContent).not.toContain('Other site camera');
    const select = Array.from(container.querySelectorAll('select')).find(entry => Array.from(entry.options).some(option => option.value === camera.id))!;
    expect(Array.from(select.options).filter(option => option.value === camera.id)).toHaveLength(1);
    await act(async () => { select.value = camera.id; select.dispatchEvent(new Event('change', { bubbles: true })); }); await render();
    expect(mockUseRecordings).toHaveBeenLastCalledWith({ siteId: camera.site, cameraId: camera.id, floorId: camera.agentId, zoneId: camera.zoneId, from: 1793275341204, to: 1793278941204 });
    expect(readRecordingDeepLink(new URLSearchParams(mockSearch)).cameraId).toBe(camera.id);
    expect(container.querySelectorAll('button[aria-label^="فتح المشغل:"]')).toHaveLength(1);
  });

  it('resolves an unambiguous legacy camera URL and segment once without changing the site', async () => {
    navigate('/ar/recordings?siteId=site-a&cameraId=camera-01&from=0&to=2000'); await render();
    expect(mockUseRecordings).toHaveBeenLastCalledWith({ siteId: 'site-a', cameraId: 'registry-1', floorId: 'all', zoneId: 'all', from: 0, to: 2000 });
    expect(container.querySelectorAll('button[aria-label^="فتح المشغل:"]')).toHaveLength(1);
  });

  it('does not join an ambiguous local camera alias across sites', async () => {
    mockCameras = [...defaultMockCameras, { ...defaultMockCameras[0], id: 'other-registry', site: 'other-site' }];
    navigate('/ar/recordings?siteId=site-a&from=0&to=2000'); await render();
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).toBeNull();
  });

  it('keeps explicit conflicting catalog lineage out of an authorized camera group', async () => {
    const item = catalogItem({ id: 'conflicting', cameraId: 'registry-1', siteId: 'site-a', floorId: 'other-floor', zoneId: 'zone-1', capture: { from: 0, to: 2000 }, sortAt: 0 });
    mockUseRecordings.mockReturnValue({ segments: [catalogSegment(item)], loading: false, error: null, refetch: jest.fn() });
    navigate('/ar/recordings?siteId=site-a&from=0&to=2000'); await render();
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).toBeNull();
  });

  it.each(['different-floor', 'unknown-camera', 'alias-without-lineage'])('does not infer missing catalog lineage without matching scoped canonical identity: %s', async variant => {
    const cameraId = variant === 'different-floor' ? 'registry-2' : variant === 'unknown-camera' ? 'not-in-current-scope' : 'camera-01';
    const item = catalogItem({ id: 'unproven-lineage', cameraId, siteId: 'site-a', floorId: null, zoneId: null, capture: { from: 0, to: 2000 }, sortAt: 0 });
    mockUseRecordings.mockReturnValue({ segments: [catalogSegment(item)], loading: false, error: null, refetch: jest.fn() });
    navigate('/ar/recordings?siteId=site-a&floorId=agent-1&from=0&to=2000'); await render();
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).toBeNull();
  });

  it('opens an Alert catalog item with its own owner and never offers Recording delete or export identity', async () => {
    mockAccess.roles = ['admin']; mockAccess.permissions = ['recording.files.read', 'recording.files.delete', 'recording.signed_urls.export', 'alerts.alerts.read'];
    const item = catalogItem({ id: 'alerts:alert-1', sourceId: 'alert-1', sourceOwner: 'alerts', cameraId: 'registry-1', siteId: 'site-a', capture: null, kind: 'event_clip' });
    mockUseRecordings.mockReturnValue({ segments: [catalogSegment(item)], ownerTotals: { recordings: 2, alerts: 3 }, occurrenceCount: 1, loading: false, error: null, refetch: jest.fn() });
    globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ item }) } as Response));
    navigate('/ar/recordings?siteId=site-a&floorId=agent-1&zoneId=zone-1&from=0&to=2000'); await render();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="فتح المشغل:"]')!.click()); await render();
    expect(new URLSearchParams(mockSearch).get('sourceOwner')).toBe('alerts');
    expect(new URLSearchParams(mockSearch).get('recordingId')).toBe('alert-1');
    expect(globalThis.fetch).toHaveBeenCalledWith('/web-api/recording-catalog/alerts/alert-1?includeFidelity=1&includeContinuousContext=1', expect.objectContaining({ cache: 'no-store' }));
    expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === 'deleteRecording')).toBe(false);
    expect(container.textContent).toContain('وقت الالتقاط غير معروف');
    expect(container.textContent).not.toContain('حدود التقاط المقطع غير معروفة');
    expect(container.querySelector('video')).toBeNull();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'تشغيل التسجيل')!.click());
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/alerts/alert-1/clip');
    expect(container.innerHTML).not.toContain('/media/recordings/alert-1');
  });

  it('opens an alert clip from All Sites without losing the selected player', async () => {
    mockAccess.permissions = ['recording.files.read', 'alerts.alerts.read'];
    const item = catalogItem({ id: 'alerts:alert-all', sourceId: 'alert-all', sourceOwner: 'alerts', cameraId: 'registry-1', siteId: 'site-a', capture: null, kind: 'event_clip' });
    mockUseRecordings.mockReturnValue({ segments: [catalogSegment(item)], loading: false, error: null, refetch: jest.fn() });
    globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ item }) } as Response));
    navigate('/ar/recordings?siteId=all'); await render();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="فتح المشغل:"]')!.click()); await render();
    expect(new URLSearchParams(mockSearch).get('sourceOwner')).toBe('alerts');
    expect(container.textContent).toContain('وقت الالتقاط غير معروف');
    expect(container.querySelector('video')).toBeNull();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'تشغيل التسجيل')!.click());
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/alerts/alert-all/clip');
  });

  it('switches between the directory and player without starting media', async () => {
    navigate('/ar/recordings?siteId=site-a'); await render();
    const playerTab = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('٢. مشغل الفيديو'))!;
    expect(playerTab.disabled).toBe(false);
    await act(async () => playerTab.click()); await render();
    expect(new URLSearchParams(mockSearch).get('recordingId')).toBe('recording-1');
    expect(container.querySelector('video')).toBeNull();
    const directoryTab = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'دليل التسجيلات')!;
    await act(async () => directoryTab.click()); await render();
    expect(new URLSearchParams(mockSearch).has('recordingId')).toBe(false);
    expect(container.querySelector('button[aria-label^="فتح المشغل:"]')).not.toBeNull();
  });

  it('selects the first authorized loaded recording when changing camera in the player', async () => {
    const other = catalogItem({ id: 'recording-2', sourceId: 'recording-2', cameraId: 'registry-2', siteId: 'site-a', floorId: 'agent-2', zoneId: 'zone-2', capture: { from: 500, to: 1500 }, sortAt: 500 });
    mockUseRecordings.mockImplementation((filters: { cameraId?: string }) => ({ segments: filters.cameraId === 'registry-2' ? [catalogSegment(other)] : [catalogSegment(mockItem())], loading: false, error: null, refetch: jest.fn() }));
    globalThis.fetch = jest.fn(async url => ({ ok: true, json: async () => ({ item: String(url).endsWith('/recording-2?includeFidelity=1') ? other : mockItem() }) } as Response));
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1'); await render();

    await selectPlayerCamera('registry-2'); await render(); await render();
    expect(new URLSearchParams(mockSearch).get('recordingId')).toBe('recording-2');
    expect(container.querySelector('video')).toBeNull();
  });

  it('does not reopen a delayed camera selection after choosing Directory', async () => {
    let loadingCamera = true;
    const other = catalogItem({ id: 'recording-2', sourceId: 'recording-2', cameraId: 'registry-2', siteId: 'site-a', floorId: 'agent-2', zoneId: 'zone-2', capture: { from: 500, to: 1500 }, sortAt: 500 });
    mockUseRecordings.mockImplementation((filters: { cameraId?: string }) => ({ segments: filters.cameraId === 'registry-2' ? (loadingCamera ? [] : [catalogSegment(other)]) : [catalogSegment(mockItem())], loading: filters.cameraId === 'registry-2' && loadingCamera, error: null, refetch: jest.fn() }));
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1'); await render();

    await selectPlayerCamera('registry-2'); await render();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'دليل التسجيلات')!.click());
    loadingCamera = false; await render();
    expect(new URLSearchParams(mockSearch).has('recordingId')).toBe(false);
    expect(container.querySelector('video')).toBeNull();
  });

  it('cancels a delayed camera transition after browser Back and Forward', async () => {
    let loadingCamera = true;
    const other = catalogItem({ id: 'recording-2', sourceId: 'recording-2', cameraId: 'registry-2', siteId: 'site-a', floorId: 'agent-2', zoneId: 'zone-2', capture: { from: 500, to: 1500 }, sortAt: 500 });
    mockUseRecordings.mockImplementation((filters: { cameraId?: string }) => ({ segments: filters.cameraId === 'registry-2' ? (loadingCamera ? [] : [catalogSegment(other)]) : [catalogSegment(mockItem())], loading: filters.cameraId === 'registry-2' && loadingCamera, error: null, refetch: jest.fn() }));
    const origin = '/ar/recordings?siteId=site-a&recordingId=recording-1';
    navigate(origin); await render();

    await selectPlayerCamera('registry-2'); await render();
    const destination = `/ar/recordings?${mockSearch}`;
    navigate(origin); await render();
    loadingCamera = false; navigate(destination); await render();
    expect(new URLSearchParams(mockSearch).has('recordingId')).toBe(false);
    expect(container.querySelector('video')).toBeNull();
  });

  it('starts the authorized selected clip when the directory Play control is used', async () => {
    navigate('/ar/recordings?siteId=site-a'); await render();
    const play = container.querySelector<HTMLButtonElement>('button[aria-label^="تشغيل التسجيل:"]')!;
    await act(async () => play.click()); await render();
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/recordings/recording-1/clip');
    expect(document.activeElement?.id).toBe('recordings-player-heading');
  });

  it('does not replay an abandoned Play intent after Back and Forward', async () => {
    let finish: (response: Response) => void = () => undefined;
    let reads = 0;
    globalThis.fetch = jest.fn(async () => {
      reads += 1;
      if (reads === 1) return new Promise<Response>(resolve => { finish = resolve; });
      return { ok: true, json: async () => ({ item: mockItem() }) } as Response;
    });
    navigate('/ar/recordings?siteId=site-a'); await render();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="تشغيل التسجيل:"]')!.click()); await render();
    const detail = `/ar/recordings?${mockSearch}`;
    navigate('/ar/recordings?siteId=site-a'); await render();
    await act(async () => finish({ ok: true, json: async () => ({ item: mockItem() }) } as Response));
    navigate(detail); await render();
    expect(container.querySelector('video')).toBeNull();
  });

  it('keeps details open when a successful HTTP deletion lacks a completed owner receipt', async () => {
    mockAccess.roles = ['admin']; mockAccess.permissions = ['recording.files.read', 'recording.files.delete'];
    globalThis.fetch = jest.fn(async (_url, init) => ({ ok: true, json: async () => init?.method === 'DELETE' ? { deleted: false, status: 'pending', operationId: 'operation-1' } : { item: mockItem() } } as Response));
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1'); await render();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'deleteRecording')!.click());
    const input = container.querySelector<HTMLInputElement>('#recording-delete-confirm')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'recording-1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    mockRouter.replace.mockClear();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'deletePermanently')!.click());
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(new URLSearchParams(mockSearch).get('recordingId')).toBe('recording-1');
  });

  it('opens the authorized Live panel after teardown and restores passive recording details on close', async () => {
    mockLiveMenu = true;
    mockAccess.permissions = ['recording.files.read', 'camera.streams.read'];
    mockLiveCameras = [{ id: 'camera-01', site: 'site-a', status: 'online', streamCapabilities: { sd: { browserPlayable: true, ready: true, preferredPlayback: 'whep' } } }];
    const origin = '/ar/recordings?siteId=site-a&recordingId=recording-1&cameraId=camera-01&from=0&to=2000#position';
    navigate(origin); await render();
    expect(container.querySelector('[data-testid="live-surface"]')).toBeNull();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'تشغيل التسجيل')!.click());
    const oldVideo = container.querySelector('video')!;
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'مباشر')!.click()); await render();
    expect(oldVideo.getAttribute('src')).toBeNull(); expect(mockRouter.push).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-label="نافذة البث المباشر"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="live-surface"]')?.getAttribute('data-camera-id')).toBe('camera-01');
    expect(container.querySelector('[data-testid="live-surface"]')?.getAttribute('data-demand-active')).toBe('true');
    expect(readRecordingDeepLink(new URLSearchParams(mockSearch))).toMatchObject({ recordingId: 'recording-1', cameraId: 'camera-01', from: 0, to: 2000 });
    expect(window.location.hash).toBe('#position');
    expect(container.querySelector('video')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="إغلاق البث المباشر"]')!.click()); await render();
    expect(container.querySelector('[data-testid="live-surface"]')).toBeNull();
    expect(readRecordingDeepLink(new URLSearchParams(mockSearch))).toMatchObject({ recordingId: 'recording-1', cameraId: 'camera-01', from: 0, to: 2000 });
    expect(container.querySelector('video')).toBeNull();
  });

  it('closes Live before a recording Play request', async () => {
    mockLiveMenu = true; mockAccess.permissions = ['recording.files.read', 'camera.streams.read'];
    mockLiveCameras = [{ id: 'camera-01', site: 'site-a', status: 'online', streamCapabilities: { sd: { browserPlayable: true, ready: true, preferredPlayback: 'whep' } } }];
    navigate('/ar/recordings?siteId=site-a'); await render();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'فتح البث المباشر')!.click()); await render();
    expect(container.querySelector('[data-testid="live-surface"]')).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="تشغيل التسجيل:"]')!.click()); await render();
    expect(container.querySelector('[data-testid="live-surface"]')).toBeNull();
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/web-api/media/recordings/recording-1/clip');
  });

  it('discards pending recording Play when Live opens during detail loading', async () => {
    mockLiveMenu = true; mockAccess.permissions = ['recording.files.read', 'camera.streams.read'];
    mockLiveCameras = [{ id: 'camera-01', site: 'site-a', status: 'online', streamCapabilities: { sd: { browserPlayable: true, ready: true, preferredPlayback: 'whep' } } }];
    let finish: (response: Response) => void = () => undefined;
    globalThis.fetch = jest.fn(async () => new Promise<Response>(resolve => { finish = resolve; }));
    navigate('/ar/recordings?siteId=site-a'); await render();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="تشغيل التسجيل:"]')!.click()); await render();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'فتح البث المباشر')!.click());
    await act(async () => finish({ ok: true, json: async () => ({ item: mockItem() }) } as Response)); await render();
    expect(container.querySelector('[data-testid="live-surface"]')).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="إغلاق البث المباشر"]')!.click()); await render();
    expect(container.querySelector('video')).toBeNull();
  });

  it('removes the Live panel when stream permission is revoked', async () => {
    mockLiveMenu = true; mockAccess.permissions = ['recording.files.read', 'camera.streams.read'];
    mockLiveCameras = [{ id: 'camera-01', site: 'site-a', status: 'online', streamCapabilities: { sd: { browserPlayable: true, ready: true, preferredPlayback: 'whep' } } }];
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1'); await render();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'مباشر')!.click());
    expect(container.querySelector('[data-testid="live-surface"]')).not.toBeNull();
    mockAccess = { ...mockAccess, permissions: ['recording.files.read'] }; await render();
    expect(container.querySelector('[data-testid="live-surface"]')).toBeNull(); expect(container.querySelector('video')).toBeNull();
  });

  it('hides Live without its separate current permission or an authorized playable camera capability', async () => {
    mockLiveMenu = true;
    mockLiveCameras = [{ id: 'camera-01', site: 'site-a', status: 'online', streamCapabilities: { sd: { browserPlayable: true, ready: true } } }];
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1'); await render();
    expect([...container.querySelectorAll('button')].find(button => button.textContent === 'فتح البث المباشر')?.disabled).toBe(true);
    expect(container.querySelector('button[aria-label^="مباشر ("]')).toBeNull();
    mockAccess.permissions = ['recording.files.read', 'camera.streams.read'];
    mockLiveCameras = [{ id: 'camera-01', site: 'site-a', status: 'online', streamCapabilities: { sd: { browserPlayable: false, ready: false } } }];
    await render(); expect([...container.querySelectorAll('button')].find(button => button.textContent === 'فتح البث المباشر')?.disabled).toBe(true);
    expect(container.querySelector('button[aria-label^="مباشر ("]')).toBeNull();
  });

  it('keeps recorder-source export and Forensics separate from retained-file actions without starting either media path', async () => {
    mockForensicsMenu = true; mockAccess.roles = ['admin'];
    mockAccess.permissions = ['recording.files.read', 'recording.files.delete', 'recording.signed_urls.export', 'forensics.searches.execute'];
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1&from=0&to=2000'); await render();
    const more = Array.from(container.querySelectorAll('details')).find(details => details.querySelector('summary')?.textContent === 'المزيد من الإجراءات');
    expect(more?.open).toBe(false);
    expect(more?.querySelector('a[href^="/forensics?"]')).not.toBeNull();
    expect(container.textContent).not.toContain('/web-api/media/');
    expect(container.querySelector('section[aria-label="تغطية الفترة"]')).toBeNull();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'عرض سجل الكاميرا')!.click());
    expect(container.querySelector('a[href^="/forensics?"]')).toBeNull(); expect(container.textContent).not.toContain('نسخ رابط التنزيل');
    expect(container.querySelector('section[aria-label="تصدير التسجيل"]')).toBeNull();
    expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === 'deleteRecording')).toBe(false);
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'العودة إلى التسجيل')!.click());
    expect(container.querySelector('a[href^="/forensics?"]')).not.toBeNull(); expect(container.querySelector('video')).toBeNull();
  });

  it('hides destructive controls for a non-admin human even when an explicit camera delete permission is present', async () => {
    mockAccess.roles = ['viewer']; mockAccess.permissions = ['recording.files.read', 'recording.files.delete'];
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1'); await render();
    expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === 'deleteRecording')).toBe(false);
  });

  it('does not let an old deletion receipt close a fresh media context after a source-mode round trip', async () => {
    mockAccess.roles = ['admin']; mockAccess.permissions = ['recording.files.read', 'recording.files.delete'];
    let finish: (response: Response) => void = () => undefined;
    globalThis.fetch = jest.fn(async (_url, init) => init?.method === 'DELETE' ? new Promise<Response>(resolve => { finish = resolve; }) : { ok: true, json: async () => ({ item: mockItem() }) } as Response);
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1&from=0&to=2000'); await render();
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'deleteRecording')!.click());
    const input = container.querySelector<HTMLInputElement>('#recording-delete-confirm')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'recording-1'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'deletePermanently')!.click());
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'عرض سجل الكاميرا')!.click());
    await act(async () => Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'العودة إلى التسجيل')!.click());
    mockRouter.replace.mockClear();
    await act(async () => finish({ ok: true, json: async () => ({ deleted: true, status: 'completed', operationId: 'operation-1' }) } as Response));
    expect(mockRouter.replace).not.toHaveBeenCalled(); expect(new URLSearchParams(mockSearch).get('recordingId')).toBe('recording-1');
    expect(container.querySelector('video')).toBeNull();
  });

  it('keeps an explicitly started UTC file transition through the real detail URL while Back remains passive', async () => {
    const second = catalogItem({ id: 'recording-2', cameraId: 'registry-1', siteId: 'site-a', floorId: 'agent-1', zoneId: 'zone-1', capture: { from: 1500, to: 2500 }, sortAt: 1500 });
    mockUseRecordings.mockReturnValue({ segments: [mockSegment, catalogSegment(second)], loading: false, error: null, refetch: jest.fn() });
    globalThis.fetch = jest.fn(async url => ({ ok: true, json: async () => ({ item: String(url).endsWith('/recording-2?includeFidelity=1') ? second : { ...mockItem(), cameraId: 'registry-1' } }) } as Response));
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1&from=0&to=3000'); await render();
    await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent?.includes('تشغيل التسجيل'))!.click());
    const old = container.querySelector('video')!;
    const input = container.querySelector<HTMLInputElement>('input[aria-label="وقت الانتقال المحدد"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '1800'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === 'الانتقال إلى الوقت')!.click()); await render();
    expect(new URLSearchParams(mockSearch).get('recordingId')).toBe('recording-2'); expect(old.getAttribute('src')).toBeNull();
    expect(globalThis.fetch).toHaveBeenCalledWith('/web-api/recording-catalog/recordings/recording-2?includeFidelity=1', expect.objectContaining({ cache: 'no-store' }));
    const video = container.querySelector('video')!; expect(video.getAttribute('src')).toBe('/web-api/media/recordings/recording-2/clip'); expect(video.hasAttribute('autoplay')).toBe(false);
    Object.defineProperty(video, 'duration', { configurable: true, value: 1 });
    Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 1 } });
    await act(async () => video.dispatchEvent(new Event('loadedmetadata'))); expect(video.currentTime).toBeCloseTo(0.3);
    navigate('/ar/recordings?siteId=site-a&recordingId=recording-1&from=0&to=3000'); await render();
    expect(container.querySelector('video')).toBeNull(); expect(video.getAttribute('src')).toBeNull();
  });
});
