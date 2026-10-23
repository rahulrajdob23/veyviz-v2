'use strict';
// Native scoped dependency reads only. Actual human guard proof starts after genuine code flow.
const assert = require('node:assert/strict');
async function warm({ app, load, fixture }) { const user = { sub: fixture.sub, principalType: 'user', roles: [fixture.signedRole], tenantId: fixture.tenantId }, request = { user, headers: {}, ip: '127.0.0.1' }, rows = value => Array.isArray(value) ? value : value?.items ?? value?.data;
  const access = await app.get(load('api/iam/iam.controller').IamController).currentAccess(fixture.tenantId, request); assert(access.permissions.includes('topology.polygons.write')); assert(access.permissions.includes('camera.streams.read')); assert(Array.isArray(access.scopedPermissions));
  const registry = rows(await app.get(load('api/cameras/cameras.service').CamerasService).registry(fixture.tenantId, user, '127.0.0.1')); assert(registry.some(camera => camera.id === fixture.registryId));
  const live = await app.get(load('api/live/live.service').LiveService).listCameras(fixture.tenantId, user, '127.0.0.1'); assert(Array.isArray(live)); assert(live.some(camera => camera.registryId === fixture.registryId || camera.id === fixture.registryId));
  const types = await app.get(load('api/alert-types/alert-types.controller').AlertTypesController).list(fixture.tenantId); assert(Array.isArray(types));
  const calibration = await app.get(load('api/topology/camera-calibrations.service').CameraCalibrationsService).get(fixture.tenantId, fixture.registryId); assert(calibration.data.draft && calibration.data.published === null); assert.equal(calibration.data.draft.perimeterPolygons.length, 2);
  const readiness = await app.get(load('api/topology/camera-calibration-readiness.service').CameraCalibrationReadinessService).get(fixture.tenantId, fixture.registryId); assert(Array.isArray(readiness.data.items)); assert.equal(readiness.data.items.length, 0);
  const polygons = await app.get(load('api/polygons/polygons.service').PolygonsService).list(fixture.tenantId, fixture.cameraId); assert(Array.isArray(rows(polygons)));
  return { genuineHumanApiProof: false, input: 'actual provisioned scoped human; native dependency read before code flow', cameraRegistryIds: registry.map(camera => camera.id), liveCameraIds: live.map(camera => ({ id: camera.id, registryId: camera.registryId, cameraId: camera.cameraId })), nativeDraftGeometryIds: calibration.data.draft.perimeterPolygons.map(row => row.id), nativeReadinessShape: Object.keys(readiness.data), taxonomyCount: types.length, polygonsCount: rows(polygons).length, effectiveAccess: access };
}
module.exports = { warm };
