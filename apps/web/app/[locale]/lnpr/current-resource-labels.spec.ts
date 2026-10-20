import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { createCurrentLprResourceResolver } from './current-resource-labels';

type Inventory = Parameters<typeof createCurrentLprResourceResolver>[0];
type Camera = Inventory['cameras'][number];
const camera = (patch: Partial<Camera> = {}): Camera => ({
  id: 'registry-lpr', cameraId: 'replay-lpr', agentId: 'floor-a', site: 'site-a', tenantId: 'tenant-a',
  name: 'TEST REPLAY - License Plate Gate', zoneId: 'zone-a', permitted: true, rtspUrl: '', streamStatus: 'up',
  ...patch,
});
const inventory = (patch: Partial<Inventory> = {}): Inventory => ({
  cameras: [camera()],
  agents: [{ id: 'floor-a', siteId: 'site-a', name: 'Replay Lab', status: 'online', lastSeen: '', version: '' }],
  zones: [{ id: 'zone-a', floorId: 'floor-a', name: 'Parking and Vehicle Area' }],
  camerasCurrent: true, agentsCurrent: true, zonesCurrent: true, tenantId: 'tenant-a', locale: 'en',
  ...patch,
});

it('replaces retained visit names with current registry names without changing event references', () => {
  const visit = { cameraId: 'registry-lpr', agentId: 'floor-a', siteId: 'site-a', cameraName: 'replay-lpr', zoneId: 'n100-edge-parking-and-vehicle-area', zoneName: 'n100-edge-parking-and-vehicle-area', aiRuleGeometryId: 'drawing-area', testReplay: true };
  const projected = { ...visit, ...createCurrentLprResourceResolver(inventory())(visit) };
  expect(projected.cameraName).toBe('TEST REPLAY - License Plate Gate');
  expect(projected.zoneName).toBe('Parking and Vehicle Area');
  expect(projected.floorName).toBe('Replay Lab');
  expect(projected.cameraId).toBe(visit.cameraId);
  expect(projected.zoneId).toBe(visit.zoneId);
  expect(projected.aiRuleGeometryId).toBe('drawing-area');
  expect(isTestReplay(projected)).toBe(true);
});

it('prefers the stable registry ID over another camera using the same local code', () => {
  const resolve = createCurrentLprResourceResolver(inventory({ cameras: [camera(), camera({ id: 'other', cameraId: 'registry-lpr', name: 'Other gate' })] }));
  expect(resolve({ cameraId: 'registry-lpr', agentId: 'floor-a', siteId: 'site-a' }).cameraName).toBe('TEST REPLAY - License Plate Gate');
});

it('uses a legacy code only when unique within the matching floor and site', () => {
  const cameras = [camera(), camera({ id: 'other', agentId: 'floor-b', name: 'Other floor gate' })];
  const resolve = createCurrentLprResourceResolver(inventory({ cameras }));
  expect(resolve({ cameraId: 'replay-lpr', agentId: 'floor-a', siteId: 'site-a' }).cameraName).toBe('TEST REPLAY - License Plate Gate');
  expect(resolve({ cameraId: 'replay-lpr' }).cameraName).toBe('Camera name unavailable');
  expect(resolve({ cameraId: 'replay-lpr', agentId: 'wrong-floor' }).isCameraRegistered).toBe(false);
  expect(resolve({ cameraId: 'replay-lpr', agentId: 'floor-a', siteId: 'wrong-site' }).isCameraRegistered).toBe(false);
  const ambiguous = createCurrentLprResourceResolver(inventory({ cameras: [camera(), camera({ id: 'duplicate' })] }));
  expect(ambiguous({ cameraId: 'replay-lpr', agentId: 'floor-a', siteId: 'site-a' }).cameraName).toBe('Camera name unavailable');
});

it('does not fall through a denied stable ID or use another tenant inventory', () => {
  const denied = createCurrentLprResourceResolver(inventory({ cameras: [camera({ permitted: false }), camera({ id: 'other', cameraId: 'registry-lpr' })] }));
  expect(denied({ cameraId: 'registry-lpr', agentId: 'floor-a' }).isCameraRegistered).toBe(false);
  expect(createCurrentLprResourceResolver(inventory({ cameras: [camera({ tenantId: 'other-tenant' })] }))({ cameraId: 'registry-lpr' }).isCameraRegistered).toBe(false);
  expect(createCurrentLprResourceResolver(inventory())({ cameraId: 'registry-lpr', tenantId: 'other-tenant' }).isCameraRegistered).toBe(false);
});

it('keeps missing, stale and unavailable inventory names truthful', () => {
  const ref = { cameraId: 'registry-lpr', agentId: 'floor-a' };
  expect(createCurrentLprResourceResolver(inventory({ camerasCurrent: false }))(ref)).toMatchObject({ cameraName: 'Camera name unavailable', zoneName: 'Zone name unavailable', floorName: 'Floor name unavailable' });
  expect(createCurrentLprResourceResolver(inventory({ agentsCurrent: false, zonesCurrent: false }))(ref)).toMatchObject({ cameraName: 'TEST REPLAY - License Plate Gate', zoneName: 'Zone name unavailable', floorName: 'Floor name unavailable' });
  expect(createCurrentLprResourceResolver(inventory({ cameras: [] }))(ref).cameraName).toBe('Camera name unavailable');
});

it('does not treat a drawn area or a zone on another floor as the camera inventory zone', () => {
  const ref = { cameraId: 'registry-lpr', agentId: 'floor-a', zoneId: 'zone-a', aiRuleGeometryId: 'zone-a' };
  expect(createCurrentLprResourceResolver(inventory({ cameras: [camera({ zoneId: undefined })] }))(ref).zoneName).toBe('Zone name unavailable');
  expect(createCurrentLprResourceResolver(inventory({ zones: [{ id: 'zone-a', floorId: 'floor-b', name: 'Wrong floor zone' }] }))(ref).zoneName).toBe('Zone name unavailable');
});

it('preserves an exact configured code-like name and never derives replay context from it', () => {
  const labels = createCurrentLprResourceResolver(inventory({ cameras: [camera({ name: '  replay-lpr  ' })] }))({ cameraId: 'registry-lpr' });
  expect(labels.cameraName).toBe('  replay-lpr  ');
  expect(isTestReplay(labels)).toBe(false);
  expect(isTestReplay(createCurrentLprResourceResolver(inventory())({ cameraId: 'registry-lpr' }))).toBe(false);
});
