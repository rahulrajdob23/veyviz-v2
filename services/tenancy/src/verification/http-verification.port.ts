import {
  TENANCY_VERIFICATION_BASE_URL_ENV_KEY,
  classifyProbeStatus,
  type TenantProbeObservation,
  type TenantVerificationPort,
  type TenantVerificationProbe,
} from './tenant-verification';

/**
 * The one part of the canary that needs a cluster: an HTTP GET against the identity surface.
 *
 * Everything the verdict depends on lives in `tenant-verification.ts` and is driven by a fake in the
 * specs. This file has no rules in it — it turns a probe into a request and a response into an
 * outcome, and that is deliberately all, because it is the only part no unit test can prove.
 */

/**
 * Short, and short on purpose. This runs inside a saga step holding a renewable 60 s lease, and two
 * probes at five seconds each is the worst case. A generous timeout does not make a broken surface
 * answer; it only delays the park that tells an operator to go and look.
 */
const PROBE_TIMEOUT_MS = 5_000;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The verifier for this deployment, or `undefined` when there is none.
 *
 * `undefined` RATHER THAN A DEFAULT BASE URL, and this is the same decision `configuredCellId` makes
 * one step earlier for the same reason. A guessed default would point every cell at whatever address
 * happened to be right on the cell it was written for, and a probe against the WRONG identity
 * surface that happens to answer 200 is worse than no probe at all: it reports a tenant verified on
 * the strength of a stranger's realm list. An absent verifier resolves to `could-not-check`, which
 * parks the tenant visibly and is fixed by the deploy that supplies the key.
 *
 * WIRED AS OF THE RETRY-AND-PURGE LANE, and the paragraph that used to sit here is corrected rather
 * than deleted because it was the whole reason no customer had ever gone live. It read: "NOT WIRED
 * YET. No chart supplies `TENANCY_VERIFICATION_BASE_URL` — `tenancy-config` in
 * `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml` carries `TENANCY_CELL_ID`, `TENANCY_HOST`,
 * `TENANCY_MONGO_DB`, `TENANCY_PLAN_CATALOGUE` and `TENANCY_SERVICE_PORT` and nothing else that names
 * an identity surface. Until it lands, every `verify` step parks, loudly and recoverably, and NO
 * tenant reaches `ACTIVE` on a claim nobody checked." Every word of that was accurate and it held on
 * the live cell: every tenant reached `verify` and stopped there.
 *
 * BOTH rendered bundles now carry `TENANCY_VERIFICATION_BASE_URL: http://keycloak:8080/keycloak` —
 * the same address every other internal caller reads as `KEYCLOAK_BASE_URL`, which is why the
 * path-prefix normalisation below exists. `assertTenancyWiring` in
 * `tools/deploy/helm-runtime-chart.test.mjs` pins the value against the one `iam-service-config`
 * renders, so a cell cannot be deployed with the key dropped or pointed somewhere else.
 *
 * The `undefined` return is STILL the right answer for an unset key and is not dead code: a cell
 * rendered from an older chart, or a profile that overrides the ConfigMap, resolves here. It parks
 * rather than passing, which is the disposition that keeps an unchecked tenant out of `ACTIVE`.
 *
 * The URL is PARSED, not merely read. A value that is not an absolute `http`/`https` URL is treated
 * exactly like an absent one: a malformed base would otherwise become a request to a relative path
 * that throws inside the port on every probe, which resolves to `unreachable` — the same verdict by
 * a route that names the wrong cause and sends an operator looking at the network.
 */
export function createHttpTenantVerificationPort(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: FetchLike = fetch,
): TenantVerificationPort | undefined {
  const configured = env[TENANCY_VERIFICATION_BASE_URL_ENV_KEY]?.trim();
  if (!configured) return undefined;

  let base: URL;
  try {
    base = new URL(configured);
  } catch {
    return undefined;
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') return undefined;
  // A BASE WITH A PATH PREFIX KEEPS IT. `new URL('/realms/...', 'http://keycloak:8080/keycloak')`
  // resolves to `http://keycloak:8080/realms/...` — an absolute path REPLACES the base's path, and
  // `/keycloak` is this repo's own Keycloak convention. Measured through this port with an injected
  // fetch before the fix: the prefix was gone, so both the positive probe and its control landed on
  // a host root that 404s them, `foldVerification` read the refused positive as `failed` and
  // retryable, and the first cell wired with the conventional base would have burned its attempt
  // budget and landed every new customer in a verification failure naming the REALM rather than the
  // URL. Refusing such a base at construction was the other option and is worse: it turns the
  // repo's own convention into a permanent park.
  //
  // Normalised once, here, rather than in the plan: the plan states paths the way a reader wants to
  // read them and resolution is this file's whole job.
  if (!base.pathname.endsWith('/')) base.pathname = `${base.pathname}/`;

  return {
    async probe(probe: TenantVerificationProbe): Promise<TenantProbeObservation> {
      // Relative to the normalised base, so the prefix survives. `probe.path` is authored with a
      // leading slash because that is how a reader recognises a path; stripping it here is what
      // makes it a path UNDER the base rather than a replacement for it.
      const target = new URL(probe.path.replace(/^\/+/, ''), base).toString();
      const response = await fetchImpl(target, {
        method: 'GET',
        headers: { accept: 'application/json' },
        // NO REDIRECT FOLLOWING. `classifyProbeStatus` reads a 3xx as `unreachable` precisely
        // because something is in the path that this probe did not ask for; following it would hand
        // the classifier the redirect TARGET's status and let a captive portal or a login page
        // answer 200 for a realm that does not exist.
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      // THE BODY IS NEVER READ. It is a customer-facing identity document on a cross-tenant control
      // plane, and nothing in the verdict depends on it — the status alone answers both questions
      // the plan asks. Not reading it is also what keeps an unbounded response from being allocated
      // by a surface this pod does not control.
      return { outcome: classifyProbeStatus(response.status), status: response.status };
    },
  };
}
