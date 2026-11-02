import { projectionFixture } from './__fixtures__/measurement-config.fixture';
import { validateMeasurementProjection } from './measurement-config-projection.service';
import { materialHistoryBoundary } from './measurement-v2-history-boundary';

const p = validateMeasurementProjection('tenant-a', projectionFixture()), binding = p.bindings[0];
const observation = (value: number) => ({ geometryId: binding.geometryId, measurementBindingId: binding.measurementBindingId,
  bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash, objectClass: 'person' as const,
  measurementKind: 'queue_depth' as const, queueDepth: value });
const before = (value: number) => ({ observation: observation(value), calibrationVersion: 1, bindingRevisionId: binding.bindingRevisionId,
  bindingHash: binding.bindingHash, publisherId: 'worker-a', sourceInstanceId: 'source-a', occurredAt: 0 });
const after = (value: number) => ({ observation: observation(value), binding, calibrationVersion: 1, publisherId: 'worker-a',
  sourceInstanceId: 'source-a', occurredAt: 1000, discontinuous: false });
it('retains first zero, return from zero, and exact threshold boundary without storing every unchanged positive gauge', () => {
  expect(materialHistoryBoundary(before(12), after(0), p.rules)).toBe(true);
  expect(materialHistoryBoundary(before(0), after(12), p.rules)).toBe(true);
  expect(materialHistoryBoundary(before(9), after(10), p.rules)).toBe(true);
  expect(materialHistoryBoundary(before(10), after(9), p.rules)).toBe(true);
  expect(materialHistoryBoundary(before(12), after(13), p.rules)).toBe(false);
  expect(materialHistoryBoundary(before(0), after(0), p.rules)).toBe(false);
});
it('retains source/revision/gap boundaries and malformed old evidence cannot turn a real new zero into missing data', () => {
  expect(materialHistoryBoundary(before(12), { ...after(12), sourceInstanceId: 'restarted-source' }, p.rules)).toBe(true);
  expect(materialHistoryBoundary(before(12), { ...after(12), discontinuous: true }, p.rules)).toBe(true);
  expect(materialHistoryBoundary({ ...before(12), bindingHash: 'old' }, after(12), p.rules)).toBe(true);
  expect(materialHistoryBoundary({ ...before(12), observation: { measurementKind: 'line_crossing' } }, after(0), p.rules)).toBe(true);
});
