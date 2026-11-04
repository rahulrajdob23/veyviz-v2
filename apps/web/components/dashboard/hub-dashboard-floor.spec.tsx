import { renderToStaticMarkup } from 'react-dom/server';
import { buildFloors, CameraInventoryList, FloorMap } from './hub-dashboard';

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
