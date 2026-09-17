import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const SUSPENSION_CHECK_TIMEOUT_MS = 2_000;

/**
 * Has an operator suspended the customer this access token belongs to? (pack 06 WI-1)
 *
 * WHY THE WEB HAS TO ASK AT ALL. The browser sign-in does not pass through the api-gateway: the
 * edge routes `/api/auth` to this app and `/keycloak` to Keycloak, and neither knows anything about
 * tenant lifecycle. Keycloak will happily authenticate a suspended customer and refresh their token
 * for as long as they like. So the two places the gateway is NOT downstream — the sign-in itself and
 * `/api/live/credentials`, which mints TURN credentials here rather than proxying — have to ask.
 *
 * IT ASKS THE GATEWAY WITH THE USER'S OWN TOKEN, which is where the answer already lives: the
 * gateway reads the published tenant catalog and answers 403 with the stable code
 * `tenant_suspended`. No second copy of the rule, no credential of our own, and nothing about any
 * principal other than the one at the door. `services/signaling` does the same thing for the same
 * reason — three copies of ten lines, in three packages that cannot depend on each other, is
 * cheaper than a shared library and a dependency edge in each direction.
 *
 * TRUE ONLY ON A DEFINITE ANSWER. An unreachable, timed-out or unreadable gateway returns false and
 * the customer is served, which is the same call the gateway itself makes on an unreadable catalog:
 * a control-plane outage must not lock every paying customer out of a cell.
 */
export async function isTenantSuspended(accessToken: string | undefined): Promise<boolean> {
  const token = accessToken?.trim();
  if (!token) return false;

  let response: Response;
  try {
    response = await fetch(`${resolveCoreApiBase()}/api/iam/me`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(SUSPENSION_CHECK_TIMEOUT_MS),
    });
  } catch {
    return indeterminate('unreachable');
  }

  // A DEFINITE ANSWER IS A 2xx OR THE 403. Everything else - a 500, a 502 from a restarting pod, a
  // 401 on a token Keycloak minted seconds ago - is the gateway failing to answer, not the gateway
  // saying "not suspended", and it used to return the same silent `false` as a healthy 200.
  // `services/signaling` has always classified every non-OK response as unavailable and logged it;
  // this is the web half finally behaving the same way.
  if (!response.ok && response.status !== 403) {
    return indeterminate('not_answered', response.status);
  }
  if (response.status !== 403) return false;

  try {
    const body = (await response.json()) as { code?: unknown };
    // The stable code, never the sentence: the sentence is translated and the code is not.
    return body?.code === 'tenant_suspended';
  } catch {
    return indeterminate('unreadable_refusal');
  }
}

/**
 * We served, and we do not know whether we should have.
 *
 * THE VERDICT IS UNCHANGED ON PURPOSE — still `false`, still served. Refusing on an unanswered check
 * turns a gateway blip into a sign-in outage for every customer on the cell, which is a strictly
 * larger fault than one suspended customer served a few seconds longer.
 *
 * WHAT CHANGES IS THAT IT IS NO LONGER SILENT. A definite 200 and a two-second timeout used to
 * produce the same `false` with nothing to tell them apart, so "a suspended customer cannot sign in"
 * and "a suspended customer signed in because the gateway did not answer" looked identical in the
 * logs. `services/signaling` already distinguishes these through its own
 * `principal_permissions_unresolved` warning; this is the web half of the same signal.
 */
function indeterminate(
  reason: 'unreachable' | 'unreadable_refusal' | 'not_answered',
  status?: number,
): false {
  console.warn(
    JSON.stringify({
      event: 'tenant_suspension_check_indeterminate',
      reason,
      ...(status === undefined ? {} : { status }),
      served: true,
    }),
  );
  return false;
}
