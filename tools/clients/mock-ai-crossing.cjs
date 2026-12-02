'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

function crossingBinding(projection, bindingId) {
  const binding = projection.bindings.find(item => item.enabled && item.measurementBindingId === bindingId &&
    item.measurementKind === 'line_crossing' && item.objectClass === 'person');
  assert(binding, 'PUBLISHED_CROSSING_BINDING_REQUIRED');
  const geometryRevisionId = projection.geometryRevisionIdByMeasurementBindingId[bindingId];
  assert(projection.geometries.some(item => item.geometryRevisionId === geometryRevisionId &&
    item.geometryId === binding.geometryId && item.geometryType === 'line'), 'PUBLISHED_CROSSING_GEOMETRY_REQUIRED');
  assert(!projection.rules.some(rule => rule.active && rule.enabled && rule.measurementBindingIds.includes(bindingId)),
    'ACTIVE_RULE_EFFECT_NOT_AUTHORIZED');
  return { geometryRevisionId, geometryId: binding.geometryId, measurementBindingId: bindingId,
    bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash };
}

function reserveCrossing(outbox, projection, binding, boundaryId, entryDelta, exitDelta, publisherId) {
  return outbox.reserve(sequence => {
    const now = Date.now();
    const observedAt = new Date(now - 1).toISOString();
    const { tenantId, registryId, calibrationVersion, projectionSeq } = projection;
    const body = { contractVersion: 'analytics.crossing-observation.v1', sourceEventId: `laptop-${randomUUID()}`,
      registryId, boundaryId, ...binding, calibrationVersion, projectionSeq, observedAt, entryDelta, exitDelta,
      observationSequence: sequence,
      progress: { processedFrom: observedAt, completeThrough: new Date(now).toISOString(), unknownIntervals: [] } };
    return { version: 1, transport: 'crossing', tenantId, publisherId, items: [JSON.stringify(body)] };
  });
}

async function deliverCrossing(send, payload, projection, publisherId) {
  const batch = JSON.parse(payload);
  assert(batch.version === 1 && batch.transport === 'crossing' && batch.tenantId === projection.tenantId &&
    batch.publisherId === publisherId && batch.items.length === 1, 'PENDING_CROSSING_SCOPE_CHANGED');
  const [bytes] = batch.items;
  const body = JSON.parse(bytes);
  const binding = crossingBinding(projection, body.measurementBindingId);
  assert(body.registryId === projection.registryId && body.calibrationVersion === projection.calibrationVersion &&
    body.projectionSeq === projection.projectionSeq && Object.entries(binding).every(([key, value]) => body[key] === value),
    'PENDING_CROSSING_SCOPE_CHANGED');
  const { data: receipt } = await send('CROSSING_ACCEPTANCE', 'topology/crossing-observations/v1', Buffer.from(bytes));
  assert(receipt?.contractVersion === 'analytics.crossing-observation.receipt.v1' && receipt.status === 'accepted' &&
    ['sourceEventId', 'registryId', 'boundaryId', 'observationSequence', 'observedAt'].every(key => receipt[key] === body[key]) &&
    receipt.completeThrough === body.progress.completeThrough, 'CROSSING_ACCEPTANCE_UNCONFIRMED');
  return { registryId: body.registryId, projectionSeq: body.projectionSeq, eventId: body.sourceEventId, accepted: true };
}

module.exports = { crossingBinding, reserveCrossing, deliverCrossing };
