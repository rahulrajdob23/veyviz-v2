/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { InventoryCamera, WatchlistPerson, ZoneRegistryItem } from '@veyviz/shared';
import { ForensicsWorkspace } from './forensics-workspace';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: (namespace: string) => (key: string, values?: Record<string, unknown>) => {
    const messages = require('../../i18n/messages/en.json');
    const value = `${namespace}.${key}`.split('.').reduce((node, part) => node?.[part], messages);
    return typeof value === 'string' ? value.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? '')) : key;
  },
}));
const mockParams = new URLSearchParams();
jest.mock('next/navigation', () => ({ useSearchParams: () => mockParams }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a> }));
jest.mock('@/components/watchlist/person-face-photo', () => ({ PersonFacePhoto: () => null }));
jest.mock('@/components/alerts/alert-snapshot-image', () => ({ AlertSnapshotImage: () => null }));
const mockSetSite = jest.fn();
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: 'site-a', requestSiteId: 'site-a', hasExplicitSite: true, setSiteId: mockSetSite }) }));

let mockCameras: InventoryCamera[] = [];
let mockZones: ZoneRegistryItem[] = [];
let mockSites: Array<{ id: string; name: string }> = [];
let mockLoading = false;
let mockError: string | null = null;
let mockStale = false;
jest.mock('@/hooks/use-mock-data', () => ({
  useInventoryCameras: () => ({ cameras: mockCameras, loading: mockLoading, error: mockError, stale: mockStale }),
  useZonesRegistry: () => ({ zones: mockZones, loading: mockLoading, error: mockError, stale: mockStale }),
  useSites: () => ({ sites: mockSites, loading: mockLoading, error: mockError, stale: mockStale }),
  useRecordings: () => ({ segments: [], loading: false, error: null }),
}));

const people = [{ id: 'person-a', name: 'Test person', enabled: true, photoCount: 1, riskLevel: 'low' }] as WatchlistPerson[];

describe('English Forensics source context names and request bindings', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const render = async () => {
    await act(async () => root.render(<ForensicsWorkspace people={people} matches={[]} summary={null}
      loading={false} error={null} refetch={() => undefined} canExecuteSearch canManageWatchlist searchFeatureEnabled />));
  };
  const choose = async (id: string, name: string) => {
    await act(async () => host.querySelector(`#${id}`)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    const option = Array.from(document.querySelectorAll('[role="option"]')).find((node) => node.textContent?.includes(name));
    expect(option).toBeDefined();
    await act(async () => option?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  };

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Array.from(mockParams.keys()).forEach((key) => mockParams.delete(key));
    mockParams.set('approvedUrl', 'https://evidence.example/clip.mp4');
    mockParams.set('approvedUrlLabel', 'Original evidence label');
    mockParams.set('personId', 'person-a');
    mockCameras = [
      { id: 'registry-a', cameraId: 'legacy-a', name: '  CAM-Code_01  ', site: 'site-a', zoneId: 'zone-a', floorLabel: 'North floor', permitted: true },
      { id: 'registry-b', cameraId: 'legacy-b', name: '  CAM-Code_01  ', site: 'site-a', zoneId: 'zone-b', floorLabel: 'South floor', permitted: true },
      { id: 'foreign', cameraId: 'foreign', name: 'Foreign camera', site: 'site-b', permitted: true },
      { id: 'denied', cameraId: 'denied', name: 'Denied camera', site: 'site-a', permitted: false },
    ] as InventoryCamera[];
    mockZones = [{ id: 'zone-a', name: '  loading-bay  ', floorId: 'floor-a' }, { id: 'zone-b', name: 'South zone', floorId: 'floor-b' }, { id: 'foreign-zone', name: 'Foreign zone', floorId: 'foreign-floor' }];
    mockSites = [{ id: 'site-a', name: '  Gate-Site  ' }];
    mockLoading = false;
    mockError = null;
    mockStale = false;
    HTMLElement.prototype.scrollIntoView = jest.fn();
    HTMLElement.prototype.hasPointerCapture = jest.fn(() => false);
    HTMLElement.prototype.releasePointerCapture = jest.fn();
    global.fetch = jest.fn().mockRejectedValue(new Error('Submission captured'));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('selects exact authorized configured names with location context and submits their stable IDs', async () => {
    await render();
    await choose('forensics-camera-id', 'South floor');
    expect(host.querySelector('#forensics-camera-id')?.textContent).toContain('  CAM-Code_01  ');
    expect(host.querySelector('#forensics-camera-id')?.textContent).toContain('South floor');
    await choose('forensics-zone-id', '  loading-bay  ');
    expect(host.querySelector('#forensics-zone-id')?.textContent).toContain('  loading-bay  ');
    expect(host.querySelector('#forensics-site-id')?.textContent).toBe('  Gate-Site  ');
    expect(host.textContent).not.toMatch(/Foreign camera|Denied camera|Foreign zone/);
    await act(async () => (host.querySelector('[data-testid="forensics-run-backward-search"]') as HTMLButtonElement).click());
    const [, request] = (global.fetch as jest.Mock).mock.calls[0];
    expect(JSON.parse(request.body)).toEqual({ personIds: ['person-a'], source: {
      type: 'approvedUrl', url: 'https://evidence.example/clip.mp4', label: 'Original evidence label',
      cameraId: 'registry-b', zoneId: 'zone-a', siteId: 'site-a',
    } });
  });

  it.each(['deleted', 'unknown', 'denied', 'out of scope', 'ambiguous alias', 'lookup failure'])('withholds unavailable names and preserves entered source and stable bindings: %s', async (state) => {
    const cameraId = state === 'denied' ? 'denied' : state === 'unknown' ? 'unknown-camera' : state === 'out of scope' ? 'foreign' : 'legacy-a';
    mockParams.set('cameraId', cameraId);
    mockParams.set('zoneId', 'zone-a');
    await render();
    if (state === 'deleted') {
      mockCameras = [];
      mockZones = [];
      mockSites = [];
    } else if (state === 'lookup failure') {
      mockError = 'Read failed';
      mockStale = true;
    } else {
      if (state === 'ambiguous alias') mockCameras = [...mockCameras, { ...mockCameras[0]!, id: 'second-registry', name: 'Ambiguous camera' }];
      mockZones = [];
      mockSites = [];
    }
    await render();
    expect(host.querySelector('#forensics-camera-id')?.textContent).toContain('Camera name unavailable');
    expect(host.querySelector('#forensics-zone-id')?.textContent).toContain('Zone name unavailable');
    expect(host.querySelector('#forensics-site-id')?.textContent).toBe('Site name unavailable');
    await act(async () => (host.querySelector('[data-testid="forensics-source-recording"]') as HTMLButtonElement).click());
    await act(async () => (host.querySelector('[data-testid="forensics-source-approvedUrl"]') as HTMLButtonElement).click());
    expect((host.querySelector('#forensics-approved-url') as HTMLInputElement).value).toBe('https://evidence.example/clip.mp4');
    expect((host.querySelector('#forensics-approved-url-label') as HTMLInputElement).value).toBe('Original evidence label');
    await act(async () => (host.querySelector('[data-testid="forensics-run-backward-search"]') as HTMLButtonElement).click());
    const [, request] = (global.fetch as jest.Mock).mock.calls[0];
    expect(JSON.parse(request.body).source).toEqual({ type: 'approvedUrl', url: 'https://evidence.example/clip.mp4',
      label: 'Original evidence label', cameraId, zoneId: 'zone-a', siteId: 'site-a' });
  });

  it('shows loading and empty catalogs without choosing a replacement camera', async () => {
    mockLoading = true;
    await render();
    expect(host.querySelector('#forensics-camera-id')?.textContent).toContain('Loading names');
    expect(host.querySelector('#forensics-camera-id')?.hasAttribute('disabled')).toBe(true);
    mockLoading = false;
    mockCameras = [];
    mockZones = [];
    await render();
    expect(host.querySelector('#forensics-camera-id')?.textContent).toContain('No cameras available');
    expect(host.querySelector('#forensics-zone-id')?.textContent).toContain('No inventory zones available');
    expect(host.querySelector('[data-testid="forensics-run-backward-search"]')?.hasAttribute('disabled')).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
