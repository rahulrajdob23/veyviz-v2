import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

/**
 * The boot proof client is evidence tooling, not product code — which is exactly how tenancy's
 * copy came to pass against a server that answered nothing. These run the real script against a
 * fake Nest TCP peer, so the fail-open cannot arrive here unnoticed either.
 *
 * The fake peer reads whatever the client writes, optionally answers a frame, then closes. That
 * one shape covers both failures worth pinning: no answer at all (premature close), and an answer
 * of the wrong shape.
 */
const CLIENT = 'scripts/boot-proof-client.mjs';
const TOKEN = 'boot-proof-token';

type RequestFrame = { id: string; pattern?: { cmd?: string } };

async function runBootProof(mode: string, answer: (frame: RequestFrame) => unknown) {
  const server = net.createServer((socket) => {
    let buffer = '';
    const frames: RequestFrame[] = [];
    // The client writes all its requests at once, but they can arrive in more than one chunk.
    // Answering and closing per chunk would close the socket before the later frames were read,
    // so the peer waits for the writes to go idle first, then answers and closes.
    let idle: ReturnType<typeof setTimeout>;

    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let separator: number;
      while ((separator = buffer.indexOf('#')) !== -1) {
        const length = Number(buffer.slice(0, separator));
        if (!Number.isFinite(length) || buffer.length < separator + 1 + length) break;
        frames.push(
          JSON.parse(buffer.slice(separator + 1, separator + 1 + length)) as RequestFrame,
        );
        buffer = buffer.slice(separator + 1 + length);
      }
      clearTimeout(idle);
      idle = setTimeout(() => {
        for (const frame of frames) {
          const reply = answer(frame);
          if (!reply) continue;
          const json = JSON.stringify(reply);
          socket.write(`${Buffer.byteLength(json)}#${json}`);
        }
        socket.end();
      }, 50);
    });
  });

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;

  // Every ending is handled, and the peer is torn down in `finally`, so one stuck case cannot
  // hold the suite open: a spawn that fails emits `error` and never `exit`.
  const child = spawn(process.execPath, [CLIENT, `127.0.0.1:${port}`, TOKEN, mode]);
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  try {
    const code = await new Promise<number>((done, fail) => {
      const expiry = setTimeout(() => {
        fail(new Error(`boot proof (${mode}) did not exit within 20s; output so far: ${output}`));
      }, 20_000);
      child.on('error', (error) => {
        clearTimeout(expiry);
        fail(error);
      });
      child.on('exit', (value) => {
        clearTimeout(expiry);
        done(value ?? 1);
      });
    });
    return { code, output };
  } finally {
    child.kill();
    // Present since Node 18.2; typed optionally so an older @types/node does not fail the build.
    (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise<void>((done) => server.close(() => done()));
  }
}

/** A well-formed `health.live` answer, with whatever extra checks the case under test wants. */
function liveHealth(extras: Array<Record<string, unknown>>) {
  return {
    schemaVersion: 'veyviz.health.v1',
    serviceId: 'integration-hub',
    kind: 'live',
    status: 'pass',
    checkedAt: new Date().toISOString(),
    durationMs: 1,
    tenantSafety: {
      probeMode: 'none',
      tenantDataExposed: false,
      tenantAuthorizationBypassed: false,
      crossTenantVisibilityClaimed: false,
    },
    externalContractSafety: {
      externalContractsChanged: false,
      serviceClientSecretsExposed: false,
      redisCredentialsExposed: false,
      mtlsMaterialExposed: false,
      internalTokensExposed: false,
    },
    checks: [
      {
        name: 'integration-hub.live',
        status: 'pass',
        criticality: 'required',
        reasonCode: 'integration-hub-process-running',
      },
      ...extras,
    ],
  };
}

async function runLiveHealth(extras: Array<Record<string, unknown>>) {
  return runBootProof('healthy', (frame) =>
    frame.pattern?.cmd === 'health.live'
      ? { id: frame.id, response: liveHealth(extras), isDisposed: true }
      : undefined,
  );
}

/** A well-formed health body for any kind, with the Mongo check present on ready/deep. */
function healthBody(kind: string, probeMode: string, mongoConnected: boolean) {
  const checks: Array<Record<string, unknown>> = [
    {
      name: `integration-hub.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'integration-hub-process-running',
    },
  ];
  if (kind !== 'live') {
    checks.push({
      name: 'integration-hub.mongo-authority',
      status: mongoConnected ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: mongoConnected
        ? 'integration-hub-mongo-connected'
        : 'integration-hub-mongo-not-connected',
    });
  }
  return {
    schemaVersion: 'veyviz.health.v1',
    serviceId: 'integration-hub',
    kind,
    status: checks.some((check) => check.status === 'fail') ? 'fail' : 'pass',
    checkedAt: new Date().toISOString(),
    durationMs: 1,
    tenantSafety: {
      probeMode,
      tenantDataExposed: false,
      tenantAuthorizationBypassed: false,
      crossTenantVisibilityClaimed: false,
    },
    externalContractSafety: {
      externalContractsChanged: false,
      serviceClientSecretsExposed: false,
      redisCredentialsExposed: false,
      mtlsMaterialExposed: false,
      internalTokensExposed: false,
    },
    checks,
  };
}

/**
 * A peer that answers all three health steps correctly, plus whatever the ledger step needs.
 * `ledgerReply` is spread onto `{ id }`, so `{ response: [] }` and `{ err: {...} }` both work;
 * `undefined` leaves the ledger step unanswered. This is what P2-5 needs: a FULL run, so the
 * verdict reflects the ledger step alone and not an incidental pending step.
 */
function fullResponder(ledgerReply: Record<string, unknown> | undefined) {
  return (frame: RequestFrame) => {
    const cmd = frame.pattern?.cmd;
    if (cmd === 'health.live')
      return { id: frame.id, response: healthBody('live', 'none', true), isDisposed: true };
    if (cmd === 'health.ready')
      return {
        id: frame.id,
        response: healthBody('ready', 'metadata-only', true),
        isDisposed: true,
      };
    if (cmd === 'health.deep')
      return {
        id: frame.id,
        response: healthBody('deep', 'metadata-only', true),
        isDisposed: true,
      };
    if (cmd === 'integration-hub.ledger.list')
      return ledgerReply === undefined ? undefined : { id: frame.id, ...ledgerReply };
    // Step 5 drives a REAL billing handler. Answered correctly here so these cases still exercise a
    // FULL run and the verdict reflects the ledger step alone, which is what P2-5 needs.
    if (cmd === 'billing.subscription.get')
      return { id: frame.id, response: { status: 'notFound' }, isDisposed: true };
    return undefined;
  };
}

// The other steps go unanswered in each of these, so the RUN fails either way. What each case
// proves is the sentence step 1 reports — which is what goes away if the rule is removed.
//
// MUTATION PROOF: replace the criticality enum in `expectChecks` with a `typeof === 'string'`
// test and this reports PASS instead.
test('an extra check carrying a criticality outside the contract fails the health step', async () => {
  const { output } = await runLiveHealth([
    {
      name: 'integration-hub.extra',
      status: 'pass',
      criticality: 'banana',
      reasonCode: 'extra-ok',
    },
  ]);

  assert.match(output, /checks\.integration-hub\.extra\.criticality: expected required\/optional/);
  assert.match(output, /BOOT_PROOF_FAIL/);
});

// MUTATION PROOF: delete the recomputed-status line from `expectChecks` and this reports PASS —
// a boot proof calling a run healthy while it carries a failing dependency.
test('a run reporting pass while an extra check reports fail is refused', async () => {
  const { output } = await runLiveHealth([
    {
      name: 'integration-hub.extra',
      status: 'fail',
      criticality: 'required',
      reasonCode: 'extra-down',
    },
  ]);

  assert.match(output, /status recomputed from checks: expected "fail", got "pass"/);
  assert.match(output, /BOOT_PROOF_FAIL/);
});

// The other direction, so the rules above cannot be tightened into refusing honest additions: a
// well-formed extra check is exactly what WI-2's webhook inbox will add.
test('a well-formed extra check leaves the health step passing', async () => {
  const { output } = await runLiveHealth([
    {
      name: 'integration-hub.extra',
      status: 'pass',
      criticality: 'optional',
      reasonCode: 'extra-ok',
    },
  ]);

  assert.match(output, /PASS 1 health\.live/);
});

// P1-1: a run that answered nothing is INCONCLUSIVE, exit 2 - never PASS, and never conflated
// with FAIL (which is a step that answered something WRONG). Both directions are pinned: the
// healthy run and the outage run both reach INCONCLUSIVE when the peer closes without answering.
//
// MUTATION PROOF: delete the `socket.on('close', ...)` handler from boot-proof-client.mjs and
// this goes red — the client exits 0 after printing CONNECTED and nothing else.
test('a peer that closes without answering is INCONCLUSIVE, not PASS and not FAIL', async () => {
  const { code, output } = await runBootProof('healthy', () => undefined);

  assert.equal(code, 2);
  assert.match(output, /SOCKET_CLOSED/);
  assert.match(output, /NO_ANSWER 1 /);
  assert.match(output, /BOOT_PROOF_INCONCLUSIVE/);
  assert.doesNotMatch(output, /BOOT_PROOF_PASS/);
});

// The cold-start outage: the service never finished booting, so it answered nothing. This is the
// exact transcript the reviewer caught reading PASS. It must read INCONCLUSIVE.
//
// MUTATION PROOF: restore the old `mongoDown && pending.size > 0` branch that cleared pending and
// this reports PASS again — the capital offense.
test('a cold-start outage that answers nothing is INCONCLUSIVE, never PASS', async () => {
  const { code, output } = await runBootProof('mongo-down', () => undefined);

  assert.equal(code, 2);
  assert.match(output, /SOCKET_CLOSED/);
  assert.match(output, /NO_ANSWER 4 /);
  assert.match(output, /BOOT_PROOF_INCONCLUSIVE/);
  assert.doesNotMatch(output, /BOOT_PROOF_PASS/);
});

// Step 4 is the scaffold's RCA-class-2 guard: WI-1 ships no ledger, so a money command must be
// refused rather than answered with a confident empty result. These are FULL runs (P2-5) - all
// three health steps answer correctly, so the whole-run verdict turns on the ledger step alone.
//
// MUTATION PROOF: change step 4's check to `return null` and every empty-ledger case reports PASS
// while the container answers "this tenant has no payments" from a service that has no payments
// table. `{ err: null, response: [] }` is the one the OLD `'err' in frame` check let through -
// it has an err key, but it also carries a response, and a refusal carries no response.
for (const [label, ledgerReply] of [
  ['a bare empty array', { response: [] as unknown }],
  ['an empty rollup object', { response: { rows: [], total: 0 } }],
  ['a null error beside an empty response', { err: null, response: [] as unknown }],
  ['an unrelated thrown error', { err: { status: 500, message: 'database timeout' } }],
] as const) {
  test(`a full run whose ledger step answers ${label} FAILS, exit 1`, async () => {
    const { code, output } = await runBootProof('healthy', fullResponder(ledgerReply));

    assert.equal(code, 1);
    assert.match(output, /FAIL 4 /);
    assert.match(output, /BOOT_PROOF_FAIL/);
    assert.doesNotMatch(output, /BOOT_PROOF_PASS/);
  });
}

// The whole run green: three correct health replies plus a genuine "no matching message handler"
// refusal is the only shape that earns PASS and exit 0.
test('a full run with a no-handler ledger refusal PASSES, exit 0', async () => {
  const { code, output } = await runBootProof(
    'healthy',
    fullResponder({
      err: { status: 500, statusCode: 500, message: 'There is no matching message handler' },
    }),
  );

  assert.equal(code, 0);
  assert.match(output, /PASS 4 a money command that does not exist is refused/);
  // FIVE, not four: step 5 drives a real billing handler. The count is asserted rather than left
  // loose precisely so a step that stops running has to be noticed here.
  assert.match(output, /BOOT_PROOF_PASS mode=healthy steps=5/);
});

// The real container answers the refusal as a plain string, not an object - assert that shape too.
test('a no-handler refusal carried as a plain string also passes its step', async () => {
  const { output } = await runBootProof(
    'healthy',
    fullResponder({
      status: 'error',
      err: 'There is no matching message handler defined in the remote service.',
    }),
  );

  assert.match(output, /PASS 4 a money command that does not exist is refused/);
});
