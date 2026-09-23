import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  ViewerSecurityEventConsumer,
  signViewerSecurityEvent,
  verifyViewerSecurityEvent,
  type StreamEvent,
  type ViewerSecurityEventStream,
} from './viewer-security-event-stream.ts';
import type { ViewerSecurityEvent } from './viewer-session-types.ts';

const SECRET = '0123456789abcdef0123456789abcdef';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function signed(overrides: Partial<ViewerSecurityEvent> = {}): ViewerSecurityEvent {
  const unsigned = {
    eventId: 'event-1',
    type: 'iam.live-reader.principal-authorization-invalidated.v1' as const,
    tenantId: 'tenant-a',
    issuedAt: 1_800_000_000_000,
    authzVersion: 3,
    principalIdHash: `sha256:${hash('user-a')}`,
    reason: 'role_binding_removed',
    ...overrides,
  };
  return { ...unsigned, signature: signViewerSecurityEvent(unsigned, SECRET) };
}

class MemoryStream implements ViewerSecurityEventStream {
  recovered: StreamEvent[] = [];
  fresh: StreamEvent[] = [];
  acknowledged: string[] = [];
  dead: Array<{ id: string; code: string }> = [];
  ensured = 0;

  async ensureGroup() {
    this.ensured += 1;
  }
  async read() {
    return this.fresh;
  }
  async reclaim() {
    return this.recovered;
  }
  async acknowledge(id: string) {
    this.acknowledged.push(id);
  }
  async deadLetter(id: string, code: string) {
    this.dead.push({ id, code });
  }
}

describe('ViewerSecurityEventConsumer', () => {
  it('verifies the exact IAM event vocabulary and rejects tampering', () => {
    const event = signed();
    const { signature, ...unsigned } = event;
    assert.equal(
      signature,
      createHmac('sha256', SECRET).update(JSON.stringify(unsigned), 'utf8').digest('base64url'),
    );
    assert.equal(verifyViewerSecurityEvent(event, SECRET), true);
    assert.equal(verifyViewerSecurityEvent({ ...event, tenantId: 'tenant-b' }, SECRET), false);
    const scoped = signed({ authorizationChange: 'reduction', cameraIds: ['camera-a'] });
    assert.equal(verifyViewerSecurityEvent(scoped, SECRET), true);
    assert.equal(verifyViewerSecurityEvent({ ...scoped, cameraIds: ['camera-b'] }, SECRET), false);
  });

  it('reclaims pending events, deduplicates stream ids, applies, then acknowledges', async () => {
    const stream = new MemoryStream();
    const item = { streamId: '10-0', event: signed() };
    stream.recovered = [item];
    stream.fresh = [item];
    const applied: ViewerSecurityEvent[] = [];
    const health: boolean[] = [];
    const consumer = new ViewerSecurityEventConsumer(
      stream,
      {
        applySecurityEvent: async (event: ViewerSecurityEvent) => applied.push(event),
        setSecurityEventStreamHealthy: (healthy: boolean) => health.push(healthy),
      } as never,
      SECRET,
    );
    await consumer.initialize();
    const result = await consumer.drain();
    assert.deepEqual(health, [true, true]);
    assert.deepEqual(result, { received: 1, applied: 1, rejected: 0 });
    assert.equal(stream.ensured, 1);
    assert.equal(applied.length, 1);
    assert.deepEqual(stream.acknowledged, ['10-0']);
  });

  it('dead-letters and acknowledges an invalid signature without applying it', async () => {
    const stream = new MemoryStream();
    stream.fresh = [{ streamId: '11-0', event: { ...signed(), signature: '00'.repeat(32) } }];
    let applied = 0;
    const consumer = new ViewerSecurityEventConsumer(
      stream,
      { applySecurityEvent: async () => (applied += 1) } as never,
      SECRET,
    );
    assert.deepEqual(await consumer.drain(), { received: 1, applied: 0, rejected: 1 });
    assert.equal(applied, 0);
    assert.deepEqual(stream.dead, [{ id: '11-0', code: 'invalid_event_signature' }]);
    assert.deepEqual(stream.acknowledged, ['11-0']);
  });

  it('does not acknowledge transient termination failure', async () => {
    const stream = new MemoryStream();
    stream.fresh = [{ streamId: '12-0', event: signed() }];
    const health: boolean[] = [];
    const consumer = new ViewerSecurityEventConsumer(
      stream,
      {
        setSecurityEventStreamHealthy: (healthy: boolean) => health.push(healthy),
        applySecurityEvent: async () => {
          throw Object.assign(new Error('control unavailable'), {
            status: 503,
            code: 'control_unavailable',
          });
        },
      } as never,
      SECRET,
    );
    await assert.rejects(consumer.drain(), /control unavailable/);
    assert.deepEqual(health, [false]);
    assert.deepEqual(stream.acknowledged, []);
  });
});

it('keeps security event pending until AI revocation fanout succeeds, including duplicate retries', async () => {
  const stream = new MemoryStream();
  stream.fresh = [{ streamId: '13-0', event: signed() }];
  let fails = true;
  let called = 0;
  const consumer = new ViewerSecurityEventConsumer(
    stream,
    {
      applySecurityEvent: async () => ({ outcome: 'duplicate' }),
      setSecurityEventStreamHealthy: () => {},
    } as never,
    SECRET,
    {
      onAppliedEvent: async () => {
        called++;
        if (fails) throw new Error('ai unavailable');
      },
    },
  );
  await assert.rejects(consumer.drain(), /ai unavailable/);
  assert.deepEqual(stream.acknowledged, []);
  fails = false;
  await consumer.drain();
  assert.deepEqual(stream.acknowledged, ['13-0']);
  assert.equal(called, 2);
});
