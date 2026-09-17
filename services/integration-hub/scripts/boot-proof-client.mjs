#!/usr/bin/env node
// Boot proof client: speaks the Nest TCP JsonSocket frame (`<byteLength>#<json>`) to a running
// integration-hub container, and ASSERTS the answer to every step. Not part of the build or the
// test suite - it is the evidence script for the first-merge container-boot proof
// (delivery/04 "L7 - Integration layer", and delivery/03's "images that build are not images
// that run").
//
// It exits non-zero on the first mismatch, because the point of a boot proof is to fail when the
// container is wrong. Printing four frames and exiting 0 proved only that four frames arrived.
//
//   node boot-proof-client.mjs [host:port] [internal-token] [healthy|mongo-down]
//
// `mongo-down` is the outage run: the same container with its Mongo stopped. There, a readiness
// probe that still reports `pass` is the specific failure being hunted (RCA class 2 - an outage
// rendering as health), while a refused connection or a socket timeout is an acceptable outcome
// and is reported as such.
//
// The checking helpers below are `services/tenancy/scripts/boot-proof-client.mjs`'s, unchanged.
// They took four adversarial review rounds to stop failing open; re-deriving them here would
// have thrown that away.
import net from 'node:net';

const [host, port] = (process.argv[2] ?? 'integration-hub-boot:7016').split(':');
const token = process.argv[3] ?? 'boot-proof-token';
const mode = process.argv[4] ?? 'healthy';

if (mode !== 'healthy' && mode !== 'mongo-down') {
  console.log(`USAGE node boot-proof-client.mjs [host:port] [token] [healthy|mongo-down]`);
  process.exit(2);
}
const mongoDown = mode === 'mongo-down';

/**
 * Nest answers one frame per request: `{ id, response, isDisposed }` on success and
 * `{ id, err, isDisposed }` on a thrown exception. Each check below returns null when the frame
 * is what it should be, or a sentence saying what was expected instead.
 */
const steps = [
  {
    id: '1',
    label: 'health.live answers pass without touching the authority',
    request: { pattern: { cmd: 'health.live' }, data: { internalToken: token } },
    check: (frame) =>
      expectResponse(frame, (body) =>
        firstProblem([
          expectHealthPayload(body, 'live', 'none'),
          expectChecks(body, [
            {
              name: 'integration-hub.live',
              status: 'pass',
              reasonCode: 'integration-hub-process-running',
            },
          ]),
        ]),
      ),
  },
  {
    id: '2',
    label: mongoDown
      ? 'health.ready reports the Mongo outage instead of smoothing it into a pass'
      : 'health.ready reports the Mongo authority connected',
    request: { pattern: { cmd: 'health.ready' }, data: { internalToken: token } },
    check: (frame) => expectHealthProbe(frame, 'ready'),
  },
  {
    id: '3',
    label: mongoDown
      ? 'health.deep reports the Mongo outage too, not just readiness'
      : 'health.deep reports the Mongo authority connected',
    // Both probes are asserted because they are wired separately in the controller. A deep probe
    // left reporting `pass` while readiness reports `fail` is the contradiction that makes an
    // operator trust the wrong one.
    request: { pattern: { cmd: 'health.deep' }, data: { internalToken: token } },
    check: (frame) => expectHealthProbe(frame, 'deep'),
  },
  {
    id: '4',
    label: 'a money command that does not exist is refused, never answered empty',
    // The failure this refuses is the service answering a question about money with a confident
    // empty result (RCA class 2): `[]` here reads as "this tenant has no payments", which is a
    // claim about data that does not exist in any form. Nest has no handler for this pattern and
    // must say so. It holds identically in the outage run - there is no handler to reach, with or
    // without Mongo.
    //
    // Kept ALONGSIDE step 5 rather than replaced by it. This step proves an absent command refuses;
    // step 5 proves a REAL billing command answers. A boot proof that only ever asserted the
    // absence of a handler was, correctly, called scaffold-era evidence.
    request: {
      pattern: { cmd: 'integration-hub.ledger.list' },
      data: { internalToken: token, tenantId: 'platform' },
    },
    // Codex P2-5: `'err' in frame` accepted anything carrying an err key, so `{ err: null,
    // response: [] }` passed as "refused" while carrying an empty ledger, and an unrelated thrown
    // error passed too. A refusal has to be BOTH: no `response` key at all, AND a non-empty error
    // that actually reads as "no matching message handler" - the specific thing Nest says when a
    // pattern is unimplemented. Any other error means the command exists and failed for some
    // other reason, which is not what this step proves.
    check: (frame) => {
      if ('response' in frame) {
        return `an unimplemented money command answered ${JSON.stringify(frame.response)} - an absent ledger must be refused, not rendered`;
      }
      const err = frame.err;
      const message =
        typeof err === 'string'
          ? err
          : err && typeof err === 'object' && typeof err.message === 'string'
            ? err.message
            : '';
      if (!/no matching message handler/i.test(message)) {
        return `expected a "no matching message handler" refusal, got err=${JSON.stringify(err)}`;
      }
      return null;
    },
  },
  {
    id: '5',
    label: mongoDown
      ? 'a real billing command reports UNRESOLVED during the outage, never "no subscription"'
      : 'a real billing command answers notFound for a subscription that does not exist',
    // THE THREE-STATE RULE, PROVEN ON A RUNNING PROCESS (pack 13 section 6). `notFound` and
    // `unresolved` are different answers to different questions, and the whole reason the union
    // exists is that returning the first when the store is unreachable degrades a paying customer
    // on our own outage. Nothing else in this repository asserts that distinction against a real
    // boot: the unit tests drive the controller with a fake store, which cannot fail the way a
    // pod with no database does.
    request: {
      pattern: { cmd: 'billing.subscription.get' },
      data: { internalToken: token, tenantId: 'platform', subscriptionId: 'does-not-exist' },
    },
    check: (frame) => {
      if (!('response' in frame)) {
        return `billing.subscription.get was not answered at all: err=${JSON.stringify(frame.err)}`;
      }
      const status = frame.response?.status;
      const expected = mongoDown ? 'unresolved' : 'notFound';
      if (status !== expected) {
        return `expected status "${expected}", got ${JSON.stringify(frame.response)}`;
      }
      if (status === 'unresolved' && !frame.response?.reason) {
        return 'an unresolved answer must carry a reason the caller can alarm on';
      }
      return null;
    },
  },
];

// Shared by the ready and deep steps: the same two checks, the same pass/fail rule.
function expectHealthProbe(frame, kind) {
  return expectResponse(frame, (body) =>
    firstProblem([
      expectHealthPayload(body, kind, 'metadata-only', mongoDown ? 'fail' : 'pass'),
      expectChecks(body, [
        {
          name: `integration-hub.${kind}`,
          status: 'pass',
          reasonCode: 'integration-hub-process-running',
        },
        {
          name: 'integration-hub.mongo-authority',
          status: mongoDown ? 'fail' : 'pass',
          reasonCode: mongoDown
            ? 'integration-hub-mongo-not-connected'
            : 'integration-hub-mongo-connected',
        },
      ]),
    ]),
  );
}

function equal(actual, expected, label) {
  return actual === expected
    ? null
    : `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
}

function firstProblem(problems) {
  return problems.find((problem) => problem !== null) ?? null;
}

function expectResponse(frame, check) {
  if ('err' in frame)
    return `expected a successful response, got error ${JSON.stringify(frame.err)}`;
  return check(frame.response);
}

// The health payload in full, not the three fields that happened to be interesting. A probe that
// answers `pass` while claiming `crossTenantVisibilityClaimed: true` is a contradiction the boot
// proof exists to catch.
function expectHealthPayload(body, kind, probeMode, status = 'pass') {
  return firstProblem([
    equal(body?.schemaVersion, 'veyviz.health.v1', 'schemaVersion'),
    equal(body?.serviceId, 'integration-hub', 'serviceId'),
    equal(body?.kind, kind, 'kind'),
    equal(body?.status, status, 'status'),
    typeof body?.checkedAt === 'string' && !Number.isNaN(Date.parse(body.checkedAt))
      ? null
      : `checkedAt: expected an ISO timestamp, got ${JSON.stringify(body?.checkedAt)}`,
    typeof body?.durationMs === 'number' && body.durationMs >= 0
      ? null
      : `durationMs: expected a non-negative number, got ${JSON.stringify(body?.durationMs)}`,
    equal(body?.tenantSafety?.probeMode, probeMode, 'tenantSafety.probeMode'),
    ...['tenantDataExposed', 'tenantAuthorizationBypassed', 'crossTenantVisibilityClaimed'].map(
      (flag) => equal(body?.tenantSafety?.[flag], false, `tenantSafety.${flag}`),
    ),
    ...[
      'externalContractsChanged',
      'serviceClientSecretsExposed',
      'redisCredentialsExposed',
      'mtlsMaterialExposed',
      'internalTokensExposed',
    ].map((flag) =>
      equal(body?.externalContractSafety?.[flag], false, `externalContractSafety.${flag}`),
    ),
  ]);
}

// Each expected check present exactly once, in the shape it is pinned to: a readiness response
// that quietly stopped reporting the Mongo authority would otherwise aggregate to `pass` and
// read as healthy. Extra checks are allowed (WI-2's inbox will add one) but are validated
// generically, not ignored, and are folded into the recomputed status below.
const HEALTH_STATUSES = new Set(['pass', 'warn', 'fail']);
// `HealthDependencyCriticality` in libs/contracts/src/health/health-contract.ts. Pinned by value
// rather than imported because this script runs against a container with no workspace install.
const HEALTH_CRITICALITIES = new Set(['required', 'optional']);

function expectChecks(body, expected) {
  const checks = body?.checks;
  if (!Array.isArray(checks)) return `checks: expected an array, got ${JSON.stringify(checks)}`;

  const problems = [];
  for (const want of expected) {
    const found = checks.filter((check) => check?.name === want.name);
    if (found.length !== 1) {
      problems.push(
        `checks: expected exactly one ${want.name}, got ${found.length} in ${JSON.stringify(checks.map((check) => check?.name))}`,
      );
      continue;
    }
    const [check] = found;
    problems.push(
      equal(check.status, want.status, `checks.${want.name}.status`),
      equal(check.criticality, 'required', `checks.${want.name}.criticality`),
      ...(want.reasonCode
        ? [equal(check.reasonCode, want.reasonCode, `checks.${want.name}.reasonCode`)]
        : []),
    );
  }

  const pinned = new Set(expected.map((want) => want.name));
  for (const check of checks) {
    if (pinned.has(check?.name)) continue;
    problems.push(
      typeof check?.name === 'string' && check.name.length > 0
        ? null
        : `checks: an additional check must carry a name, got ${JSON.stringify(check)}`,
      HEALTH_STATUSES.has(check?.status)
        ? null
        : `checks.${check?.name}.status: expected pass/warn/fail, got ${JSON.stringify(check?.status)}`,
      HEALTH_CRITICALITIES.has(check?.criticality)
        ? null
        : `checks.${check?.name}.criticality: expected required/optional, got ${JSON.stringify(check?.criticality)}`,
      typeof check?.reasonCode === 'string' && check.reasonCode.length > 0
        ? null
        : `checks.${check?.name}.reasonCode: expected a reason code, got ${JSON.stringify(check?.reasonCode)}`,
    );
  }

  // The overall status recomputed from the checks, so the two can never disagree. Deliberately
  // stricter than the service's own aggregate, which ignores a failing OPTIONAL dependency: a
  // boot proof that reports `pass` while carrying a check that says `fail` is exactly the
  // contradiction this evidence exists to refuse, whatever the criticality.
  const worst = checks.some((check) => check?.status === 'fail')
    ? 'fail'
    : checks.some((check) => check?.status === 'warn')
      ? 'warn'
      : 'pass';
  problems.push(equal(body?.status, worst, 'status recomputed from checks'));

  return firstProblem(problems);
}

function frameOf(request) {
  const json = JSON.stringify(request);
  return `${Buffer.byteLength(json)}#${json}`;
}

const pending = new Map(steps.map((step) => [step.id, step]));
const failures = [];
let finished = false;

// Codex P1-1: this used to print BOOT_PROOF_PASS whenever `failures` was empty - which the
// outage path arrived at by CLEARING the unanswered steps first, so a cold start that answered
// nothing reported PASS. That is delivery/03's capital offense (a failure rendered as success),
// in the artifact built to disprove it. Three distinct verdicts now, and PASS is reserved for a
// run where every step answered AND every answer was correct:
//
//   FAIL         - a step answered with something wrong (a confident lie: an empty ledger, an
//                  outage rendered as health, an unexpected/unparseable frame). Exit 1.
//   INCONCLUSIVE - a step never answered (refused connection, timeout, premature close, a service
//                  that never finished booting). The proof could not be taken. Exit 2. This is the
//                  honest verdict for a cold start against a down dependency - NOT pass.
//   PASS         - every step answered and every answer was correct. Exit 0. Nothing else earns it.
function finish() {
  if (finished) return;
  finished = true;

  const unanswered = [...pending.values()];
  for (const step of unanswered) console.log(`NO_ANSWER ${step.id} ${step.label}`);
  for (const failure of failures) console.log(`FAIL ${failure}`);

  let verdict;
  let code;
  if (failures.length > 0) {
    verdict = `BOOT_PROOF_FAIL mode=${mode} failures=${failures.length}`;
    code = 1;
  } else if (unanswered.length > 0) {
    verdict = `BOOT_PROOF_INCONCLUSIVE mode=${mode} unanswered=${unanswered.length}`;
    code = 2;
  } else {
    verdict = `BOOT_PROOF_PASS mode=${mode} steps=${steps.length}`;
    code = 0;
  }
  console.log(verdict);
  process.exitCode = code;
  socket.destroy();
}

const socket = net.createConnection({ host, port: Number(port) }, () => {
  console.log(`CONNECTED ${host}:${port} mode=${mode}`);
  for (const step of steps) socket.write(frameOf({ id: step.id, ...step.request }));
});

let buffer = '';
socket.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  let separator;
  while ((separator = buffer.indexOf('#')) !== -1) {
    const length = Number(buffer.slice(0, separator));
    if (!Number.isFinite(length) || buffer.length < separator + 1 + length) break;
    const body = buffer.slice(separator + 1, separator + 1 + length);
    buffer = buffer.slice(separator + 1 + length);
    // Evidence first, verdict second: the raw frame stays in the log either way.
    console.log(`RESPONSE ${body}`);

    let frame;
    try {
      frame = JSON.parse(body);
    } catch {
      failures.push(`unparseable frame: ${body}`);
      continue;
    }
    const step = pending.get(String(frame.id));
    if (!step) {
      failures.push(`unexpected frame id ${JSON.stringify(frame.id)}: ${body}`);
      continue;
    }
    pending.delete(step.id);
    const problem = step.check(frame);
    console.log(
      problem ? `FAIL ${step.id} ${step.label}: ${problem}` : `PASS ${step.id} ${step.label}`,
    );
    if (problem) failures.push(`${step.id} ${step.label}: ${problem}`);
    if (pending.size === 0) finish();
  }
});

// The three ways this run can end without every step being answered - a refused connection, a
// timeout, or a premature close. All three leave `pending` non-empty, so `finish` reaches the
// INCONCLUSIVE verdict and exits non-zero, in EVERY mode. There is no longer a mode-specific
// "accepted for this run" path: a cold start against a stopped Mongo answers nothing, and
// "answered nothing" is inconclusive, never a pass.
//
// `close` is the one that matters most: a server that accepts the connection and then closes it
// without answering fires neither `error` nor `timeout`, so the event loop simply drains and node
// would otherwise exit 0 having printed `CONNECTED` and nothing else.
function endRun(event) {
  if (finished) return; // `finish` destroys the socket, which fires `close`; verdict already printed.
  console.log(event);
  finish();
}

socket.on('error', (error) => endRun(`SOCKET_ERROR ${error.message}`));
socket.on('close', () => endRun('SOCKET_CLOSED'));
socket.setTimeout(15000, () => endRun('SOCKET_TIMEOUT'));
