/**
 * Who is a Veyviz operator, and where the operator console lives. Nothing else.
 *
 * A MODULE OF ITS OWN BECAUSE `middleware.ts` IMPORTS IT, and that is the whole reason for the split.
 * These four functions used to sit in `operator-portal.ts`, which imports `zod` and declares twenty
 * schemas — so pulling one predicate into the Edge middleware pulled all of that into the bundle that
 * runs in front of every request in the product. Nothing else in middleware's graph reaches `zod`
 * today, and this file has no imports at all.
 *
 * `operator-portal.ts` RE-EXPORTS all four, so every existing caller is unchanged and there is still
 * exactly ONE notion of who an operator is. Two notions able to disagree is the defect class this
 * repository keeps finding, and `app-shell.spec.ts` names it explicitly.
 */

/**
 * The realm a Veyviz operator signs into. There is no default.
 *
 * An unset key means the console is off for everyone, including operators — a portal that defaults to
 * "the first realm we can think of" would open a cross-tenant screen on any cell whose deployment
 * forgot the key. The cell's primary realm (`tenant.id` in the Helm values) is the intended value; it
 * is supplied by deployment, not guessed here.
 */
export function platformOperatorRealm(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const configured = env.PLATFORM_OPERATOR_REALM?.trim();
  return configured ? configured : null;
}

/** True only for a session whose realm is the configured operator realm. Fail-closed. */
export function isPlatformOperatorTenant(
  tenant: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const operatorRealm = platformOperatorRealm(env);
  if (!operatorRealm) {
    return false;
  }
  return typeof tenant === 'string' && tenant.trim() === operatorRealm;
}

/** The one URL prefix the operator console occupies. Locale segments are stripped before asking. */
export const PLATFORM_AREA_PREFIX = '/platform';

/**
 * The staff screen, derived from the prefix rather than spelled again.
 *
 * It lives HERE, beside the prefix, so `confineOperatorSession` keeps admitting it for free: the
 * confinement asks `isPlatformAreaPath`, and a screen declared outside this file could be added at a
 * path that answer does not cover — which would bounce staff off their own screen.
 *
 * The URL says `staff` and the API says `operators`. Deliberate: `operator` is what the permission
 * keys and the realm call this audience, and the audience calls itself the people who work here.
 */
export const PLATFORM_STAFF_PATH = `${PLATFORM_AREA_PREFIX}/staff`;

/**
 * True when a locale-stripped pathname belongs to the operator console.
 *
 * Exact, or followed by `/` — never `startsWith` alone. A product route called `/platformer` would
 * otherwise be read as console territory, and the confinement below decides where a staff session is
 * ALLOWED to be, so a loose match there would quietly widen it.
 */
export function isPlatformAreaPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === PLATFORM_AREA_PREFIX || pathname.startsWith(`${PLATFORM_AREA_PREFIX}/`);
}

/**
 * Where a staff session belongs when it asks for a path — `null` meaning "leave it alone".
 *
 * THE CLASS, NOT THE INSTANCE. The owner's report was "clicking the logo icon shouldn't show the
 * dashboard tab and access denied". The logo is one link; the class is that a staff session can arrive
 * at any of twenty-one customer routes and be refused there — by `PlatformRealmGuard`, which confines
 * the operator realm to `/api/platform/**` and is correct to. Patching the logo leaves the other twenty
 * destinations, and every future one.
 *
 * So arrival is refused rather than links being audited: a staff session that asks for a customer route
 * is sent to the console instead, before the customer screen renders.
 *
 * FAIL-OPEN BY CONSTRUCTION, DELIBERATELY, AND STATED SO IT IS NOT MISREAD AS AN OVERSIGHT. The realm
 * is read from configuration; a cell that has not set it, or a runtime that cannot read it, yields no
 * operator realm, so `isPlatformOperatorTenant` is false and this returns `null` — every customer keeps
 * their product. The failure mode is "staff are not redirected", never "a customer is locked out of the
 * product". This is a navigation courtesy on top of an authorization fence that lives on the gateway;
 * it is not the fence, and it must never become the thing a customer's access depends on.
 */
export function confineOperatorSession(
  sessionRealm: string | null | undefined,
  pathname: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!isPlatformOperatorTenant(sessionRealm, env)) {
    return null;
  }
  return isPlatformAreaPath(pathname) ? null : PLATFORM_AREA_PREFIX;
}
