import { MEASUREMENT_V2_REDIS_STREAM } from '@veyviz/shared/dist/domain/redis-publisher';
import { RedisPublisherBridge, type BridgeDeadLetter, type BridgeForwardedEvent } from './redis-publisher-bridge';

const hash = `sha256:${'a'.repeat(64)}`;
const publisher = { tenantId: 'tenant-a', publisherId: 'broker-a', username: 'redis_a', producerGeneration: 'generation-a',
  status: 'active' as const, keySchema: 'v2' as const, allowedStreams: [MEASUREMENT_V2_REDIS_STREAM] };
const frame = { schemaVersion: 2, eventId: 'business-frame-1', sourceInstanceId: 'source-a', sequence: 1,
  occurredAt: '2026-11-02T00:00:00Z', emittedAt: '2026-11-02T00:00:00Z', registryId: 'camera-a', calibrationVersion: 1,
  projectionSeq: 1, deliveryMode: 'live', ruleTargets: [], observations: [{ geometryId: 'geometry-a', measurementBindingId: 'queue',
    bindingRevisionId: 'revision-a', bindingHash: hash, objectClass: 'person', measurementKind: 'queue_depth', queueDepth: 0 }] };
const envelope = { version: 1, frame, workClaim: { version: 1, assignmentId: 'assignment-a', workGeneration: 1,
  installationRef: 'installation-a', sessionEpoch: 1, sourceInstanceId: 'source-a' } };
const message = (payload: unknown = envelope) => ({ publisherUsername: 'forged-body-user',
  streamKey: `tenant:tenant-a:publisher:redis_a:${MEASUREMENT_V2_REDIS_STREAM}`, messageId: '1000-0', fields: ['payload', JSON.stringify(payload)] });
function harness(enabled: boolean) {
  const forwarded: BridgeForwardedEvent[] = [], rejected: BridgeDeadLetter[] = [];
  const bridge = new RedisPublisherBridge({ publishers: [publisher], acceptMeasurementStream: enabled,
    forward: async event => { forwarded.push(event); }, deadLetter: async entry => { rejected.push(entry); }, onIgnoredPublisherClaim: () => {} });
  return { bridge, forwarded, rejected };
}

it('new stream is default-off, requires explicit capability and v2 ACL route, and preserves optional-body-tenant zero frame', async () => {
  const disabled = harness(false); expect((await disabled.bridge.processMessage(message())).accepted).toBe(false); expect(disabled.forwarded).toEqual([]);
  const h = harness(true); expect((await h.bridge.processMessage(message())).accepted).toBe(true);
  expect(h.forwarded).toEqual([expect.objectContaining({ tenantId: 'tenant-a', publisherId: 'broker-a', producerGeneration: 'generation-a',
    sourceMessageId: '1000-0', fields: message().fields })]);
  expect(JSON.parse(h.forwarded[0].fields[1]).frame).toEqual(frame);
  expect((await h.bridge.processMessage({ ...message(), streamKey: `tenant:tenant-a:${MEASUREMENT_V2_REDIS_STREAM}` })).accepted).toBe(false);
});

it.each(['wrong-tenant', 'nested-unknown', 'duplicate-payload', 'oversized'])('keeps %s out of forwarding and redacts rejection bodies', async kind => {
  const h = harness(true);
  const input = message(kind === 'wrong-tenant' ? { ...envelope, frame: { ...frame, tenantId: 'tenant-b' } } :
    kind === 'nested-unknown' ? { ...envelope, frame: { ...frame, jpeg: 'private-media' } } : envelope);
  if (kind === 'duplicate-payload') input.fields.push('payload', input.fields[1]);
  if (kind === 'oversized') input.fields[1] = 'private-media'.repeat(30_000);
  expect((await h.bridge.processMessage(input)).accepted).toBe(false); expect(h.forwarded).toEqual([]);
  expect(h.rejected).toHaveLength(1); expect(h.rejected[0].fields).toEqual([]);
  expect(h.rejected[0].payloadHash).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(h.rejected)).not.toContain('private-media');
  expect(h.rejected[0].claimedPublisherUsernameUntrusted).toBeUndefined(); expect(h.rejected[0].payloadTenantId).toBeUndefined();
});
