import { alertsCameraMembershipId, buildAlertsCameraMetadataMap, resolveAlertsCameraScope } from './alerts-camera-scope';

const camera = {
  id: 'lenovo-local-cctv-replay-cam-01-R0929',
  cameraId: 'cam-01-R0929', site: 'aluva-ekm', tenantId: 'gated-community', permitted: true,
};
const scope = { tenantId: 'gated-community', siteId: 'aluva-ekm', ready: true };

describe('Alerts registered camera request scope', () => {
  it.each(['cam-01-r0929', camera.cameraId, camera.id, camera.id.toLowerCase()])(
    'resolves %s to the exact registered resource ID without mutating the alias', (alias) => {
      expect(resolveAlertsCameraScope(alias, [camera], scope)).toEqual({ available: true, cameraId: camera.id });
      expect(camera.id).toBe('lenovo-local-cctv-replay-cam-01-R0929');
    },
  );
  it('rejects an ambiguous alias even when only one matching camera belongs to the selected site', () => {
    expect(resolveAlertsCameraScope('cam-01-r0929', [camera, {
      ...camera, id: 'another-agent-cam-01-R0929', site: 'another-site',
    }], scope)).toEqual({ available: false });
  });
  it('prefers an exact registered ID over a colliding alias or case-folded canonical ID', () => {
    const collisions = [camera,
      { ...camera, id: 'other-camera', cameraId: camera.id },
      { ...camera, id: camera.id.toUpperCase(), cameraId: 'another-alias' },
    ];
    expect(resolveAlertsCameraScope(camera.id, collisions, scope)).toEqual({ available: true, cameraId: camera.id });
    expect(resolveAlertsCameraScope(camera.id.toLowerCase(), collisions, scope)).toEqual({ available: false });
  });
  it('prefers a unique normalized canonical ID over an alias collision', () => {
    expect(resolveAlertsCameraScope(camera.id.toLowerCase(), [camera,
      { ...camera, id: 'other-camera', cameraId: camera.id },
    ], scope)).toEqual({ available: true, cameraId: camera.id });
  });
  it('does not replace a forbidden exact canonical match with an allowed alias', () => {
    expect(resolveAlertsCameraScope(camera.id, [{ ...camera, permitted: false },
      { ...camera, id: 'other-camera', cameraId: camera.id },
    ], scope)).toEqual({ available: false });
  });
  it.each([false, true])('retains canonical UI metadata regardless of alias insertion order (%s)', (reverse) => {
    const registered = { cameraId: camera.id, alias: camera.cameraId, label: 'Registered camera' };
    const collision = { cameraId: 'other-camera', alias: camera.id.toLowerCase(), label: 'Other camera' };
    const entries = reverse ? [collision, registered] : [registered, collision];
    const map = buildAlertsCameraMetadataMap(entries);
    expect(map.get(camera.id)).toBe(registered);
    expect(map.get(camera.id.toLowerCase())).toBe(registered);
    expect(new Set(map.values()).size).toBe(2);
  });
  it('preserves explicit all for realtime membership after registry resolution', () => {
    const resolved = resolveAlertsCameraScope('all', [camera], scope);
    expect(resolved).toEqual({ available: true });
    expect(alertsCameraMembershipId('all', resolved.cameraId)).toBe('all');
    expect(alertsCameraMembershipId(camera.cameraId, camera.id)).toBe(camera.id.toLowerCase());
  });
  it.each([
    { ...scope, ready: false }, { ...scope, tenantId: null }, { ...scope, tenantId: 'another-tenant' },
    { ...scope, siteId: 'another-site' },
  ])('blocks an unready, unauthenticated or mismatched scope %p', (invalidScope) => {
    expect(resolveAlertsCameraScope(camera.cameraId, [camera], invalidScope)).toEqual({ available: false });
  });
  it('keeps unknown or forbidden cameras unavailable rather than clearing their filter', () => {
    expect(resolveAlertsCameraScope('missing-camera', [camera], scope)).toEqual({ available: false });
    expect(resolveAlertsCameraScope(camera.id, [{ ...camera, permitted: false }], scope)).toEqual({ available: false });
  });
  it('clears the camera constraint only for an explicit all selection', () => {
    expect(resolveAlertsCameraScope('all', [camera], scope)).toEqual({ available: true });
    expect(resolveAlertsCameraScope('all', [], { ...scope, ready: false })).toEqual({ available: true });
    expect(resolveAlertsCameraScope('', [camera], scope)).toEqual({ available: false });
  });
});
