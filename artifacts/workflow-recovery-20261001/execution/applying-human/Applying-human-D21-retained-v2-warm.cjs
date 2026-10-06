'use strict';
// Retained native owner classification. Native values are captured unchanged before assertions.
const assert = require('node:assert/strict'), { firstValueFrom, isObservable } = require('rxjs');
const sorted = rows => [...rows].sort();
function expected() {
  const old = require('./Applying-human-D21-retained-v2-context.cjs').retained();
  return { version: 2, tenantId: old.prior.tenantId, registryId: old.fixture.camera.id, geometryIds: old.fixture.geometryIds, ruleIds: old.fixture.ruleIds, receipt: old.currentApplication.readiness.body, criteria: old.prior.d21Criteria.find(row => row.calibrationVersion === 2).rows.map(row => ({ ruleId: row.ruleId, geometryId: row.geometryId, criteriaRevisionId: row.criteriaRevisionId, criteriaHash: row.criteriaHash })) };
}
function classify(calibration, readiness, criteria, target) {
  assert.equal(target.version, 2); assert(calibration.data.draft && calibration.data.published);
  const publication = calibration.data.published; assert.equal(publication.calibrationVersion, 2); assert.equal(publication.registryId, target.registryId); assert.equal(publication.tenantId, target.tenantId);
  assert.deepEqual(sorted(publication.perimeterPolygons.map(row => row.id)), sorted(target.geometryIds)); assert.deepEqual(sorted(publication.perimeterPolygons.map(row => row.rule.ruleId)), sorted(target.ruleIds));
  assert.deepEqual(sorted(calibration.data.draft.perimeterPolygons.map(row => row.id)), sorted(target.geometryIds));
  assert.equal(readiness.data.publishedCalibrationVersion, 2); assert(Array.isArray(readiness.data.items)); const receipt = readiness.data.latestForPublished;
  assert.equal(receipt.calibrationVersion, 2); assert.equal(receipt.registryId, target.registryId); assert.equal(receipt.tenantId, target.tenantId); assert.equal(receipt.status, 'ready'); assert.equal(receipt.appliedAt, target.receipt.appliedAt); assert.equal(receipt.processorGeneration, target.receipt.processorGeneration); assert.equal(receipt.topologyCursor, target.receipt.topologyCursor);
  assert(Array.isArray(criteria.data)); assert.equal(criteria.data.length, 2);
  for (const input of target.criteria) { const row = criteria.data.find(value => value.ruleId === input.ruleId); assert(row && row.active && row.calibrationVersion === 2); for (const key of ['geometryId', 'criteriaRevisionId', 'criteriaHash']) assert.equal(row[key], input[key]); }
  return { classification: 'retained-published-v2-and-explicit-native-application', publishedVersion: publication.calibrationVersion, registryId: publication.registryId, nativeGeometryIds: publication.perimeterPolygons.map(row => row.id), nativeRuleIds: publication.perimeterPolygons.map(row => row.rule.ruleId), actualCriteriaIds: criteria.data.map(row => ({ ruleId: row.ruleId, criteriaRevisionId: row.criteriaRevisionId, criteriaHash: row.criteriaHash })), actualApplicationReceipt: receipt };
}
async function warm({ app, load, fixture }) {
  const user = { sub: fixture.sub, principalType: 'user', roles: [fixture.signedRole], tenantId: fixture.tenantId }, request = { user, headers: {}, ip: '127.0.0.1' }, rows = value => Array.isArray(value) ? value : value?.items ?? value?.data, evidence = { genuineHumanApiProof: false, actualHttpRequestPerformed: false, unchangedNativeResults: {} };
  try {
    const access = await app.get(load('api/iam/iam.controller').IamController).currentAccess(fixture.tenantId, request); evidence.unchangedNativeResults.access = access; assert(access.permissions.includes('topology.polygons.write')); assert(access.permissions.includes('camera.streams.read')); assert(Array.isArray(access.scopedPermissions));
    const registry = rows(await app.get(load('api/cameras/cameras.service').CamerasService).registry(fixture.tenantId, user, '127.0.0.1')); evidence.unchangedNativeResults.registry = registry; assert(registry.some(camera => camera.id === fixture.registryId));
    const live = await app.get(load('api/live/live.service').LiveService).listCameras(fixture.tenantId, user, '127.0.0.1'); evidence.unchangedNativeResults.live = live; assert(Array.isArray(live)); assert(live.some(camera => camera.registryId === fixture.registryId || camera.id === fixture.registryId));
    const types = await app.get(load('api/alert-types/alert-types.controller').AlertTypesController).list(fixture.tenantId); evidence.unchangedNativeResults.types = types; assert(Array.isArray(types));
    const calibration = await app.get(load('api/topology/camera-calibrations.service').CameraCalibrationsService).get(fixture.tenantId, fixture.registryId); evidence.unchangedNativeResults.calibration = calibration;
    const readiness = await app.get(load('api/topology/camera-calibration-readiness.service').CameraCalibrationReadinessService).get(fixture.tenantId, fixture.registryId); evidence.unchangedNativeResults.readiness = readiness;
    const criteria = await app.get(load('api/topology/ai-rule-criteria.service').AiRuleCriteriaService).activeForCalibration(fixture.tenantId, fixture.registryId, 2); evidence.unchangedNativeResults.criteria = criteria;
    const classification = classify(calibration, readiness, criteria, fixture.retainedV2Expected);
    const pending = app.get(load('api/polygons/polygons.service').PolygonsService).list(fixture.tenantId, fixture.cameraId); assert(isObservable(pending)); const polygons = await firstValueFrom(pending); evidence.unchangedNativeResults.polygons = polygons; assert(Array.isArray(polygons));
    return { ...evidence, ...classification, cameraRegistryIds: registry.map(camera => camera.id), liveCameraIds: live.map(camera => ({ id: camera.id, registryId: camera.registryId, cameraId: camera.cameraId })), taxonomyCount: types.length, polygonsCount: polygons.length, nativePolygonsObservable: true };
  } catch (error) { error.evidence = evidence; throw error; }
}
module.exports = { warm, classify, expected, genuineHttp: require('./Applying-human-D21-observable-warm.cjs').genuineHttp };
