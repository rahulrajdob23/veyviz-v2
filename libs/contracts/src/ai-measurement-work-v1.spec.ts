import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { measurementWorkCanonical, MeasurementWorkBindingIdsSchema, CameraMeasurementWorkBindingIdsSchema,
  MeasurementWorkTopologyScopeSchema, CameraMeasurementWorkSnapshotSchema,
  CameraMeasurementWorkSnapshotRequestSchema, CameraMeasurementWorkSnapshotBatchSchema } from './ai-measurement-work-v1';
test('canonical SHA is key-order independent without mutating receipts or bundle order', () => {
  const original = { b: ['a', 'z'], a: { y: 2, x: 1 } };
  const frozen = structuredClone(original);
  const hash = (value: unknown) => createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
  assert.equal(hash(original), hash({ a: { x: 1, y: 2 }, b: ['a', 'z'] }));
  assert.notEqual(hash(original), hash({ a: { x: 1, y: 2 }, b: ['z', 'a'] }));
  assert.deepEqual(original, frozen);
  assert.equal(MeasurementWorkBindingIdsSchema.safeParse(['b', 'a']).success, false);
  assert.equal(MeasurementWorkBindingIdsSchema.safeParse(['a', 'a']).success, false);
});

test('keeps the 128-binding bundle separate from complete 256-binding camera reads', () => {
  const ids = Array.from({ length: 256 }, (_, i) => `binding-${String(i).padStart(3, '0')}`);
  assert.equal(MeasurementWorkBindingIdsSchema.safeParse(ids).success, false);
  assert.equal(CameraMeasurementWorkBindingIdsSchema.safeParse(ids).success, true);
  assert.equal(CameraMeasurementWorkBindingIdsSchema.safeParse([...ids, 'binding-256']).success, false);
  assert.equal(MeasurementWorkTopologyScopeSchema.safeParse({ tenantId: 'tenant', registryId: 'camera', measurementBindingIds: ids }).success, true);
  assert.equal(MeasurementWorkTopologyScopeSchema.safeParse({ tenantId: 'tenant', registryId: 'camera', assignmentId: 'unproved', measurementBindingIds: ids }).success, false);
  assert.equal(MeasurementWorkTopologyScopeSchema.safeParse({ tenantId: 'tenant', registryId: 'camera', measurementBindingIds: [] }).success, false);
  assert.equal(CameraMeasurementWorkSnapshotRequestSchema.safeParse({ tenantId: 'tenant', registryId: 'camera', measurementBindingIds: [] }).success, true);
});

test('accepts readiness authority only for the exact complete active snapshot', () => {
  const fence = { tenantId: 'tenant', registryId: 'camera', assignmentId: 'assignment', measurementBindingIds: ['binding'],
    publisherId: 'publisher', installationRef: 'installation', sessionEpoch: 1, sourceInstanceId: 'source',
    expiresAt: '2027-01-01T00:00:00Z', workGeneration: 2, state: 'active' };
  const authority = { fence, authorityEventId: 'event', calibrationVersion: 3, projectionSeq: 4 };
  const active = { assignmentId: 'assignment', measurementBindingIds: ['binding'], status: 'active', pendingWriterAck: false,
    workGeneration: 2, effectiveAuthorityEventId: 'event', authority };
  const data = { tenantId: 'tenant', registryId: 'camera', measurementBindingIds: ['binding'], calibrationVersion: 3,
    projectionSeq: 4, complete: true, hasRetainedMembership: true, legacyEligible: false, assignments: [active] };
  assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data }).success, true);
  for (const assignments of [[], [active, active], [{ ...active, status: 'unavailable' }],
    [{ ...active, pendingWriterAck: true }], [{ ...active, effectiveAuthorityEventId: 'other' }],
    [{ ...active, authority: { ...authority, projectionSeq: 3 } }],
    [{ ...active, authority: { ...authority, fence: { ...fence, registryId: 'other' } } }]])
    assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data: { ...data, assignments } }).success, false);
  assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data: { ...data, assignments: [
    { assignmentId: null, measurementBindingIds: ['binding'], status: 'missing', pendingWriterAck: false },
  ] } }).success, true);
  assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data: { ...data,
    measurementBindingIds: [], assignments: [] } }).success, true);
});


test('legacy readiness requires explicit owner proof in both single and batch snapshots', () => {
  const data = { tenantId: 'tenant', registryId: 'camera', measurementBindingIds: [],
    calibrationVersion: 1, projectionSeq: 1, complete: true, hasRetainedMembership: false,
    legacyEligible: true, assignments: [] };
  assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data }).success, true);
  assert.equal(CameraMeasurementWorkSnapshotBatchSchema.safeParse({ data: { tenantId: 'tenant', complete: true, snapshots: [data] } }).success, true);
  const { legacyEligible: _proof, ...unproved } = data;
  assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data: unproved }).success, false);
  assert.equal(CameraMeasurementWorkSnapshotBatchSchema.safeParse({ data: { tenantId: 'tenant', complete: true, snapshots: [unproved] } }).success, false);
  assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data: { ...data, hasRetainedMembership: true } }).success, false);
  assert.equal(CameraMeasurementWorkSnapshotSchema.safeParse({ data: { ...data, measurementBindingIds: ['binding'],
    assignments: [{ assignmentId: 'expired-work', measurementBindingIds: ['binding'], status: 'expired', pendingWriterAck: false }] } }).success, false);
});
