import { projectionFixture } from '../services/__fixtures__/measurement-config.fixture';
import type { MeasurementWorkFence } from '@veyviz/contracts/dist/ai-measurement-work-v1';

export function transportFixture(registryId: string, eventId = 'frame-1') {
  const source = projectionFixture();
  const projection = { ...source, registryId,
    geometries: source.geometries.map(row => ({ ...row, registryId })),
    bindings: source.bindings.map(row => ({ ...row, registryId })), rules: source.rules.map(row => ({ ...row, registryId })) };
  const binding = projection.bindings.find(row => row.measurementBindingId === 'queue')!;
  const now = new Date().toISOString();
  const frame = { schemaVersion: 2, eventId, sourceInstanceId: 'source-worker-a', sequence: 1,
    occurredAt: now, emittedAt: now, registryId, calibrationVersion: 1, projectionSeq: 1, deliveryMode: 'live',
    ruleTargets: [], observations: [{ geometryId: binding.geometryId, measurementBindingId: binding.measurementBindingId,
      bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash, objectClass: binding.objectClass,
      measurementKind: 'queue_depth', queueDepth: 12 }] };
  const fence: MeasurementWorkFence = { tenantId: 'tenant-a', registryId, assignmentId: 'queue-assignment',
    measurementBindingIds: ['queue'], publisherId: 'worker-a', installationRef: 'installation-a', sessionEpoch: 1,
    sourceInstanceId: frame.sourceInstanceId, expiresAt: new Date(Date.now() + 60_000).toISOString(), workGeneration: 1, state: 'active' };
  return { projection, frame, fence };
}
