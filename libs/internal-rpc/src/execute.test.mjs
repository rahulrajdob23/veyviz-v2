import assert from 'node:assert/strict';
import test from 'node:test';

// Runs against the built package, which is what every consumer resolves. `pnpm test` in this
// package builds first, so a source change that does not compile fails here rather than passing
// against a stale dist (the "verify against the wire, not a fixture" rule applied to a library).
import { CircuitBreaker, InternalRpcError, executeInternalRpc } from '../dist/index.js';

const COMMAND = 'tenancy.tenant.list';

function upstream404() {
  return new InternalRpcError('tenant not found', {
    code: 'NOT_FOUND',
    statusCode: 404,
    command: COMMAND,
  });
}

function deadSocket() {
  return new InternalRpcError('connect ECONNREFUSED', {
    code: 'TRANSPORT_ERROR',
    statusCode: 502,
    command: COMMAND,
  });
}

/** Contract request l1-1 §2's predicate: only rejections that do NOT prove the upstream healthy. */
const excludeUpstream4xx = (error) =>
  !(error instanceof InternalRpcError && error.statusCode >= 400 && error.statusCode < 500);

function rejectingTransport(makeError) {
  let calls = 0;
  const transport = async () => {
    calls += 1;
    throw makeError();
  };
  return {
    transport,
    calls: () => calls,
  };
}

async function drive(transport, options, attempts) {
  const outcomes = [];
  for (let i = 0; i < attempts; i += 1) {
    try {
      await executeInternalRpc(
        transport,
        { command: COMMAND, payload: {}, tenantId: 'platform' },
        options,
      );
      outcomes.push('ok');
    } catch (error) {
      outcomes.push(error instanceof InternalRpcError ? error.code : 'UNKNOWN');
    }
  }
  return outcomes;
}

test('default is unchanged: every rejection counts, so five 404s open the circuit', async () => {
  // This is the behaviour L1 pinned from the gateway side in
  // services/api-gateway/src/api/platform/platform-tenants.service.spec.ts. It stays true for
  // every caller that does not opt in, which is the whole point of making the hook optional.
  const breaker = new CircuitBreaker({ name: 'tenancy' });
  const upstream = rejectingTransport(upstream404);

  const outcomes = await drive(upstream.transport, { circuitBreaker: breaker }, 6);

  assert.deepEqual(outcomes, [
    'NOT_FOUND',
    'NOT_FOUND',
    'NOT_FOUND',
    'NOT_FOUND',
    'NOT_FOUND',
    'CIRCUIT_OPEN',
  ]);
  assert.equal(breaker.state(), 'open');
  assert.equal(
    upstream.calls(),
    5,
    'the sixth call must be refused before it reaches the transport',
  );
});

test('a classifier excluding upstream 4xx leaves the circuit closed across five rejections', async () => {
  const breaker = new CircuitBreaker({ name: 'tenancy' });
  const upstream = rejectingTransport(upstream404);

  const outcomes = await drive(
    upstream.transport,
    { circuitBreaker: breaker, recordFailure: excludeUpstream4xx },
    6,
  );

  // Six honest 404s, no invented 503 about a service that answered every time.
  assert.deepEqual(outcomes, new Array(6).fill('NOT_FOUND'));
  assert.equal(breaker.state(), 'closed');
  assert.equal(breaker.snapshot().failures, 0);
  assert.equal(upstream.calls(), 6, 'no call may be short-circuited while the upstream is healthy');
});

test('the same classifier still records transport failures, so a dead upstream still trips', async () => {
  // The predicate must narrow the breaker, not disable it. A classifier that opened nothing would
  // be a configuration surface that changes nothing in the other direction (delivery/03 class 4).
  const breaker = new CircuitBreaker({ name: 'tenancy' });
  const dead = rejectingTransport(deadSocket);

  const outcomes = await drive(
    dead.transport,
    { circuitBreaker: breaker, recordFailure: excludeUpstream4xx },
    6,
  );

  assert.deepEqual(outcomes.slice(0, 5), new Array(5).fill('TRANSPORT_ERROR'));
  assert.equal(outcomes[5], 'CIRCUIT_OPEN');
  assert.equal(breaker.state(), 'open');
  assert.equal(dead.calls(), 5);
});

test('timeouts are recorded despite the classifier, and success still resets the breaker', async () => {
  const breaker = new CircuitBreaker({ name: 'tenancy' });
  let calls = 0;
  const transport = async () => {
    calls += 1;
    if (calls <= 4) {
      // Never settles; sendWithTimeout rejects with InternalRpcTimeoutError (statusCode 504).
      return new Promise(() => {});
    }
    return { tenants: [] };
  };

  const options = { circuitBreaker: breaker, recordFailure: excludeUpstream4xx, timeoutMs: 5 };
  const outcomes = await drive(transport, options, 4);
  assert.deepEqual(outcomes, new Array(4).fill('TIMEOUT'));
  assert.equal(breaker.snapshot().failures, 4, '504 is not a 4xx and must still count');
  assert.equal(breaker.state(), 'closed', 'four is below the default threshold of five');

  assert.deepEqual(await drive(transport, options, 1), ['ok']);
  assert.equal(breaker.snapshot().failures, 0);
});

test('the classifier sees the rejection itself, once per attempt, retries included', async () => {
  const breaker = new CircuitBreaker({ name: 'tenancy' });
  const seen = [];
  const upstream = rejectingTransport(upstream404);

  await drive(
    upstream.transport,
    {
      circuitBreaker: breaker,
      recordFailure: (error) => {
        seen.push(error);
        return false;
      },
      retries: 2,
      retryDelayMs: 0,
      retryable: () => true,
    },
    1,
  );

  assert.equal(seen.length, 3, 'one classification per attempt, not one per call');
  assert.ok(seen.every((error) => error instanceof InternalRpcError && error.statusCode === 404));
  assert.equal(breaker.state(), 'closed');
});

test('only an explicit false suppresses: every other falsy return still records', async () => {
  // The whole point of `!== false` over `?? true`. A classifier that returns `0`, `''`, `null` or
  // `NaN` is not saying "healthy" — those are bugs or truthiness accidents — so the breaker must
  // still count them. `?? true` would have skipped `0`, `''` and `NaN` and recorded `null`; only
  // `!== false` treats the whole set uniformly.
  for (const falsy of [0, '', null, undefined, Number.NaN]) {
    const breaker = new CircuitBreaker({ name: 'tenancy' });
    const upstream = rejectingTransport(upstream404);
    await drive(upstream.transport, { circuitBreaker: breaker, recordFailure: () => falsy }, 3);
    assert.equal(
      breaker.snapshot().failures,
      3,
      `a classifier returning ${JSON.stringify(falsy)} must still record every failure`,
    );
  }

  // And the negative control: explicit false records nothing.
  const breaker = new CircuitBreaker({ name: 'tenancy' });
  const upstream = rejectingTransport(upstream404);
  await drive(upstream.transport, { circuitBreaker: breaker, recordFailure: () => false }, 3);
  assert.equal(breaker.snapshot().failures, 0, 'explicit false must suppress');
});
