import { projectionFixture } from '../services/__fixtures__/measurement-config.fixture';
import type { MeasurementWorkFence, MeasurementWorkReadinessAuthority } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import type { MeasurementStreamAuthorityPorts } from './measurement-stream-authority';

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
  const workClaim = { version: 1 as const, assignmentId: fence.assignmentId, workGeneration: fence.workGeneration,
    installationRef: fence.installationRef, sessionEpoch: fence.sessionEpoch, sourceInstanceId: fence.sourceInstanceId };
  const sourceStreamKey = 'tenant:tenant-a:publisher:redis_worker_a:analytics:measurements:v2';
  const sourceIdentity = { tenantId: 'tenant-a', publisherId: 'broker-worker-a', producerGeneration: 'generation-a',
    sourceStreamKey, sourceMessageId: '1000-0' };
  const route = { tenantId: 'tenant-a', publisherId: 'worker-a', brokerPublisherId: 'broker-worker-a',
    producerGeneration: 'generation-a', sourceStreamKey, credentialRef: 'issued-test-only-redis-credential' };
  const authority: MeasurementWorkReadinessAuthority = { fence, authorityEventId: 'authority-event',
    projectionSeq: 1, calibrationVersion: 1, streamVariant: 'sd' };
  const ports: MeasurementStreamAuthorityPorts = { resolveIssuedRoute: async () => route, resolveCurrentWork: async () => authority };
  const fields = (payload: unknown = { version: 1, frame, workClaim }) => [
    'tenant_id', sourceIdentity.tenantId, 'publisher_id', sourceIdentity.publisherId,
    'publisher_generation', sourceIdentity.producerGeneration, 'source_stream', sourceStreamKey,
    'source_message_id', sourceIdentity.sourceMessageId, 'payload', JSON.stringify(payload),
  ];
  return { projection, frame, fence, workClaim, sourceIdentity, route, authority, ports, fields };
}
