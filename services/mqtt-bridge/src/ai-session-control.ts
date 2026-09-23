import { createHash } from 'node:crypto';

type Ack = { sessionId: string; revision: number; appliedExpiry: number };
type Pending = { hash: string; close: boolean; expected: Ack; promise: Promise<Ack>; resolve: (ack: Ack) => void };

/** Correlates authenticated connector ACKs; publication alone never means applied. */
export class AiSessionControl {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly publish: (topic: string, payload: string) => Promise<void>,
    private readonly timeoutMs = 4_000) {}

  async apply(input: Record<string, unknown>): Promise<Ack> {
    const ids = ['tenantId', 'agentId', 'cameraId'].map((name) => String(input[name] ?? ''));
    if (ids.some((id) => !/^[A-Za-z0-9._:-]{1,160}$/.test(id)) ||
        typeof input.token !== 'string' || input.token.length > 16_384) throw new Error('invalid_control');
    const [tenantId, agentId, cameraId] = ids;
    const pieces = input.token.split('.');
    if (pieces.length !== 3) throw new Error('invalid_control');
    const claims = JSON.parse(Buffer.from(pieces[1], 'base64url').toString('utf8'));
    if (claims.tenant !== tenantId || claims.agentId !== agentId || claims.cameraId !== cameraId ||
        claims.ticketKind !== 'lease' || typeof claims.sessionId !== 'string' ||
        !/^[A-Za-z0-9-]{1,128}$/.test(claims.sessionId) ||
        !Number.isSafeInteger(claims.revision) || claims.revision < 1 ||
        !Number.isSafeInteger(claims.leaseExpiresAt)) throw new Error('invalid_control');
    const topic = `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}/ai-sessions`;
    const key = `${topic}/${claims.sessionId}/${claims.revision}`;
    const hash = createHash('sha256').update(input.token).digest('hex');
    const previous = this.pending.get(key);
    if (previous) {
      if (previous.hash !== hash) throw new Error('conflicting_control');
      return previous.promise;
    }
    if (this.pending.size >= 1_000) throw new Error('control_capacity');
    let resolve!: (ack: Ack) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<Ack>((yes, no) => { resolve = yes; reject = no; });
    const expected = { sessionId: claims.sessionId, revision: claims.revision, appliedExpiry: claims.leaseExpiresAt };
    this.pending.set(key, { hash, close: claims.sessionAction === 'close', expected, promise, resolve });
    const timer = setTimeout(() => reject(new Error('connector_ack_timeout')), this.timeoutMs);
    // Attach rejection handling before network publication, which can itself block.
    const result = promise.finally(() => { clearTimeout(timer); this.pending.delete(key); });
    void this.publish(`${topic}/control`, JSON.stringify({ token: input.token }))
      .catch(() => reject(new Error('control_publish_failed')));
    return result;
  }

  acknowledge(topic: string, payload: Buffer, retained: boolean) {
    if (retained || !topic.endsWith('/ai-sessions/ack') || payload.length > 4_096) return;
    try {
      const ack = JSON.parse(payload.toString('utf8'));
      const key = `${topic.slice(0, -4)}/${ack.sessionId}/${ack.revision}`;
      const pending = this.pending.get(key);
      if (pending && !ack.error && (pending.close
        ? Number.isSafeInteger(ack.appliedExpiry) && ack.appliedExpiry <= Math.floor(Date.now() / 1000) + 5
        : ack.appliedExpiry === pending.expected.appliedExpiry)) {
        pending.resolve({ ...pending.expected, appliedExpiry: ack.appliedExpiry });
      }
    } catch { /* Malformed or unrelated telemetry cannot acknowledge authorization. */ }
  }
}
