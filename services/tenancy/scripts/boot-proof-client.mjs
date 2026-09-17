#!/usr/bin/env node
// Boot proof client: speaks the Nest TCP JsonSocket frame (`<byteLength>#<json>`) to a running
// tenancy container, and ASSERTS the answer to every step. Not part of the build or the test
// suite - it is the evidence script for the first-merge container-boot proof (delivery/04).
//
// It exits non-zero on the first mismatch, because the point of a boot proof is to fail when the
// container is wrong. Printing five frames and exiting 0 proved only that five frames arrived:
// a wrong error code, a scope bypass that returned a tenant list, or a Mongo outage answered
// with an empty list all passed.
//
//   node boot-proof-client.mjs [host:port] [internal-token] [healthy|mongo-down]
//
// `mongo-down` is the outage run: the same container with its Mongo stopped. There, an empty
// tenant list is the specific failure being hunted (RCA class 2 - an outage rendering as "this
// platform has no tenants"), while a refused connection or a socket timeout is an acceptable
// outcome and is reported as such.
import net from 'node:net';

const [host, port] = (process.argv[2] ?? 'tenancy-boot:7015').split(':');
const token = process.argv[3] ?? 'boot-proof-token';
const mode = process.argv[4] ?? 'healthy';

if (mode !== 'healthy' && mode !== 'mongo-down') {
  console.log(`USAGE node boot-proof-client.mjs [host:port] [token] [healthy|mongo-down]`);
  process.exit(2);
}
const mongoDown = mode === 'mongo-down';

/**
 * Nest answers one frame per request: `{ id, response, isDisposed }` on success and
 * `{ id, err, isDisposed }` on a thrown exception, where `err` is whatever
 * `HttpRpcExceptionFilter` produced - `{ status, statusCode, code, message }` for the tenancy
 * exceptions. Each check below returns null when the frame is what it should be, or a sentence
 * saying what was expected instead.
 */
const steps = [
  {
    id: '1',
    label: 'health.live answers pass without touching tenant data',
    request: { pattern: { cmd: 'health.live' }, data: { internalToken: token } },
    check: (frame) =>
      expectResponse(frame, (body) =>
        firstProblem([
          expectHealthPayload(body, 'live', 'none'),
          expectChecks(body, [
            { name: 'tenancy.live', status: 'pass', reasonCode: 'tenancy-process-running' },
          ]),
        ]),
      ),
  },
  {
    id: '5',
    label: mongoDown
      ? 'health.ready reports the Mongo outage instead of smoothing it into a pass'
      : 'health.ready reports the Mongo authority connected',
    request: { pattern: { cmd: 'health.ready' }, data: { internalToken: token } },
    check: (frame) =>
      expectResponse(frame, (body) =>
        firstProblem([
          expectHealthPayload(body, 'ready', 'metadata-only', mongoDown ? 'fail' : 'pass'),
          expectChecks(body, [
            { name: 'tenancy.ready', status: 'pass', reasonCode: 'tenancy-process-running' },
            {
              name: 'tenancy.mongo-authority',
              status: mongoDown ? 'fail' : 'pass',
              reasonCode: mongoDown ? 'tenancy-mongo-not-connected' : 'tenancy-mongo-connected',
            },
          ]),
        ]),
      ),
  },
  {
    id: '2',
    label: mongoDown
      ? 'tenancy.tenant.list fails loudly rather than answering [] while Mongo is down'
      : 'tenancy.tenant.list answers an empty platform list on a fresh database',
    request: {
      pattern: { cmd: 'tenancy.tenant.list' },
      data: { internalToken: token, tenantId: 'platform' },
    },
    check: (frame) => {
      if (mongoDown) {
        // The whole point of the outage run. An empty array here is the RCA class 2 defect.
        if (Array.isArray(frame.response) && frame.response.length === 0) {
          return 'MONGO DOWN answered with an empty tenant list - an outage must not render as "no tenants"';
        }
        return 'err' in frame
          ? null
          : `expected an error while Mongo is down, got response ${JSON.stringify(frame.response)}`;
      }
      return expectResponse(frame, (body) =>
        Array.isArray(body) && body.length === 0
          ? null
          : `expected an empty array on a fresh database, got ${JSON.stringify(body)}`,
      );
    },
  },
  {
    id: '3',
    label: 'tenancy.tenant.list refuses a customer tenantId',
    request: {
      pattern: { cmd: 'tenancy.tenant.list' },
      data: { internalToken: token, tenantId: 'kgf-studio' },
    },
    // Refused by the controller guard, before the store is reached - so this must hold in the
    // outage run too. A tenant list coming back here is a scope bypass.
    check: (frame) => expectError(frame, 403, 'tenancy_platform_scope_required'),
  },
  {
    id: '4',
    label: mongoDown
      ? 'tenancy.tenant.get fails loudly rather than reporting a clean "not found"'
      : 'tenancy.tenant.get answers not-found for an unknown aggregate id',
    request: {
      pattern: { cmd: 'tenancy.tenant.get' },
      data: { internalToken: token, tenantId: 'platform', id: 'missing-tenant' },
    },
    check: (frame) => {
      if (!mongoDown) return expectError(frame, 404, 'tenancy_tenant_not_found');
      if (!('err' in frame)) {
        return `expected an error while Mongo is down, got response ${JSON.stringify(frame.response)}`;
      }
      // A 404 while the database is unreachable would be a lie: "no such tenant" is a claim
      // about data this process cannot currently read.
      //
      // Codex round 2: this used to reject only the literal `tenancy_tenant_not_found`, so an
      // outage answered `{ code: 'generic_not_found', status: 404 }` and the run passed. Any
      // not-found SHAPE is refused now - by status, by statusCode, or by the code reading as
      // not-found - because it is the claim that is wrong, not the spelling.
      const { status, statusCode, code } = frame.err ?? {};
      return status === 404 || statusCode === 404 || /not.?found/i.test(String(code ?? ''))
        ? `MONGO DOWN answered not-found (${JSON.stringify({ status, statusCode, code })}) - unreadable is not the same as absent`
        : null;
    },
  },
];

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

// `HttpRpcExceptionFilter` always emits BOTH `status` and `statusCode` from the same
// `exception.getStatus()`. Codex round 2: only `status` was checked, so a frame carrying
// `status: 403, statusCode: 200` passed - and `statusCode` is the field an HTTP-shaped caller
// reads. All three are asserted, so the two can never disagree unnoticed.
function expectError(frame, status, code) {
  if (!('err' in frame)) {
    return `expected error ${code}, got response ${JSON.stringify(frame.response)}`;
  }
  return firstProblem([
    equal(frame.err?.code, code, 'error code'),
    equal(frame.err?.status, status, 'error status'),
    equal(frame.err?.statusCode, status, 'error statusCode'),
  ]);
}

// The health payload in full, not the three fields that happened to be interesting. A probe that
// answers `pass` while claiming `crossTenantVisibilityClaimed: true` is a contradiction the boot
// proof exists to catch, and it used to go unread - as did the whole externalContractSafety block.
function expectHealthPayload(body, kind, probeMode, status = 'pass') {
  return firstProblem([
    equal(body?.schemaVersion, 'veyviz.health.v1', 'schemaVersion'),
    equal(body?.serviceId, 'tenancy', 'serviceId'),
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
// that quietly stopped reporting the Mongo authority would otherwise aggregate to `pass` and read
// as healthy.
//
// Codex round 3: this used to compare `checks.length`, so it failed on a legitimate ADDITION as
// loudly as on a removal - adding a healthy `tenancy.operation-store` check in WI-3 would have
// broken the boot proof - and on harmless reordering. Extra checks are allowed now, and validated
// generically instead of ignored, because an unnamed check that is malformed or failing is still
// something this proof should refuse.
//
// Codex round 4: "validated generically" was too generous. An extra check only had to carry a
// non-empty criticality STRING, so `criticality: 'banana'` passed - and nothing compared the
// checks to the overall status, so an extra check reporting `fail` sat inside a run that reported
// `pass` and the boot proof called that healthy. Both are closed below.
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
  // stricter than the service's own aggregate, which ignores a failing OPTIONAL dependency: a boot
  // proof that reports `pass` while carrying a check that says `fail` is exactly the contradiction
  // this evidence exists to refuse, whatever the criticality. No tenancy check is optional today,
  // so nothing legitimate trips this - and the day one is, it has to be argued for here.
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

function finish(code, note) {
  if (finished) return;
  finished = true;
  if (note) console.log(note);
  for (const step of pending.values()) {
    failures.push(`${step.id} ${step.label}: no answer received`);
  }
  for (const failure of failures) console.log(`FAIL ${failure}`);
  console.log(
    failures.length === 0
      ? `BOOT_PROOF_PASS mode=${mode} steps=${steps.length}`
      : `BOOT_PROOF_FAIL mode=${mode} failures=${failures.length}`,
  );
  process.exitCode = failures.length === 0 ? 0 : code;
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
    if (pending.size === 0) finish(1);
  }
});

// The three ways this run can end without every step being answered. Each one is a FAILURE in a
// healthy run - `finish` turns the still-pending steps into failures - and an accepted, named
// outcome in the outage run, where the service may never finish booting.
//
// `close` is the one Codex round 2 found missing. A server that accepts the connection and then
// closes it without answering fires neither `error` nor `timeout`: the event loop simply drained
// and node exited 0, having printed `CONNECTED` and nothing else. A boot proof that passes
// against a server which answered nothing is not a proof of anything.
function endRun(event, note) {
  // `finish` destroys the socket, which fires `close`. The verdict is already printed by then.
  if (finished) return;
  console.log(event);
  if (mongoDown && pending.size > 0) {
    // What must NOT happen is a confident empty list; any step that did answer has already been
    // judged above. The unanswered ones are reported, then accepted for this run.
    for (const step of pending.values()) console.log(`NO_ANSWER ${step.id} ${step.label}`);
    pending.clear();
    finish(1, note);
    return;
  }
  finish(1);
}

socket.on('error', (error) =>
  endRun(
    `SOCKET_ERROR ${error.message}`,
    'MONGO_DOWN_UNREACHABLE unanswered steps accepted for this run',
  ),
);

socket.on('close', () =>
  endRun('SOCKET_CLOSED', 'MONGO_DOWN_CLOSED unanswered steps accepted for this run'),
);

socket.setTimeout(15000, () =>
  endRun('SOCKET_TIMEOUT', 'MONGO_DOWN_TIMEOUT no answer within 15s - accepted for this run'),
);
