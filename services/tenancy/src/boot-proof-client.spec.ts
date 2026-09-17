import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

/**
 * The boot proof client is evidence tooling, not product code, so it used to have no test at all
 * — and Codex round 2 found it passing against a server that answered nothing. These run the real
 * script against a fake Nest TCP peer, so the fail-open cannot come back unnoticed.
 *
 * The fake peer reads whatever the client writes, optionally answers a frame, then closes. That
 * one shape covers both findings: no answer at all (premature close), and an answer of the wrong
 * shape (an outage rendering as a not-found).
 */
const CLIENT = 'scripts/boot-proof-client.mjs';
const TOKEN = 'boot-proof-token';

type RequestFrame = { id: string; pattern?: { cmd?: string } };

async function runBootProof(mode: string, answer: (frame: RequestFrame) => unknown) {
  const server = net.createServer((socket) => {
    let buffer = '';
    const frames: RequestFrame[] = [];
    // The client writes all five requests at once, but they can arrive in more than one chunk.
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

  // Codex round 3: this used to await `exit` alone, with the server closed only on the happy path.
  // A spawn that fails - the sandbox returned EPERM - emits `error` and never `exit`, so the spec
  // hung until it was killed rather than reporting why. Every ending is handled, and the peer is
  // torn down in `finally` so one stuck case cannot hold the suite open.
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

/**
 * A well-formed `health.live` answer, with whatever extra checks the case under test wants added
 * to the one pinned check. Codex round 4: extra checks were accepted on a "non-empty string"
 * criticality and were never compared against the overall status, so a run carrying a FAILING
 * check reported `BOOT_PROOF_PASS`.
 */
function liveHealth(extras: Array<Record<string, unknown>>) {
  return {
    schemaVersion: 'veyviz.health.v1',
    serviceId: 'tenancy',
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
        name: 'tenancy.live',
        status: 'pass',
        criticality: 'required',
        reasonCode: 'tenancy-process-running',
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

// The other four steps go unanswered in each of these, so the RUN fails either way. What each case
// proves is the sentence step 1 reports — which is what goes away if the rule is removed.
//
// MUTATION PROOF: replace the criticality enum with the old `typeof === 'string'` test and the
// first case reports PASS instead.
test('an extra check carrying a criticality outside the contract fails the health step', async () => {
  const { output } = await runLiveHealth([
    { name: 'tenancy.extra', status: 'pass', criticality: 'banana', reasonCode: 'extra-ok' },
  ]);

  assert.match(output, /checks\.tenancy\.extra\.criticality: expected required\/optional/);
  assert.match(output, /BOOT_PROOF_FAIL/);
});

// MUTATION PROOF: delete the recomputed-status line from `expectChecks` and this reports PASS —
// a boot proof calling a run healthy while it carries a failing dependency.
test('a run reporting pass while an extra check reports fail is refused', async () => {
  const { output } = await runLiveHealth([
    { name: 'tenancy.extra', status: 'fail', criticality: 'required', reasonCode: 'extra-down' },
  ]);

  assert.match(output, /status recomputed from checks: expected "fail", got "pass"/);
  assert.match(output, /BOOT_PROOF_FAIL/);
});

// The other direction, so the rules above cannot be tightened into refusing honest additions: a
// well-formed extra check is exactly what WI-3's `tenancy.operation-store` will be.
test('a well-formed extra check leaves the health step passing', async () => {
  const { output } = await runLiveHealth([
    { name: 'tenancy.extra', status: 'pass', criticality: 'optional', reasonCode: 'extra-ok' },
  ]);

  assert.match(output, /PASS 1 health\.live/);
});

// MUTATION PROOF: delete the `socket.on('close', ...)` handler from boot-proof-client.mjs and
// this goes red — the client exits 0 after printing CONNECTED and nothing else.
test('a peer that closes without answering fails the healthy boot proof', async () => {
  const { code, output } = await runBootProof('healthy', () => undefined);

  assert.equal(code, 1);
  assert.match(output, /SOCKET_CLOSED/);
  assert.match(output, /BOOT_PROOF_FAIL/);
});

// The outage run's accepted outcome — but reported, step by step, not swallowed. A hung boot is
// not the failure being hunted; a confident answer is.
test('the same premature close is an accepted, reported outcome in the outage run', async () => {
  const { code, output } = await runBootProof('mongo-down', () => undefined);

  assert.equal(code, 0);
  assert.match(output, /MONGO_DOWN_CLOSED/);
  assert.match(output, /NO_ANSWER 4 /);
  assert.match(output, /BOOT_PROOF_PASS/);
});

// The outage run must refuse a not-found however it is spelled: the claim is what is wrong — "no
// such tenant" about data the process cannot read — not the field that carries it.
//
// Codex round 3: one fixture used to supply `status`, `statusCode` AND a not-found code at once,
// so it satisfied all three OR branches and deleting any two of them left the test green. Each
// carrier is isolated below, so removing ANY single branch turns exactly one of these red.
//
// MUTATION PROOF: drop `statusCode === 404` from boot-proof-client.mjs and only the statusCode
// case fails; drop the code regex and only the code case fails; narrow the rule back to
// `code === 'tenancy_tenant_not_found'` and both the code and status-only cases fail.
for (const [carrier, err] of [
  ['status alone', { status: 404 }],
  ['statusCode alone', { statusCode: 404 }],
  ['a not-found code alone', { code: 'generic_not_found' }],
] as const) {
  test(`a not-found carried by ${carrier} fails the outage run`, async () => {
    const { code, output } = await runBootProof('mongo-down', (frame) =>
      frame.pattern?.cmd === 'tenancy.tenant.get'
        ? { id: frame.id, err, isDisposed: true }
        : undefined,
    );

    assert.equal(code, 1);
    assert.match(output, /MONGO DOWN answered not-found/);
    assert.match(output, /BOOT_PROOF_FAIL/);
  });
}
