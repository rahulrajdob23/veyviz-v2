'use strict';
// Local test consumer state; Hub DTOs and replies remain authoritative.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { CameraCalibrationSchema, AiRuleCriteriaSchema } = require('@veyviz/shared');
const { CameraCalibrationCompiledSchema } = require('@veyviz/shared/dist/domain/camera-calibration');
const clone = value => JSON.parse(JSON.stringify(value));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const collections = { site: 'sites', zone: 'zones', camera: 'cameras', cameraCalibration: 'cameraCalibrations', aiRuleCriteria: 'aiRuleCriteria' };
const id = (kind, value) => kind === 'aiRuleCriteria' ? value.criteriaRevisionId : value.id;
function cursor(value) { assert.equal(typeof value, 'string'); assert(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)), 'invalid_cursor'); return value; }
function entity(kind, value) {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'invalid_entity');
  assert(typeof id(kind, value) === 'string' && id(kind, value).length, 'invalid_entity_id');
  if (kind === 'cameraCalibration') {
    assert.equal(value.schemaVersion, '1', 'unsupported_calibration_version');
    (value.measurementConfigProjection ? CameraCalibrationCompiledSchema : CameraCalibrationSchema).parse(value); assert.equal(value.status, 'published');
  } else if (kind === 'aiRuleCriteria') AiRuleCriteriaSchema.parse(value);
  else for (const field of kind === 'camera' ? ['cameraId', 'agentId', 'siteId', 'name'] : kind === 'zone' ? ['floorId', 'name'] : ['name']) assert(typeof value[field] === 'string' && value[field].length, 'invalid_' + field);
  return clone(value);
}
function validateGraph(active, tenantId, requireCompiled = false) {
  const cameras = new Map(active.cameras.map(value => [value.id, value]));
  const calibrations = new Map();
  for (const calibration of active.cameraCalibrations) {
    assert.equal(calibration.tenantId, tenantId, 'foreign_calibration');
    assert(cameras.has(calibration.registryId), 'missing_calibration_camera');
    assert(!calibrations.has(calibration.registryId), 'duplicate_active_calibration');
    calibrations.set(calibration.registryId, calibration);
    if (requireCompiled && calibration.drawingRuleSet) assert(calibration.measurementConfigProjection, 'missing_compiled_configuration');
    const projection=calibration.measurementConfigProjection;
    if (projection) {
      CameraCalibrationCompiledSchema.parse(calibration);
      const geometry=new Map(projection.geometries.map(value=>[value.geometryRevisionId,value]));
      const bindings=new Map(projection.bindings.map(value=>[value.measurementBindingId,value]));
      assert.equal(geometry.size,projection.geometries.length,'duplicate_compiled_geometry');
      assert.equal(bindings.size,projection.bindings.length,'duplicate_compiled_binding');
      assert.equal(new Set(projection.rules.map(value=>value.ruleId)).size,projection.rules.length,'duplicate_compiled_rule');
      assert.deepEqual(Object.keys(projection.geometryRevisionIdByMeasurementBindingId).sort(),[...bindings.keys()].sort(),'partial_binding_map');
      assert.deepEqual(Object.keys(projection.geometryRevisionIdByRuleId).sort(),projection.rules.map(value=>value.ruleId).sort(),'partial_rule_map');
      for (const value of [...projection.geometries,...projection.bindings,...projection.rules]) {
        for (const key of ['tenantId','registryId','cameraId','calibrationVersion']) assert.equal(value[key],projection[key],'foreign_compiled_scope');
        if (Object.hasOwn(value,'siteId')) assert.equal(value.siteId,projection.siteId,'foreign_compiled_site');
      }
      for (const [values,map] of [[projection.bindings,projection.geometryRevisionIdByMeasurementBindingId],[projection.rules,projection.geometryRevisionIdByRuleId]])
        for (const value of values) {
          const g=geometry.get(map[value.measurementBindingId??value.ruleId]);
          assert(g&&g.geometryId===value.geometryId,'dangling_compiled_geometry');
          if (value.measurementBindingIds) {
            assert.equal(value.active,true,'inactive_compiled_rule');
            for (const bindingId of value.measurementBindingIds) assert(bindings.has(bindingId)&&bindings.get(bindingId).geometryId===value.geometryId,'dangling_compiled_binding');
          }
        }
    }
  }
  for (const criteria of active.aiRuleCriteria) {
    assert.equal(criteria.tenantId, tenantId, 'foreign_criteria');
    const calibration = calibrations.get(criteria.registryId);
    assert(calibration && calibration.calibrationVersion === criteria.calibrationVersion, 'partial_revision');
    assert([...calibration.entranceLines, ...calibration.perimeterPolygons, ...calibration.ignoreRegions].some(value => value.id === criteria.geometryId), 'dangling_criteria_geometry');
  }
}
class ActiveConfig {
  constructor(filename, tenantId, calibrationVersions = ['1'], requireCompiled = false) {
    this.requireCompiled = requireCompiled;
    this.filename = filename; this.tenantId = tenantId; this.calibrationVersions = calibrationVersions;
    this.state = fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : {
      tenantId, receivedCursor: '0', appliedCursor: '0', appliedRevision: null,
      active: Object.fromEntries(Object.values(collections).map(key => [key, []])), diagnostics: [],
      contactedAt: null, receivedAt: null, appliedAt: null,
    };
    assert.equal(this.state.tenantId, tenantId); cursor(this.state.receivedCursor); cursor(this.state.appliedCursor);
    validateGraph(this.state.active, tenantId);
    if (this.state.appliedRevision) assert.equal(this.state.appliedRevision, hash(this.state.active), 'checkpoint_config_hash_mismatch');
  }
  canReportApplied() {
    try { validateGraph(this.state.active, this.tenantId, this.requireCompiled); return Boolean(this.state.appliedRevision); }
    catch { return false; }
  }
  persist(next) {
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    const temporary = this.filename + '.' + randomUUID() + '.pending';
    const fd = fs.openSync(temporary, 'wx');
    try { fs.writeFileSync(fd, JSON.stringify(next)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.renameSync(temporary, this.filename); } catch (error) { fs.unlinkSync(temporary); throw error; }
    this.state = next;
  }
  receive(data, snapshot = false) {
    const nextCursor = cursor(data.nextCursor), at = new Date().toISOString();
    if (!snapshot) assert(Number(nextCursor) >= Number(this.state.receivedCursor), 'stale_delivery');
    const next = clone(this.state); next.contactedAt = at; next.receivedAt = at; next.receivedCursor = nextCursor;
    try {
      let active = snapshot ? Object.fromEntries(Object.values(collections).map(key => [key, []])) : clone(next.active);
      const eventIds = [];
      if (snapshot) {
        for (const [kind, key] of Object.entries(collections)) {
          assert(Array.isArray(data[key] ?? (kind === 'aiRuleCriteria' ? [] : undefined)), 'missing_snapshot_' + key);
          const values = (data[key] ?? []).map(value => { if (kind === 'cameraCalibration') assert(this.calibrationVersions.includes(value.schemaVersion), 'unsupported_worker_calibration_version'); return entity(kind, value); });
          assert.equal(new Set(values.map(value => id(kind, value))).size, values.length, 'duplicate_snapshot_id'); active[key] = values;
        }
      } else {
        assert(Array.isArray(data.changes), 'missing_changes');
        if (!data.changes.length) {
          next.diagnostics = [...next.diagnostics, { status: 'received', cursor: nextCursor, at }].slice(-64);
          this.persist(next); return { status: 'received', cursor: nextCursor, revision: next.appliedRevision };
        }
        let previous = Number(this.state.receivedCursor);
        for (const change of data.changes) {
          assert.equal(change.schemaVersion, 1, 'unsupported_event_version');
          const current = Number(cursor(change.cursor)); assert(current > previous && current <= Number(nextCursor), 'unordered_change'); previous = current;
          assert(typeof change.eventId === 'string' && change.eventId.length && !eventIds.includes(change.eventId), 'duplicate_event'); eventIds.push(change.eventId);
          assert(collections[change.entityType], 'unsupported_entity');
          const kind = change.entityType, key = collections[kind];
          if (change.type === 'topology.' + kind + '.delete') {
            assert.equal(change.tombstone?.id, change.entityId, 'invalid_tombstone');
            active[key] = active[key].filter(value => id(kind, value) !== change.entityId);
          } else {
            assert.equal(change.type, 'topology.' + kind + '.upsert', 'invalid_change_type');
            if (kind === 'cameraCalibration') assert(this.calibrationVersions.includes(change.payload?.schemaVersion), 'unsupported_worker_calibration_version');
            const value = entity(kind, change.payload); assert.equal(id(kind, value), change.entityId, 'entity_id_mismatch');
            active[key] = active[key].filter(previous => id(kind, previous) !== change.entityId && !(kind === 'cameraCalibration' && previous.registryId === value.registryId));
            active[key].push(value);
          }
        }
        if (data.changes.length) assert.equal(data.changes.at(-1).cursor, nextCursor, 'incomplete_page_cursor');
      }
      validateGraph(active, this.tenantId, this.requireCompiled);
      next.active = active; next.appliedCursor = nextCursor; next.appliedRevision = hash(active); next.appliedAt = at;
      next.diagnostics = [...next.diagnostics, { status: 'applied', cursor: nextCursor, eventIds, at }].slice(-64);
      next.outcome = { status: 'applied', cursor: nextCursor, revision: next.appliedRevision };
      this.persist(next); return clone(next.outcome);
    } catch (error) {
      const reason = error.code === 'ERR_ASSERTION' ? String(error.message).split('\n')[0] : error.name;
      next.diagnostics = [...next.diagnostics, { status: 'rejected', cursor: nextCursor, reason, at }].slice(-64);
      next.outcome = { status: 'rejected', cursor: nextCursor, revision: hash(data), reason };
      this.persist(next); return clone(next.outcome);
    }
  }
}
module.exports = { ActiveConfig, hash };
