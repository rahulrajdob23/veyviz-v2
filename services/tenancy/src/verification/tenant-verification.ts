/**
 * Pack 03 WI-5's verification canary, as a library the saga step calls in-process.
 *
 * WI-5's first line is the reason this file exists: "Convert the manual proof scripts
 * (`tools/product-proof/*`, currently CLI-only and wired to nothing — C15) into libraries callable
 * by a tenancy verification job." What was portable out of those scripts is the SHAPE, not the
 * bytes: they are `.mjs` CLIs that shell out to `ffprobe` and drive Playwright, and a NestJS service
 * cannot import from `tools/` at runtime — nothing under `tools/` is in any service's build.
 *
 * What IS ported, and it is the part that carries the value:
 *
 * - the outcome CLASSIFIER. `check-service-client-hd-ai-stream.mjs`'s `classifyHttpFailure` splits a
 *   response into "the surface answered and refused" and "the surface did not answer", and that
 *   split is the whole reason a canary can be honest. `classifyProbeStatus` below is that rule,
 *   narrowed to the two things a verifier needs to tell apart.
 * - the POSITIVE/NEGATIVE probe pair. `product-data-plane-dependency-proof.mjs` runs a probe list
 *   and folds it into one verdict; WI-5 asks for the same with a wrong-tenant negative. The plan
 *   below is that, at the one surface this control plane can honestly reach.
 * - the INJECTED transport. Both scripts take a `fetchImpl` so they can be driven without a network.
 *   Here that is `TenantVerificationPort`, so every rule in this file is unit-testable and only the
 *   adapter needs a cluster.
 *
 * THE TRI-STATE IS THE POINT, AND IT IS NOT A CONVENIENCE. `could-not-check` is a THIRD answer, not
 * a flavour of either other one:
 *
 * - reporting it as `verified` is this repository's most expensive recurring defect — an absent
 *   result rendered as a passing one (a SKIPPED baseline counted as a pass guarded 25 images with
 *   nothing; `helm --wait` reported a crash-looping operator healthy). A tenant activated because
 *   nobody could check it is a customer handed a workspace nobody proved works.
 * - reporting it as `failed` is the opposite lie and costs the tenant its retry budget: eight
 *   attempts spent on an unreachable verifier end in `PROVISIONING_FAILED`, which the claim query
 *   never selects again, so the deploy or recovery that would have fixed it moves nothing.
 *
 * So the step maps it to a PARK, and the tenant reads as "Waiting (needs operator attention)" on the
 * operator console — never as an indefinite provisioning spinner. See the `verify` step.
 */

/** The three answers a verification run may reach, and there is no fourth. */
export const TENANT_VERIFICATION_VERDICTS = {
  verified: 'verified',
  failed: 'failed',
  couldNotCheck: 'could-not-check',
} as const;

export type TenantVerificationVerdict =
  (typeof TENANT_VERIFICATION_VERDICTS)[keyof typeof TENANT_VERIFICATION_VERDICTS];

/**
 * WHY a run reached the verdict it did, as a closed set.
 *
 * Deliberately NOT the operator-facing detail token. `TENANCY_DETAIL_CODES` is the engine's closed
 * vocabulary for a cross-tenant timeline and the engine is its only author; this library states the
 * fact and the engine names it, so widening one cannot silently widen the other.
 */
export const TENANT_VERIFICATION_REASONS = {
  /** Every probe answered, and answered the way the plan required. */
  passed: 'passed',
  /** A probe that had to be SERVED was refused. The tenant's own surface said no. */
  probeRefused: 'probe-refused',
  /** A probe that had to be REFUSED was served. The control passed, so the positive proves nothing. */
  controlServed: 'control-served',
  /** A probe did not answer at all. Nothing was disproved and nothing was proved. */
  unreachable: 'unreachable',
  /** This deployment has no verifier wired into it, so no probe was even attempted. */
  notConfigured: 'not-configured',
  /** A plan with no probes in it. Vacuous, and vacuous is never `verified`. */
  noProbes: 'no-probes',
} as const;

export type TenantVerificationReason =
  (typeof TENANT_VERIFICATION_REASONS)[keyof typeof TENANT_VERIFICATION_REASONS];

/** What one probe expects of the surface it names. Two values, because a probe is a yes/no question. */
export type TenantVerificationExpectation = 'served' | 'refused';

export type TenantVerificationProbe = {
  /**
   * An operator-safe token. It reaches a cross-tenant operation timeline through the step's detail,
   * so it is a name we wrote, never a URL and never anything derived from tenant data.
   */
  id: string;
  /** Absolute path on the verifier base. Never a full URL — the base is the adapter's, not the plan's. */
  path: string;
  expect: TenantVerificationExpectation;
};

/**
 * THREE outcomes, and the third is what makes the whole file honest.
 *
 * `refused` means the surface answered and said no. `unreachable` means it did not answer — a
 * timeout, a connection failure, a 5xx, anything from which nothing may be concluded. Collapsing
 * them (which a bare `ok: boolean` forces) turns an outage into a verdict, in whichever direction
 * the boolean happens to fall.
 */
export type TenantProbeOutcome = 'served' | 'refused' | 'unreachable';

export type TenantProbeObservation = {
  outcome: TenantProbeOutcome;
  /** The HTTP status, when there was one. Diagnostic only; nothing branches on it after this file. */
  status?: number;
};

/**
 * The seam the cluster lives behind.
 *
 * One method, and it takes a probe rather than a URL, so the adapter owns the base address and the
 * plan owns the question. A spec drives the whole of this file with a four-line fake and no network.
 */
export interface TenantVerificationPort {
  probe(probe: TenantVerificationProbe): Promise<TenantProbeObservation>;
}

export type TenantVerificationResult = TenantVerificationProbe &
  TenantProbeObservation & {
    /** Did the observation match the expectation? False for `unreachable`, always. */
    met: boolean;
  };

export type TenantVerificationReport = {
  verdict: TenantVerificationVerdict;
  reason: TenantVerificationReason;
  /** The probe that decided the verdict, absent when every probe agreed. */
  decidedBy?: string;
  results: TenantVerificationResult[];
};

export const TENANCY_VERIFICATION_BASE_URL_ENV_KEY = 'TENANCY_VERIFICATION_BASE_URL';

/** Nest injection token for the port. The engine takes it `@Optional()`; absent is `could-not-check`. */
export const TENANT_VERIFICATION_PORT = Symbol('TENANT_VERIFICATION_PORT');

/**
 * The suffix that makes the negative control a realm nobody can ever own.
 *
 * `TENANT_SLUG_PATTERN` is a DNS label — lowercase alphanumerics and inner hyphens — so a `.` cannot
 * appear in any slug this service will mint or import. That is what makes the control collision-free
 * BY GRAMMAR rather than by hoping: a suffix built only of legal slug characters could one day be a
 * real customer, and the day it was, this control would be served and every verification for the
 * tenant it shadows would fail for a reason nobody could find.
 */
export const VERIFICATION_CONTROL_SUFFIX = '.absent-control';

/**
 * The probe plan for one tenant, at the one surface this control plane can honestly reach today.
 *
 * WI-5 asks for a positive per enabled module and a wrong-tenant negative on every surface probed.
 * What is reachable from the tenancy pod, in-process, without inventing a principal it has no way to
 * authenticate as, is the tenant's OWN realm discovery document — WI-5's "auth config resolves", and
 * the first thing that is true of a working tenant and false of a half-built one.
 *
 * THE CONTROL IS NOT DECORATION AND IT IS NOT THE WRONG-TENANT PROBE. It is what makes the positive
 * mean anything: an ingress that answers 200 to every path under `/realms/`, a captive portal, or a
 * misrouted service would serve the positive probe just as happily, and the run would report a realm
 * that does not exist as verified. A sibling path that MUST 404 is the cheapest disproof of that,
 * and it costs one request.
 *
 * WHAT THIS IS NOT, said plainly rather than left to be assumed: it is not the per-module positive
 * sweep or the cross-tenant 403 sweep WI-5 describes in full. Both need a probe PRINCIPAL — a
 * credential for this tenant and a credential for another — and nothing mints one for a tenant that
 * is seconds old. The step is built to take more probes without changing shape: add them here.
 */
export function buildTenantVerificationPlan(realm: string): TenantVerificationProbe[] {
  const discovery = (name: string) =>
    `/realms/${encodeURIComponent(name)}/.well-known/openid-configuration`;
  return [
    { id: 'tenant-realm-discovery', path: discovery(realm), expect: 'served' },
    {
      id: 'absent-realm-control',
      path: discovery(`${realm}${VERIFICATION_CONTROL_SUFFIX}`),
      expect: 'refused',
    },
  ];
}

/**
 * A response status, split the one way that matters: did the surface ANSWER, and what did it say?
 *
 * Ported from `classifyHttpFailure` in `tools/product-proof/check-service-client-hd-ai-stream.mjs`,
 * narrowed to the two questions a verifier asks. That function's finer taxonomy (`auth_failed`,
 * `publisher_absent`, `media_server_unavailable`) exists to tell an operator which media component
 * broke; here every one of those collapses into "answered and said no" or "did not answer", because
 * a verdict must not depend on which flavour of no came back.
 *
 * - 2xx — served.
 * - 3xx — UNREACHABLE, not served. The adapter does not follow redirects, so a 3xx means something
 *   is in the path that this probe did not ask for and cannot interpret. Reading it as a served
 *   answer is exactly how a captive portal passes a canary.
 * - 4xx — refused. The surface answered. A 404 from the positive probe is the realm not being there,
 *   which is a real failure and must not be smoothed into an outage.
 * - 5xx, and anything else — unreachable. The surface is broken, which says nothing about the realm.
 */
export function classifyProbeStatus(status: number): TenantProbeOutcome {
  if (status >= 200 && status < 300) return 'served';
  if (status >= 400 && status < 500) return 'refused';
  return 'unreachable';
}

/**
 * Fold the observations into one verdict, and the ORDER OF THE THREE BRANCHES IS THE RULE.
 *
 * 1. An empty plan is `could-not-check`, never `verified`. A run that asked nothing has proved
 *    nothing, and `[].every(...)` is `true` — the exact shape that has already shipped a vacuous
 *    pass in this repository more than once.
 * 2. A DEFINITE disagreement wins over an outage. If one probe answered and answered wrongly, the
 *    verdict is `failed` even if another probe was unreachable: a proven failure is a fact, and a
 *    second probe timing out does not un-prove it.
 * 3. Only then does an unreachable probe make the whole run `could-not-check`. One probe that did
 *    not answer is enough — a plan is a conjunction, and a conjunction with an unknown term is
 *    unknown, not true.
 */
export function foldVerification(results: TenantVerificationResult[]): TenantVerificationReport {
  if (results.length === 0) {
    return {
      verdict: TENANT_VERIFICATION_VERDICTS.couldNotCheck,
      reason: TENANT_VERIFICATION_REASONS.noProbes,
      results,
    };
  }

  const disagreed = results.find((result) => !result.met && result.outcome !== 'unreachable');
  if (disagreed) {
    return {
      verdict: TENANT_VERIFICATION_VERDICTS.failed,
      reason:
        disagreed.expect === 'served'
          ? TENANT_VERIFICATION_REASONS.probeRefused
          : TENANT_VERIFICATION_REASONS.controlServed,
      decidedBy: disagreed.id,
      results,
    };
  }

  const silent = results.find((result) => result.outcome === 'unreachable');
  if (silent) {
    return {
      verdict: TENANT_VERIFICATION_VERDICTS.couldNotCheck,
      reason: TENANT_VERIFICATION_REASONS.unreachable,
      decidedBy: silent.id,
      results,
    };
  }

  return {
    verdict: TENANT_VERIFICATION_VERDICTS.verified,
    reason: TENANT_VERIFICATION_REASONS.passed,
    results,
  };
}

/**
 * Run a plan through a port and fold it. The whole canary, in one call the step can make.
 *
 * AN ABSENT PORT IS `could-not-check`, NOT A SKIP AND NOT A PASS. A cell with no verifier wired into
 * it has proved nothing about the tenant, and the honest record of that is a parked operation an
 * operator can see — the same disposition, and for the same reason, as an unset `TENANCY_CELL_ID`.
 *
 * A PORT THAT THROWS IS `unreachable`, NOT A CRASH. An adapter is allowed to fail; a `fetch` that
 * rejects on DNS is the ordinary case, not an exceptional one, and letting it escape would turn
 * every network blip into an unexpected step error whose disposition nobody chose.
 *
 * Probes run in SEQUENCE rather than in parallel. Two requests, on a control plane whose in-flight
 * population is measured in tens; concurrency here would buy milliseconds and cost the property that
 * the control's answer is observed under the same conditions as the positive's.
 */
export async function runTenantVerification(
  plan: readonly TenantVerificationProbe[],
  port: TenantVerificationPort | undefined,
): Promise<TenantVerificationReport> {
  if (!port) {
    return {
      verdict: TENANT_VERIFICATION_VERDICTS.couldNotCheck,
      reason: TENANT_VERIFICATION_REASONS.notConfigured,
      results: [],
    };
  }

  const results: TenantVerificationResult[] = [];
  for (const probe of plan) {
    let observation: TenantProbeObservation;
    try {
      observation = await port.probe(probe);
    } catch {
      observation = { outcome: 'unreachable' };
    }
    results.push({
      ...probe,
      ...observation,
      met: observation.outcome === probe.expect,
    });
  }
  return foldVerification(results);
}
