import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TENANCY_VERIFICATION_BASE_URL_ENV_KEY,
  TENANT_VERIFICATION_REASONS,
  TENANT_VERIFICATION_VERDICTS,
  VERIFICATION_CONTROL_SUFFIX,
  buildTenantVerificationPlan,
  classifyProbeStatus,
  foldVerification,
  runTenantVerification,
  type TenantProbeObservation,
  type TenantVerificationPort,
  type TenantVerificationProbe,
  type TenantVerificationResult,
} from './tenant-verification';
import { createHttpTenantVerificationPort } from './http-verification.port';
import { TENANT_SLUG_PATTERN } from '../models/tenant.model';

const REALM = 'kgf-studio';

function result(
  overrides: Partial<TenantVerificationResult> & Pick<TenantVerificationResult, 'outcome'>,
): TenantVerificationResult {
  const probe: TenantVerificationProbe = {
    id: overrides.id ?? 'probe',
    path: overrides.path ?? '/x',
    expect: overrides.expect ?? 'served',
  };
  return {
    ...probe,
    outcome: overrides.outcome,
    met: overrides.met ?? overrides.outcome === probe.expect,
  };
}

/** A port that answers from a script, and records what it was asked. */
function scriptedPort(
  answers: Record<string, TenantProbeObservation>,
  asked: string[] = [],
): TenantVerificationPort {
  return {
    async probe(probe) {
      asked.push(probe.id);
      return answers[probe.id] ?? { outcome: 'unreachable' };
    },
  };
}

/* ---------------------------------------------------------------------------------------------
 * The plan
 * ------------------------------------------------------------------------------------------- */

test('the plan is one positive probe and one negative control, and the control is the point', () => {
  const plan = buildTenantVerificationPlan(REALM);

  assert.equal(plan.length, 2);
  assert.deepEqual(
    plan.map((probe) => probe.expect),
    ['served', 'refused'],
  );
  assert.ok(plan[0].path.includes(REALM));
  assert.ok(plan[0].path.endsWith('/.well-known/openid-configuration'));
});

// THE CONTROL HAS TO BE UNOWNABLE, and this is the assertion that keeps it so. A suffix built only
// from legal slug characters could one day be a real customer's realm — and on the day it was, the
// control for the tenant it shadows would be SERVED, and every verification for that tenant would
// fail for a reason nobody could find in any log.
//
// MUTATION PROOF: change `VERIFICATION_CONTROL_SUFFIX` to `-absent-control` (a legal slug tail) and
// this goes red.
test('the negative control names a realm no tenant slug could ever be', () => {
  const control = `${REALM}${VERIFICATION_CONTROL_SUFFIX}`;
  assert.equal(
    TENANT_SLUG_PATTERN.test(control),
    false,
    'the control realm must be outside the grammar this service will ever mint or import',
  );
  assert.ok(buildTenantVerificationPlan(REALM)[1].path.includes(encodeURIComponent(control)));
});

/* ---------------------------------------------------------------------------------------------
 * The classifier
 * ------------------------------------------------------------------------------------------- */

test('a status is split into answered-yes, answered-no, and did-not-answer', () => {
  assert.equal(classifyProbeStatus(200), 'served');
  assert.equal(classifyProbeStatus(204), 'served');
  assert.equal(classifyProbeStatus(401), 'refused');
  assert.equal(classifyProbeStatus(403), 'refused');
  assert.equal(classifyProbeStatus(404), 'refused');
  assert.equal(classifyProbeStatus(500), 'unreachable');
  assert.equal(classifyProbeStatus(502), 'unreachable');
  assert.equal(classifyProbeStatus(503), 'unreachable');
});

// A 404 IS A VERDICT, NOT AN OUTAGE, and the distinction decides whether a tenant fails or parks.
// The realm not being there is the exact defect this canary exists to catch; smoothing it into
// `unreachable` would park every broken tenant forever instead of failing it.
//
// MUTATION PROOF: move 404 into the `unreachable` branch of `classifyProbeStatus` and this goes red.
test('a 404 on the tenant realm is a refusal, never an outage', () => {
  assert.equal(classifyProbeStatus(404), 'refused');
  assert.notEqual(classifyProbeStatus(404), 'unreachable');
});

// A REDIRECT IS NOT A PASS. A captive portal, a login wall or an ingress that bounces everything to
// one page all answer 3xx, and reading that as `served` is precisely how a canary certifies a realm
// that does not exist.
//
// MUTATION PROOF: make `classifyProbeStatus` return 'served' for `status < 400` and this goes red.
test('a redirect is not an answer', () => {
  assert.equal(classifyProbeStatus(301), 'unreachable');
  assert.equal(classifyProbeStatus(302), 'unreachable');
});

/* ---------------------------------------------------------------------------------------------
 * The fold — the three-way verdict
 * ------------------------------------------------------------------------------------------- */

test('every probe agreeing is the only route to verified', () => {
  const report = foldVerification([
    result({ outcome: 'served', expect: 'served' }),
    result({ outcome: 'refused', expect: 'refused' }),
  ]);
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.verified);
  assert.equal(report.reason, TENANT_VERIFICATION_REASONS.passed);
});

// THE EMPTY PLAN. `[].every(...)` is `true`, and a fold written the obvious way therefore reports a
// run that asked nothing as a run that proved everything. This repository has shipped that shape
// more than once (a SKIPPED baseline counted as a pass guarded 25 images with nothing).
//
// MUTATION PROOF: delete the `results.length === 0` branch from `foldVerification` and this goes red
// — an empty plan falls through every other branch and returns `verified`.
test('a plan that asked nothing is could-not-check, never verified', () => {
  const report = foldVerification([]);
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.couldNotCheck);
  assert.equal(report.reason, TENANT_VERIFICATION_REASONS.noProbes);
  assert.notEqual(report.verdict, TENANT_VERIFICATION_VERDICTS.verified);
});

test('a positive probe that was refused is a failure naming that probe', () => {
  const report = foldVerification([
    result({ id: 'tenant-realm-discovery', outcome: 'refused', expect: 'served' }),
    result({ outcome: 'refused', expect: 'refused' }),
  ]);
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.failed);
  assert.equal(report.reason, TENANT_VERIFICATION_REASONS.probeRefused);
  assert.equal(report.decidedBy, 'tenant-realm-discovery');
});

// THE CONTROL BEING SERVED IS A FAILURE EVEN THOUGH THE POSITIVE PASSED, and that is the whole
// reason the control is in the plan. A surface that answers 200 to a realm which cannot exist
// answers 200 to everything, so the positive probe beside it proves nothing.
//
// MUTATION PROOF: make `foldVerification` only consider probes whose `expect` is 'served' and this
// goes red — the run reports `verified` off a surface that certifies non-existent realms.
test('a control that was served fails the run even though the positive probe passed', () => {
  const report = foldVerification([
    result({ id: 'tenant-realm-discovery', outcome: 'served', expect: 'served' }),
    result({ id: 'absent-realm-control', outcome: 'served', expect: 'refused' }),
  ]);
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.failed);
  assert.equal(report.reason, TENANT_VERIFICATION_REASONS.controlServed);
  assert.equal(report.decidedBy, 'absent-realm-control');
});

// A PROVEN FAILURE BEATS AN OUTAGE, and the branch order is what makes it so. A probe that answered
// wrongly is a fact; a second probe timing out does not un-prove it, and demoting the run to
// `could-not-check` would park a genuinely broken tenant as though nobody had looked.
//
// MUTATION PROOF: swap the `disagreed` and `silent` branches in `foldVerification` and this goes red.
test('a definite disagreement outranks an unreachable probe beside it', () => {
  const report = foldVerification([
    result({ id: 'tenant-realm-discovery', outcome: 'refused', expect: 'served' }),
    result({ id: 'absent-realm-control', outcome: 'unreachable', expect: 'refused' }),
  ]);
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.failed);
  assert.equal(report.decidedBy, 'tenant-realm-discovery');
});

// ONE SILENT PROBE IS ENOUGH. A plan is a conjunction, and a conjunction with an unknown term is
// unknown — not true. The dangerous reading is the other one: the positive probe answered, so surely
// the tenant is fine? No — the probe that did not answer is the CONTROL, and without it the positive
// means nothing.
//
// MUTATION PROOF: make the `silent` branch require EVERY result to be unreachable and this goes red.
test('one unreachable probe makes the whole run could-not-check, even beside a passing one', () => {
  const report = foldVerification([
    result({ id: 'tenant-realm-discovery', outcome: 'served', expect: 'served' }),
    result({ id: 'absent-realm-control', outcome: 'unreachable', expect: 'refused' }),
  ]);
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.couldNotCheck);
  assert.equal(report.reason, TENANT_VERIFICATION_REASONS.unreachable);
  assert.equal(report.decidedBy, 'absent-realm-control');
  assert.notEqual(report.verdict, TENANT_VERIFICATION_VERDICTS.verified);
});

// `met` IS FALSE FOR AN UNREACHABLE PROBE, ALWAYS. If it were computed as "not obviously wrong", a
// silent probe expecting `refused` would satisfy its expectation by failing to answer — and the
// negative control, whose expectation IS `refused`, would be satisfied by an outage.
//
// MUTATION PROOF: in `runTenantVerification`, compute `met` as `observation.outcome !== 'served'` for
// a `refused` expectation and this goes red.
test('a control that did not answer has not been satisfied by not answering', async () => {
  const report = await runTenantVerification(
    buildTenantVerificationPlan(REALM),
    scriptedPort({
      'tenant-realm-discovery': { outcome: 'served', status: 200 },
      'absent-realm-control': { outcome: 'unreachable' },
    }),
  );
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.couldNotCheck);
  assert.equal(report.results[1].met, false);
});

/* ---------------------------------------------------------------------------------------------
 * The runner
 * ------------------------------------------------------------------------------------------- */

// MUTATION PROOF: make `runTenantVerification` return `verified` for an absent port and this goes red
// — which is the single most expensive defect shape in this repository, an absent result rendered as
// a passing one.
test('no port at all is could-not-check, and nothing was even asked', async () => {
  const report = await runTenantVerification(buildTenantVerificationPlan(REALM), undefined);
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.couldNotCheck);
  assert.equal(report.reason, TENANT_VERIFICATION_REASONS.notConfigured);
  assert.deepEqual(report.results, []);
});

// A THROWING ADAPTER IS AN OUTAGE, NOT A CRASH. `fetch` rejecting on DNS is the ordinary case; if it
// escaped, the engine would record `tenancy_unexpected_step_error` with a disposition nobody chose.
//
// MUTATION PROOF: remove the try/catch around `port.probe` in `runTenantVerification` and this goes
// red with the thrown error rather than an assertion failure.
test('a port that throws is an unreachable probe, not an unhandled rejection', async () => {
  const report = await runTenantVerification(buildTenantVerificationPlan(REALM), {
    async probe() {
      throw new Error('getaddrinfo ENOTFOUND keycloak');
    },
  });
  assert.equal(report.verdict, TENANT_VERIFICATION_VERDICTS.couldNotCheck);
  assert.equal(report.reason, TENANT_VERIFICATION_REASONS.unreachable);
  assert.equal(report.results.length, 2);
});

test('every probe in the plan is actually asked, in order', async () => {
  const asked: string[] = [];
  await runTenantVerification(
    buildTenantVerificationPlan(REALM),
    scriptedPort(
      {
        'tenant-realm-discovery': { outcome: 'served', status: 200 },
        'absent-realm-control': { outcome: 'refused', status: 404 },
      },
      asked,
    ),
  );
  assert.deepEqual(asked, ['tenant-realm-discovery', 'absent-realm-control']);
});

/* ---------------------------------------------------------------------------------------------
 * The HTTP adapter — the only part that would need a cluster, held to what it can be held to
 * ------------------------------------------------------------------------------------------- */

test('an unset base URL yields no port at all', () => {
  assert.equal(createHttpTenantVerificationPort({}), undefined);
  assert.equal(
    createHttpTenantVerificationPort({ [TENANCY_VERIFICATION_BASE_URL_ENV_KEY]: '   ' }),
    undefined,
  );
});

// A MALFORMED BASE MUST NOT BECOME `unreachable` BY THE BACK DOOR. Both resolve to
// `could-not-check`, but through different reasons and to different operator instructions: "nothing
// is configured" sends someone to the chart, "the surface did not answer" sends them to the network.
//
// MUTATION PROOF: delete the `new URL(...)` guard from `createHttpTenantVerificationPort` and this
// goes red — a garbage value produces a live port that throws on every probe.
test('a base URL that is not an absolute http(s) URL is treated as absent, not as broken', () => {
  for (const value of ['not-a-url', '/realms', 'ftp://keycloak', 'file:///etc/passwd']) {
    assert.equal(
      createHttpTenantVerificationPort({ [TENANCY_VERIFICATION_BASE_URL_ENV_KEY]: value }),
      undefined,
      value,
    );
  }
});

test('a configured base URL produces a port that probes under it and never follows a redirect', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const port = createHttpTenantVerificationPort(
    { [TENANCY_VERIFICATION_BASE_URL_ENV_KEY]: 'https://staging.example/auth/' },
    async (url, init) => {
      calls.push({ url, init });
      return { status: 200 } as Response;
    },
  );
  assert.ok(port);

  const [positive] = buildTenantVerificationPlan(REALM);
  const observation = await port.probe(positive);

  assert.deepEqual(observation, { outcome: 'served', status: 200 });
  assert.equal(calls.length, 1);
  // THE FULL URL, NOT A HOST PREFIX. This used to assert only
  // `url.startsWith('https://staging.example/')`, which is equally true of a URL that has thrown the
  // base's `/auth/` away — so the fixture implied a property the assertion did not hold, and the
  // truncation below went unseen for exactly that reason.
  assert.equal(
    calls[0].url,
    `https://staging.example/auth/realms/${REALM}/.well-known/openid-configuration`,
  );
  // MUTATION PROOF: drop `redirect: 'manual'` and this goes red. Following a redirect hands the
  // classifier the TARGET's status, which is how a login page answers 200 for an absent realm.
  assert.equal(calls[0].init?.redirect, 'manual');
});

// THE REPO'S OWN KEYCLOAK CONVENTION IS A BASE WITH A PATH PREFIX, AND IT WAS SILENTLY THROWN AWAY.
//
// `new URL('/realms/...', 'http://keycloak:8080/keycloak')` resolves to
// `http://keycloak:8080/realms/...` — an ABSOLUTE path replaces the base's path rather than nesting
// under it. Measured through the real port with an injected fetch before the fix: the `/keycloak`
// prefix was gone, so the positive probe AND its control both landed on a host root that 404s them.
// `foldVerification` reads a refused positive as `failed` and RETRYABLE, so the first cell wired
// with the conventional base would have spent its whole attempt budget and landed every new customer
// in a verification failure that names the REALM rather than the URL — the most expensive kind of
// wrong error message.
//
// MUTATION PROOF: delete the trailing-slash normalisation, or the leading-slash strip, in
// `createHttpTenantVerificationPort` and this goes red on both entries.
test('a base URL carrying a path prefix keeps it, for the positive probe and for the control', async () => {
  for (const [base, expectedPrefix] of [
    ['http://keycloak:8080/keycloak', 'http://keycloak:8080/keycloak/'],
    ['http://keycloak:8080/keycloak/', 'http://keycloak:8080/keycloak/'],
    ['http://keycloak:8080', 'http://keycloak:8080/'],
    ['http://keycloak:8080/', 'http://keycloak:8080/'],
    ['https://id.example/a/b', 'https://id.example/a/b/'],
  ] as const) {
    const calls: string[] = [];
    const port = createHttpTenantVerificationPort(
      { [TENANCY_VERIFICATION_BASE_URL_ENV_KEY]: base },
      async (url) => {
        calls.push(url);
        return { status: 200 } as Response;
      },
    );
    assert.ok(port, base);

    for (const probe of buildTenantVerificationPlan(REALM)) await port.probe(probe);

    assert.deepEqual(
      calls,
      [
        `${expectedPrefix}realms/${REALM}/.well-known/openid-configuration`,
        `${expectedPrefix}realms/${encodeURIComponent(`${REALM}${VERIFICATION_CONTROL_SUFFIX}`)}/.well-known/openid-configuration`,
      ],
      base,
    );
  }
});
