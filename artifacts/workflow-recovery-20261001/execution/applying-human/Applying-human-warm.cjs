'use strict';
const assert = require('node:assert/strict');
async function warm({ app, load, RealtimeWsService, fixture }) {
  const user = { sub: fixture.sub, principalType: 'user', roles: [fixture.signedRole], tenantId: fixture.tenantId }, request = { user, headers: {}, ip: '127.0.0.1' }, rows = value => Array.isArray(value) ? value : value?.items ?? value?.data;
  const access = await app.get(load('api/iam/iam.controller').IamController).currentAccess(fixture.tenantId, request); assert(Array.isArray(access.permissions)); assert(Array.isArray(access.scopedPermissions)); assert(access.principalIds.includes(fixture.sub));
  const registry = await app.get(load('api/cameras/cameras.service').CamerasService).registry(fixture.tenantId, user, '127.0.0.1'), cameraRows = rows(registry); assert(cameraRows.some(row => row.id === fixture.registryId));
  const taxonomy = await app.get(load('api/alert-types/alert-types.controller').AlertTypesController).list(fixture.tenantId); assert(Array.isArray(taxonomy)); assert(taxonomy.some(type => type.key === fixture.typeKey), 'native retained taxonomy response');
  const alerts = app.get(load('api/alerts/alerts.service').AlertsService), detail = await alerts.incidentDetail(fixture.incidentId, fixture.tenantId, user, '127.0.0.1'); assert.equal(detail.id, fixture.incidentId); assert.equal(detail.detectionCount, 1); assert(detail.sourceEvents.some(row => row.id === fixture.detectionId));
  const deliveries = await alerts.listDeliveries(fixture.tenantId, { sourceId: fixture.detectionId }, user, '127.0.0.1'); assert(Array.isArray(deliveries.data)); assert.equal(deliveries.data.length, 1); assert.equal(deliveries.data[0].id, fixture.notificationJobId);
  const calibration = await app.get(load('api/topology/camera-calibrations.service').CameraCalibrationsService).get(fixture.tenantId, fixture.registryId); assert(calibration && typeof calibration.data === 'object');
  const readiness = await app.get(load('api/topology/camera-calibration-readiness.service').CameraCalibrationReadinessService).get(fixture.tenantId, fixture.registryId); assert(readiness && Object.prototype.hasOwnProperty.call(readiness, 'data'));
  return { input: 'native provisioned scoped subject; dependency read only, before code flow', genuineHumanApiProof: false, noTicketIssued: true, effectiveAccess: access, cameraIds: cameraRows.map(row => row.id), incidentId: detail.id, detectionIds: detail.sourceEvents.map(row => row.id), jobIds: deliveries.data.map(row => row.id), calibrationShape: Object.keys(calibration.data), readinessShape: Object.keys(readiness), relayRedisStatus: app.get(RealtimeWsService).subscriber.status };
}
module.exports = { warm };
