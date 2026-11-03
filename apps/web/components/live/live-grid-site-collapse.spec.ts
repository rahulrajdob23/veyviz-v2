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
const mockAgents: unknown[] = [];
const mockZones: unknown[] = [];

jest.mock('@/hooks/use-mock-data', () => ({
  useCameras: () => ({ cameras: mockCameras, loading: false, error: null }),
  useAgents: () => ({ agents: mockAgents }), useZonesRegistry: () => ({ zones: mockZones }),
}));
jest.mock('@/store/live-grid', () => ({ useLiveGridStore: (select: (state: unknown) => unknown) => select(mockStore) }));
jest.mock('@/store/filters', () => ({ useFiltersStore: () => 'all' }));
jest.mock('@/hooks/use-resize-observer', () => ({ useResizeObserver: () => ({ ref: jest.fn(), size: { width: 1000, height: 900 } }) }));
jest.mock('@/hooks/use-viewer-hd-lease', () => ({ useViewerHdLease: () => mockLease }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockAuthScope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: null }) }));
jest.mock('@/lib/access-control', () => ({ LIVE_PTZ_ACCESS: [], hasAccess: () => false, isForbiddenErrorMessage: () => false }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
jest.mock('next/navigation', () => ({ useSearchParams: () => null }));
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key === 'unassigned' ? mockLocale === 'ar' ? mockArabicLabel : 'Unassigned' : key }));
jest.mock('@/components/atoms/camera-card', () => ({ CameraCard: ({ camera }: { camera: { id: string; zoneLabel?: string } }) => React.createElement('div', { 'data-testid': camera.id, 'data-zone-label': camera.zoneLabel }) }));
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
  mockLocale = 'ar';
  mockAuthScope = 'tenant-a:staff-a';
  mockPlaybackCallbacks.length = 0;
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
