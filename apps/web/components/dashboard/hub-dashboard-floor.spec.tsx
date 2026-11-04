/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildFloors, buildUnassignedCameras, CameraInventoryList, FloorMap, UnassignedCameraSection } from './hub-dashboard';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('@/i18n/navigation', () => ({ Link: () => null }));
jest.mock('@/components/live/sd-playback-surface', () => () => null);
jest.mock('next/dynamic', () => () => () => null);
let mockLocale = 'en';
jest.mock('next-intl', () => ({
  useLocale: () => mockLocale,
  useTranslations: () => (key: string) => key,
}));
jest.mock('next/image', () => ({ __esModule: true, default: () => null }));

describe('dashboard schematic floor', () => {
  afterEach(() => { mockLocale = 'en'; });
  it('lists an authorized camera whose connector is missing without inventing a floor or position', () => {
    const allowed = [
      { id: 'camera-a', cameraId: 'camera-a', site: 'site-a', agentId: 'missing-agent', name: 'East entrance', streamStatus: 'up' },
      { id: 'camera-b', cameraId: 'camera-b', site: 'site-b', agentId: 'missing-agent', name: 'Other site', streamStatus: 'up' },
      { id: 'camera-c', cameraId: 'camera-c', site: 'site-a', agentId: 'known-agent', name: 'Known connector', streamStatus: 'up' },
    ];
    // The connector is present in the authorized response, even if a site filter hides it in the carousel.
    const zone = buildUnassignedCameras([{ id: 'known-agent', siteId: 'site-b' }] as never, allowed as never, 'site-a', 'en', true);
    expect(zone).toEqual({ registered: false, cameras: [{ id: 'camera-a', name: 'East entrance', status: 'green' }] });
    const list = renderToStaticMarkup(<CameraInventoryList zone={zone} heading="Cameras without a known connector" onSelectCamera={() => {}} selectedCameraId={null} canManageInventory={false} registerZoneHref={'/inventory' as never} />);
    expect(list).toContain('East entrance');
    expect(list).toContain('Location and calibration unavailable');
    expect(list).not.toContain('Other site');
    expect(list).not.toContain('Known connector');
    expect(list).not.toContain('missing-agent');
    expect(zone).not.toHaveProperty('bounds');
    expect(zone?.cameras[0]).not.toHaveProperty('x');
    expect(zone?.cameras[0]).not.toHaveProperty('y');
    expect(buildUnassignedCameras([], allowed as never, null, 'en', true)).toBeNull();
    expect(buildUnassignedCameras([], allowed as never, 'site-a', 'en', false)).toBeNull();
  });

  it('does not reconstruct an inventory camera omitted by the authorized source', () => {
    const source = [{ id: 'allowed', cameraId: 'allowed', site: 'site-a', agentId: '', name: 'Allowed' }];
    const zone = buildUnassignedCameras([], source as never, 'site-a', 'en', true);
    expect(zone?.cameras.map(camera => camera.id)).toEqual(['allowed']);
    const afterRevocation = buildUnassignedCameras([], [], 'site-a', 'en', true);
    expect(afterRevocation).toBeNull();
  });

  it('hides unassigned cameras during a source outage and restores them after a current read', () => {
    const props = {
      agents: [] as never,
      cameras: [{ id: 'camera-a', cameraId: 'camera-a', site: 'site-a', agentId: '', name: 'East entrance' }] as never,
      siteId: 'site-a', locale: 'en', selectedCameraId: null,
      onSelectCamera: () => {}, registerZoneHref: '/inventory' as never,
    };
    expect(renderToStaticMarkup(<UnassignedCameraSection {...props} sourcesCurrent={false} />)).toBe('');
    const recovered = renderToStaticMarkup(<UnassignedCameraSection {...props} sourcesCurrent={true} />);
    expect(recovered).toContain('East entrance');
    expect(recovered).toContain('Unassigned location');
    expect(renderToStaticMarkup(<UnassignedCameraSection {...props} sourcesCurrent={false} />)).toBe('');
  });

  it('opens the selected unassigned camera and removes it when scoped inventory is revoked', async () => {
    const previous = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    const select = jest.fn();
    const zone = buildUnassignedCameras([], [{ id: 'camera-a', cameraId: 'camera-a', site: 'site-a', agentId: '', name: 'East entrance' }] as never, 'site-a', 'en', true);
    try {
      await act(async () => root.render(<CameraInventoryList zone={zone} heading="Unassigned" onSelectCamera={select} selectedCameraId={null} canManageInventory={false} registerZoneHref={'/inventory' as never} />));
      const button = host.querySelector<HTMLButtonElement>('[data-testid="zone-camera-camera-a"]');
      expect(button).not.toBeNull();
      await act(async () => button?.click());
      expect(select).toHaveBeenCalledWith('camera-a');
      const revoked = buildUnassignedCameras([], [], 'site-a', 'en', true);
      await act(async () => root.render(<CameraInventoryList zone={revoked} heading="Unassigned" onSelectCamera={select} selectedCameraId={null} canManageInventory={false} registerZoneHref={'/inventory' as never} />));
      expect(host.querySelector('[data-testid="zone-camera-camera-a"]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      if (previous === undefined) delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
      else (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previous;
    }
  });
  it('shows an authorized unmapped camera by name without presenting a fabricated position', () => {
    const floors = buildFloors(
      [{ id: 'floor-private', name: 'First floor' }] as never,
      [{ id: 'camera-private', cameraId: 'camera-private', agentId: 'floor-private', zoneId: 'zone-private', name: 'East entrance', streamStatus: 'up' }] as never,
      [], 'en',
    );
    const floor = floors[0];
    const zone = floor.zones[0];
    const list = renderToStaticMarkup(<CameraInventoryList zone={zone} onSelectCamera={() => {}} selectedCameraId={null} canManageInventory={false} registerZoneHref={'/inventory' as never} />);
    const map = renderToStaticMarkup(<FloorMap floor={floor} activeCameraId={null} activeZoneId={null} onCameraClick={() => {}} canManageInventory={false} registerZoneHref={'/inventory' as never} />);
    expect(list).toContain('East entrance');
    expect(list).toContain('Location and calibration unavailable');
    expect(list).not.toContain('zone-private');
    expect(map).toContain('Schematic only; positions are not calibrated or approved.');
    expect(map).not.toContain('East entrance');
    expect(zone.name).toBe('Unmapped location');
  });

  it('renders a named registered camera marker and an Arabic schematic warning', () => {
    mockLocale = 'ar';
    const floor = buildFloors(
      [{ id: 'f', name: 'First floor' }] as never,
      [{ id: 'camera-private', cameraId: 'camera-private', agentId: 'f', zoneId: 'z', name: 'East entrance', streamStatus: 'up' }] as never,
      [{ id: 'z', floorId: 'f', name: 'Lobby', bounds: { x: 0, y: 0, width: 1, height: 1 } }] as never, 'ar',
    )[0];
    const map = renderToStaticMarkup(<FloorMap floor={floor} activeCameraId={null} activeZoneId={null} onCameraClick={() => {}} canManageInventory={false} registerZoneHref={'/inventory' as never} />);
    expect(map).toContain('aria-label="East entrance"');
    expect(map).toContain('مخطط توضيحي فقط؛ المواضع غير معايرة أو معتمدة.');
  });

  it('does not use a camera or zone identifier as an unnamed display label', () => {
    const floor = buildFloors(
      [{ id: 'f', name: 'First floor' }] as never,
      [{ id: 'camera-private', cameraId: 'camera-private', agentId: 'f', zoneId: 'zone-private', name: 'camera-private' }] as never,
      [{ id: 'zone-private', floorId: 'f', name: 'zone-private', bounds: { x: 0, y: 0, width: 1, height: 1 } }] as never,
      'en',
    )[0];
    expect(floor.zones[0].name).toBe('Unnamed zone');
    expect(floor.zones[0].cameras[0].name).toBe('Unnamed camera');
  });
});
