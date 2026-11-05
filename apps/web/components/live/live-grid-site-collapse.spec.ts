/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LiveGrid } from './live-grid';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const mockArabicLabel = 'غير معيّن';
let mockLocale = 'ar';
let mockAuthScope = 'tenant-a:staff-a';
const mockPlaybackCallbacks: Array<(state: string) => void> = [];
const mockQualityCallbacks = new Map<string, (quality: string) => unknown>();
let mockCameras = [
  { id: 'blank', name: 'Blank site', site: '', agentId: 'agent', status: 'offline' },
  { id: 'arabic', name: 'Arabic site', site: mockArabicLabel, agentId: 'agent', status: 'offline' },
  { id: 'ordinary', name: 'Ordinary site', site: 'Lobby', agentId: 'agent', status: 'offline' },
];
const mockStore = {
  focusedIndex: 0, fullscreenCameraId: null, qualityByCamera: {},
  setFocusedIndex: jest.fn(), setFullscreenCamera: jest.fn(), setCameraQuality: jest.fn(), reset: jest.fn(),
};
const mockLease = { start: jest.fn(), stop: jest.fn().mockResolvedValue(true) };
let mockLeaseLost: ((event: { agentId: string; cameraId: string; reason: 'renew_failed' }) => void) | undefined;
const mockNextPage = jest.fn();
const mockPreviousPage = jest.fn();
let mockCanNext = false;
let mockCanPrevious = false;
let mockPageError: string | null = null;
const mockAgents: unknown[] = [];
const mockZones: unknown[] = [];

jest.mock('@/hooks/use-mock-data', () => ({
  useLiveCameraPage: () => ({ cameras: mockCameras, loading: false, error: mockPageError, index: 0,
    next: mockNextPage, previous: mockPreviousPage, retry: jest.fn(), canNext: mockCanNext, canPrevious: mockCanPrevious, pageLimitReached: false }),
  useAgents: () => ({ agents: mockAgents }), useZonesRegistry: () => ({ zones: mockZones }),
}));
jest.mock('@/store/live-grid', () => ({ useLiveGridStore: (select: (state: unknown) => unknown) => select(mockStore) }));
jest.mock('@/store/filters', () => ({ useFiltersStore: () => 'all' }));
jest.mock('@/hooks/use-resize-observer', () => ({ useResizeObserver: () => ({ ref: jest.fn(), size: { width: 1000, height: 900 } }) }));
jest.mock('@/hooks/use-viewer-hd-lease', () => ({ useViewerHdLease: (options: { onLeaseLost: typeof mockLeaseLost }) => { mockLeaseLost = options.onLeaseLost; return mockLease; } }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockAuthScope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: null }) }));
jest.mock('@/lib/access-control', () => ({ LIVE_PTZ_ACCESS: [], hasAccess: () => false, isForbiddenErrorMessage: () => false }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
jest.mock('next/navigation', () => ({ useSearchParams: () => null }));
jest.mock('next-intl', () => ({ useLocale: () => mockLocale, useTranslations: () => (key: string) => key === 'unassigned' ? mockLocale === 'ar' ? mockArabicLabel : 'Unassigned' : key }));
jest.mock('@/components/atoms/camera-card', () => ({ CameraCard: ({ camera, onQualityChange }: { camera: { id: string; zoneLabel?: string }; onQualityChange: (quality: string) => unknown }) => { mockQualityCallbacks.set(camera.id, onQualityChange); return React.createElement('div', { 'data-testid': camera.id, 'data-zone-label': camera.zoneLabel }); } }));
jest.mock('@/components/webrtc/WebRTCPlayer', () => ({ __esModule: true, default: () => null, prepareLiveNetwork: jest.fn(), invalidateLiveNetwork: jest.fn() }));
jest.mock('@/components/live/sd-playback-surface', () => ({ __esModule: true, default: ({ onPlaybackStateChange }: { onPlaybackStateChange?: (state: string) => void }) => { if (onPlaybackStateChange) mockPlaybackCallbacks.push(onPlaybackStateChange); return null; } }));
jest.mock('@/components/PTZPad', () => ({ __esModule: true, default: () => null }));
jest.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (options: { count: number; getItemKey: (index: number) => string }) => ({
    measure: jest.fn(),
    measureElement: (element: HTMLElement | null) => {
      if (element) element.dataset.virtualKey = options.getItemKey(Number(element.dataset.index));
    },
    getTotalSize: () => options.count * 300,
    getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({ index, key: options.getItemKey(index), start: index * 300 })),
  }),
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  mockLocale = 'ar'; mockLeaseLost = undefined; mockPageError = null;
  mockCanNext = false; mockCanPrevious = false; mockNextPage.mockClear(); mockPreviousPage.mockClear(); mockStore.setFullscreenCamera.mockClear();
  mockAuthScope = 'tenant-a:staff-a';
  mockPlaybackCallbacks.length = 0; mockQualityCallbacks.clear(); mockLease.start.mockReset().mockResolvedValue(true); mockLease.stop.mockReset().mockResolvedValue(true); mockStore.setCameraQuality.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = async () => { await act(async () => root.render(React.createElement(LiveGrid))); };
const headers = (label: string) => Array.from(container.querySelectorAll('h2')).filter((heading) => heading.textContent?.includes(label)).map((heading) => heading.closest('button')!);
const header = (siteKey: string) => container.querySelector<HTMLButtonElement>(`[data-virtual-key="header-${siteKey}"] button`)!;
const click = async (button: HTMLButtonElement) => { await act(async () => button.click()); };
const visible = (id: string) => container.querySelector(`[data-testid="${id}"]`) !== null;

it('keeps Arabic fallback and same-named real site collapse state independent across locale changes', async () => {
  await render();
  expect(headers(mockArabicLabel)).toHaveLength(2);
  await click(header('Unassigned'));
  expect(visible('blank')).toBe(false);
  expect(visible('arabic')).toBe(true);
  expect(visible('ordinary')).toBe(true);
  await click(header(mockArabicLabel));
  expect(visible('arabic')).toBe(false);
  mockLocale = 'en';
  await render();
  expect(visible('blank')).toBe(false);
  expect(visible('arabic')).toBe(false);
  await click(header('Unassigned'));
  expect(visible('blank')).toBe(true);
  expect(visible('arabic')).toBe(false);
  await click(header(mockArabicLabel));
  expect(visible('arabic')).toBe(true);
  await click(header('Lobby'));
  expect(visible('ordinary')).toBe(false);
  expect(visible('blank')).toBe(true);
  expect(visible('arabic')).toBe(true);
  await click(header('Lobby'));
  expect(visible('ordinary')).toBe(true);
});

it('exposes only current scoped page rows to the page slot and suppresses the slot on error', async () => {
  const original = mockCameras;
  try {
    const slot = (rows: readonly { id: string }[]) => React.createElement('div', { 'data-testid': 'page-context' }, rows.map(row => row.id).join(','));
    await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'], renderCurrentPage: slot })));
    expect(container.querySelector('[data-testid="page-context"]')?.textContent).toBe('blank');
    mockPageError = 'unavailable';
    await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'], renderCurrentPage: slot })));
    expect(container.querySelector('[data-testid="page-context"]')).toBeNull();
    mockPageError = null; mockCameras = [original[1]];
    await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['arabic'], renderCurrentPage: slot })));
    expect(container.querySelector('[data-testid="page-context"]')?.textContent).toBe('arabic');
  } finally { mockCameras = original; mockPageError = null; }
});

it('retains the existing grouping and real name for a source site named Unassigned', async () => {
  const original = mockCameras;
  mockCameras = [original[0], { ...original[1], site: 'Unassigned' }];
  try {
    await render();
    expect(headers('Unassigned')).toHaveLength(1);
    expect(headers(mockArabicLabel)).toHaveLength(0);
    await click(header('Unassigned'));
    expect(visible('blank')).toBe(false);
    expect(visible('arabic')).toBe(false);
    await click(header('Unassigned'));
    expect(visible('blank')).toBe(true);
    expect(visible('arabic')).toBe(true);
  } finally {
    mockCameras = original;
  }
});

it('passes the current registry zone name to cards while leaving unknown zones unavailable', async () => {
  const original = mockCameras;
  mockCameras = [Object.assign({ ...original[0] }, { zoneId: 'zone-a' }),
    Object.assign({ ...original[1] }, { zoneId: 'missing-zone' })];
  mockZones.push({ id: 'zone-a', name: 'Entrance' });
  try {
    await render();
    expect(container.querySelector('[data-testid="blank"]')?.getAttribute('data-zone-label')).toBe('Entrance');
    expect(container.querySelector('[data-testid="arabic"]')?.hasAttribute('data-zone-label')).toBe(false);
  } finally {
    mockCameras = original;
    mockZones.length = 0;
  }
});


it('labels connected fullscreen playback as streaming and clears it after disconnect or actor change', async () => {
  const original = mockCameras;
  const originalFullscreen = mockStore.fullscreenCameraId;
  mockCameras = [Object.assign({ ...original[0] }, { status: 'online', healthState: 'offline' })];
  Object.assign(mockStore, { fullscreenCameraId: 'blank' });
  try {
    await render();
    expect(document.body.textContent).not.toContain('streaming');
    const first = mockPlaybackCallbacks[mockPlaybackCallbacks.length - 1];
    expect(first).toBeDefined();
    await act(async () => first('connected'));
    expect(document.body.textContent).toContain('streaming');
    await act(async () => first('disconnected'));
    expect(document.body.textContent).not.toContain('streaming');
    await act(async () => first('connected'));
    expect(document.body.textContent).toContain('streaming');
    mockAuthScope = 'tenant-b:staff-b';
    await render();
    expect(document.body.textContent).not.toContain('streaming');
    await act(async () => first('connected'));
    expect(document.body.textContent).not.toContain('streaming');
    const current = mockPlaybackCallbacks[mockPlaybackCallbacks.length - 1];
    await act(async () => current('connected'));
    expect(document.body.textContent).toContain('streaming');
    mockCameras = [Object.assign({ ...original[0] }, { status: 'online', healthState: 'offline', readinessStatus: 'unavailable' })];
    await render();
    expect(document.body.textContent).not.toContain('streaming');
  } finally {
    mockCameras = original;
    Object.assign(mockStore, { fullscreenCameraId: originalFullscreen });
  }
});

it('restricts mounted tiles to exact configured canonical cameras and treats an empty set as none', async () => {
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'] })));
  expect(visible('blank')).toBe(true); expect(visible('arabic')).toBe(false); expect(visible('ordinary')).toBe(false);
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['ordinary'] })));
  expect(visible('blank')).toBe(false); expect(visible('ordinary')).toBe(true);
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: [] })));
  expect(visible('blank')).toBe(false); expect(visible('arabic')).toBe(false); expect(visible('ordinary')).toBe(false);
  await render(); expect(visible('blank')).toBe(true); expect(visible('ordinary')).toBe(true);
});
it('does not start HD from a late callback after a camera leaves the configured scope', async () => {
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'] })));
  const stale = mockQualityCallbacks.get('blank')!;
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: [] })));
  await act(async () => { await stale('hd'); });
  expect(mockLease.start).not.toHaveBeenCalled(); expect(visible('blank')).toBe(false);
});
it('stops an active HD lease when its configured camera is removed', async () => {
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'] })));
  await act(async () => { await mockQualityCallbacks.get('blank')!('hd'); });
  expect(mockLease.start).toHaveBeenCalled();
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: [] })));
  expect(mockLease.stop).toHaveBeenCalledWith('camera_changed', expect.objectContaining({ agentId: 'agent' }));
  expect(visible('blank')).toBe(false);
});
it('closes fullscreen and stops HD demand before requesting the next page', async () => {
  mockLocale = 'en'; mockCanNext = true;
  Object.assign(mockStore, { fullscreenCameraId: 'blank' });
  try {
    await render();
    await act(async () => { await mockQualityCallbacks.get('blank')!('hd'); });
    const button = Array.from(container.querySelectorAll('button')).find(item => item.textContent?.trim() === 'Next');
    expect(button).toBeDefined();
    await click(button!);
    expect(mockStore.setFullscreenCamera).toHaveBeenCalledWith(null);
    expect(mockLease.stop).toHaveBeenCalledWith('camera_changed', expect.objectContaining({ agentId: 'agent' }));
    expect(mockNextPage).toHaveBeenCalledTimes(1);
    expect(mockLease.stop.mock.invocationCallOrder[0]).toBeLessThan(mockNextPage.mock.invocationCallOrder[0]);
  } finally { Object.assign(mockStore, { fullscreenCameraId: null }); }
});
it.each(['resolve', 'reject'] as const)('ignores a stale %s after returning to the same camera with a newer pending HD request', async (oldOutcome) => {
  const original = mockCameras;
  let resolveA!: (value: boolean) => void;
  let rejectA!: (reason: Error) => void;
  let resolveB!: (value: boolean) => void;
  mockLease.start.mockReturnValueOnce(new Promise<boolean>((resolve, reject) => { resolveA = resolve; rejectA = reject; }))
    .mockReturnValueOnce(new Promise<boolean>(resolve => { resolveB = resolve; }));
  mockLocale = 'en'; mockCanNext = true;
  try {
    await render();
    let pendingA!: Promise<unknown>;
    await act(async () => { pendingA = Promise.resolve(mockQualityCallbacks.get('blank')!('hd')); });
    const next = Array.from(container.querySelectorAll('button')).find(item => item.textContent?.trim() === 'Next')!;
    await click(next);
    mockCameras = [original[1]]; mockCanNext = false; mockCanPrevious = true;
    await render();
    const previous = Array.from(container.querySelectorAll('button')).find(item => item.textContent?.trim() === 'Previous')!;
    await click(previous);
    mockCameras = original; mockCanNext = true; mockCanPrevious = false;
    await render();
    let pendingB!: Promise<unknown>;
    await act(async () => { pendingB = Promise.resolve(mockQualityCallbacks.get('blank')!('hd')); });
    const stopCount = mockLease.stop.mock.calls.length;
    mockStore.setCameraQuality.mockClear();
    await act(async () => {
      if (oldOutcome === 'resolve') resolveA(true); else rejectA(new Error('old request failed'));
      await pendingA;
    });
    expect(mockStore.setCameraQuality).not.toHaveBeenCalledWith('blank', 'hd');
    expect(mockStore.setCameraQuality).not.toHaveBeenCalledWith('blank', 'sd');
    expect(mockLease.stop).toHaveBeenCalledTimes(stopCount);
    await act(async () => { resolveB(true); await pendingB; });
    expect(mockStore.setCameraQuality).toHaveBeenCalledWith('blank', 'hd');
    expect(mockLease.stop).toHaveBeenCalledTimes(stopCount);
  } finally { mockCameras = original; }
});
it('queues lease-loss cleanup after an invalidated pending start and before a later start', async () => {
  const order: string[] = [];
  let releaseRenewal!: () => void;
  let queue: Promise<unknown> = new Promise<void>(resolve => { releaseRenewal = resolve; }).then(() => {
    order.push('renewal-lost');
    mockLeaseLost!({ agentId: 'agent', cameraId: 'blank', reason: 'renew_failed' });
  });
  const enqueue = (fn: () => boolean) => {
    const next = queue.then(fn);
    queue = next.catch(() => false);
    return next;
  };
  let count = 0;
  mockLease.start.mockImplementation(() => enqueue(() => { order.push(++count === 1 ? 'B-start' : 'C-start'); return true; }));
  mockLease.stop.mockImplementation(() => enqueue(() => { order.push('stop'); return true; }));
  await render();
  let pendingB!: Promise<unknown>;
  await act(async () => { pendingB = Promise.resolve(mockQualityCallbacks.get('blank')!('hd')); });
  await act(async () => { releaseRenewal(); await pendingB; });
  expect(mockStore.setCameraQuality).not.toHaveBeenCalledWith('blank', 'hd');
  let pendingC!: Promise<unknown>;
  await act(async () => { pendingC = Promise.resolve(mockQualityCallbacks.get('blank')!('hd')); await pendingC; });
  expect(order).toEqual(['renewal-lost', 'B-start', 'stop', 'C-start']);
  expect(mockStore.setCameraQuality).toHaveBeenCalledWith('blank', 'hd');
});
it('releases a late HD start after the configured scope changes', async () => {
  let finish!: (started: boolean) => void;
  mockLease.start.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'] })));
  let pending!: Promise<unknown>;
  await act(async () => { pending = Promise.resolve(mockQualityCallbacks.get('blank')!('hd')); });
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: [] })));
  await act(async () => { finish(true); await pending; });
  expect(mockLease.stop).toHaveBeenCalledWith('camera_changed', expect.objectContaining({ agentId: 'agent' }));
  expect(mockStore.setCameraQuality).not.toHaveBeenCalledWith('blank', 'hd');
});
it('conceals a configured camera when its current site no longer matches', async () => {
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['ordinary'], requiredSiteId: 'Lobby' })));
  expect(visible('ordinary')).toBe(true);
  await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['ordinary'], requiredSiteId: 'different-site' })));
  expect(visible('ordinary')).toBe(false);
});
it('clears an out-of-configuration fullscreen selection before rendering its camera', async () => {
  Object.assign(mockStore, { fullscreenCameraId: 'ordinary' }); mockStore.setFullscreenCamera.mockClear();
  try {
    await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'] })));
    expect(mockStore.setFullscreenCamera).toHaveBeenCalledWith(null);
    expect(visible('ordinary')).toBe(false); expect(container.textContent).not.toContain('Ordinary site');
  } finally { Object.assign(mockStore, { fullscreenCameraId: null }); }
});
it('uses unavailable labels instead of identifiers for unnamed configured zones', async () => {
  const original = mockCameras; mockLocale = 'en';
  mockCameras = [Object.assign({ ...original[0] }, { zoneId: 'private-zone-id' })];
  mockZones.push({ id: 'private-zone-id', name: '' });
  try {
    await act(async () => root.render(React.createElement<NonNullable<React.ComponentProps<typeof LiveGrid>>>(LiveGrid, { allowedCameraIds: ['blank'] })));
    expect(container.querySelector('[data-testid="blank"]')?.getAttribute('data-zone-label')).toBe('Zone unavailable');
    expect(container.textContent).not.toContain('private-zone-id');
  } finally { mockCameras = original; mockZones.length = 0; }
});
