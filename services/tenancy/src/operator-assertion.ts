import { ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import { TENANCY_ERROR_CODES } from './tenancy.service';

/**
 * WHO APPROVED, PROVEN — not asserted by whoever holds the shared service token.
 *
 * THE HOLE THIS CLOSES. `PlatformCommandGuard` authenticates the *caller service*: one shared
 * secret, mounted into the gateway, checked in constant time. That is service authentication and it
 * is doing its job. It is not, and cannot be, an authorization decision about a *human*: anything
 * that reaches this service across the internal boundary holding that one secret — a gateway bug, a
 * compromised gateway pod, a cell deployed without the intended NetworkPolicy — could previously
 * send `{ id: <any tenant>, actorId: 'whoever' }` and both approve the tenant and choose the name
 * that lands in `approvedBy`. The one durable record of who authorised a provision was a string the
 * caller made up.
 *
 * REUSED, NOT INVENTED. This is the same mechanism `services/forensics` already runs
 * (`src/domains/internal-service-jwt.ts`): the gateway mints a short-lived HS256 assertion carrying
 * the authenticated operator in `requestedBy`, and the owner service verifies it and reads identity
 * from the verified claims rather than from the payload. Same claim names, same env-key layout,
 * same failure posture. The only deliberate differences are stated below.
 *
 * DIFFERENCE 1 — SEPARATE FIELD, NOT `internalToken`. Forensics puts the JWT *in* `internalToken`,
 * because every forensics command takes one. Here the shared token stays exactly where it is, on
 * every platform command, and the assertion is an additional field on the one command that needs
 * it. Overloading `internalToken` would mean exempting `tenancy.tenant.approve` from the class-level
 * guard, and that guard's whole value is that a handler written later cannot be written without it.
 * Both checks now run: the gateway proves it is the gateway, and the assertion proves a named human
 * with `platform.tenants.approve` asked for this specific tenant.
 *
 * DIFFERENCE 2 — `node:crypto`, NOT `jose`. `@veyviz/tenancy` does not depend on `jose` and this is
 * not worth a new dependency in the workspace lockfile: HS256 verification is one HMAC and one
 * constant-time compare. The classic JWT traps are closed by construction rather than by
 * configuration — the algorithm is HARDCODED and the header `alg` is only ever compared against it,
 * never used to select one, so `alg: none` and RS256->HS256 key confusion have nowhere to land.
 *
 * THE GATEWAY HALF AND THE DEPLOYMENT SECRET are specified in
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md`. Neither exists yet,
 * so approval fails closed on every cell until they land — which is stated there rather than
 * softened.
 *
 * WHAT THIS DOES NOT DO, on purpose:
 *
 * - It does not call IAM to re-resolve the operator's permissions. The gateway is the permission
 *   authority (`@RequirePermission`, `PermissionsGuard`, `PlatformRealmGuard`) and the assertion is
 *   its signed statement that it made that decision, scoped to one command and one target. A second
 *   authoritative resolve here would put the entitlement decision in two services and make every
 *   approval depend on IAM being up.
 * - It does not track `jti` to make an assertion single-use. Approval is idempotent at the store —
 *   `approveTenant` is a CAS on `approvedBy` being absent — so replaying an assertion inside its own
 *   short lifetime re-approves the tenant it already named, with the operator it already named.
 *   Nothing new is granted and no second record is written.
 *
 * WHAT "SHORT-LIVED" ACTUALLY MEANS HERE, stated exactly because a previous report of this file
 * overstated it. An assertion is accepted only while THIS verifier's own clock says it has not
 * expired, and only if it expires no more than `maxTtlSeconds` (300, hard-capped — configuration
 * cannot raise it) ahead of that same clock. So the window in which any one assertion can be
 * replayed is at most 300 seconds of verifier time, whatever the issuer put in `iat`/`exp` and
 * whatever the skew tolerance is set to. Clock skew is allowed ONLY on the leading edge (`iat` and
 * `nbf` slightly in the future, which a marginally fast gateway clock produces legitimately); it is
 * deliberately NOT allowed past `exp`, because that is the edge that lengthens a stolen ticket's
 * life. The earlier shape read the lifetime off `exp - iat` — both issuer-controlled — and allowed
 * skew past expiry, which made the real ceiling roughly 1,140 seconds rather than 300.
 */

/** What the caller must prove before an approval is allowed to touch Mongo. */
export type OperatorAssertionRequirement = {
  /** The command the assertion was minted for. Bound so one command's ticket cannot drive another. */
  command: string;
  /** The platform permission the gateway states it checked. */
  permission: string;
  /** The tenant aggregate id this call will act on. Bound so a ticket cannot be replayed at another tenant. */
  targetTenantId: string;
};

export type VerifiedOperator = {
  /** The authenticated operator's subject. THIS is what lands on `approvedBy`. */
  actorId: string;
};

type AssertionKey = { kid?: string; secret: string };

type AssertionConfig = {
  issuer: string;
  audience: string;
  subject: string;
  clockSkewSeconds: number;
  maxTtlSeconds: number;
  keys: AssertionKey[];
};

const ENV_PREFIX = 'TENANCY_OPERATOR_ASSERTION';
const DEFAULT_ISSUER = 'veyviz-api-gateway';
const DEFAULT_AUDIENCE = 'veyviz-tenancy-service';
const DEFAULT_SUBJECT = 'api-gateway';
const DEFAULT_CLOCK_SKEW_SECONDS = 15;
/**
 * "Short-lived" enforced by the verifier, not trusted from the issuer. A gateway bug that minted a
 * year-long approval ticket would otherwise be indistinguishable from a correct one.
 *
 * `MAX_TTL_CEILING_SECONDS` is the hard cap: `_MAX_TTL_SEC` can lower this number and cannot raise
 * it. A deployment cannot configure its way to a longer-lived approval ticket.
 */
const DEFAULT_MAX_TTL_SECONDS = 300;
const MAX_TTL_CEILING_SECONDS = 300;

/**
 * SIZE BEFORE PARSE. Everything below is applied to the raw string, before a single base64 or JSON
 * decode: the adversary this mechanism is written against already holds the shared internal token,
 * so it can reach this function at will, and unbounded decode-then-parse on the tenancy control
 * plane is an availability attack on every tenant saga rather than a forgery.
 *
 * The numbers are generous multiples of what the gateway actually mints (`l1-3.md` part 2: a
 * fixed claim set with one subject and one email) and are still far too small to be worth
 * allocating.
 */
const MAX_ASSERTION_CHARS = 4096;
const MAX_HEADER_SEGMENT_CHARS = 512;
const MAX_CLAIMS_SEGMENT_CHARS = 2048;
/** HMAC-SHA256 is 32 bytes, which is exactly 43 unpadded base64url characters. Never more or less. */
const SIGNATURE_SEGMENT_CHARS = 43;

/**
 * Unpadded base64url, and the only spelling accepted.
 *
 * `Buffer.from(s, 'base64url')` is permissive: it takes padding, standard-alphabet `+`/`/`,
 * embedded whitespace and non-canonical trailing bits, and several distinct strings therefore
 * decode to the same bytes. That is not an authorization bypass — the MAC still has to match — but
 * it means one assertion has many spellings, and anything downstream that ever keys on the token
 * text (a replay cache, a log-line dedupe, an audit comparison) would see them as different
 * tokens. One canonical spelling costs a regex and a round-trip.
 */
const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Deliberately says nothing about WHICH key source was tried or why it failed. An operator
 * diagnosing a rotation reads the pod's own logs and its mounts; a caller across the RPC boundary
 * learns only that this service cannot verify an assertion right now.
 */
const UNUSABLE_KEYS = 'operator assertions cannot be verified by this service';

/**
 * Verifies the assertion and returns the operator it names. Throws `ForbiddenException` otherwise,
 * ALWAYS before the caller has done anything: this is called ahead of the service, so a refusal on
 * any path here means no Mongo read and no Mongo write happened.
 *
 * Fails closed when nothing is configured. A cell whose values file has no assertion secret cannot
 * approve tenants at all, which is the correct direction to fail in: the alternative is a cell where
 * the check silently degrades to "the shared token is enough", which is the defect being fixed.
 */
export function requireOperatorAssertion(
  payload: { operatorAssertion?: unknown } | undefined,
  requirement: OperatorAssertionRequirement,
): VerifiedOperator {
  const token =
    typeof payload?.operatorAssertion === 'string' ? payload.operatorAssertion.trim() : '';
  if (!token) refuse('an operator assertion is required');
  // BEFORE ANY DECODE. Nothing below this line allocates on a caller-controlled length.
  if (token.length > MAX_ASSERTION_CHARS) refuse('the operator assertion is malformed');

  const segments = token.split('.');
  if (segments.length !== 3) refuse('the operator assertion is malformed');
  const [headerSegment, claimsSegment, signatureSegment] = segments;
  if (
    headerSegment.length > MAX_HEADER_SEGMENT_CHARS ||
    claimsSegment.length > MAX_CLAIMS_SEGMENT_CHARS ||
    signatureSegment.length !== SIGNATURE_SEGMENT_CHARS ||
    !isCanonicalBase64Url(headerSegment) ||
    !isCanonicalBase64Url(claimsSegment) ||
    !isCanonicalBase64Url(signatureSegment)
  ) {
    refuse('the operator assertion is malformed');
  }

  const config = readAssertionConfig();
  // The header is the only thing parsed before the signature is checked, and it is parsed under
  // `MAX_HEADER_SEGMENT_CHARS`. The claims are not read until the MAC has verified.
  const header = decodeSegment(headerSegment);
  if (!header) refuse('the operator assertion is malformed');

  // Hardcoded, never selected from the token. `alg: none` and algorithm confusion are refused here.
  if (header.alg !== 'HS256')
    refuse('the operator assertion is not signed with an accepted algorithm');

  const kid = typeof header.kid === 'string' ? header.kid.trim() : '';
  const candidates = kid ? config.keys.filter((key) => key.kid === kid) : config.keys;
  if (!candidates.length) refuse('the operator assertion names an unknown signing key');
  if (!signatureMatches(`${headerSegment}.${claimsSegment}`, signatureSegment, candidates)) {
    refuse('the operator assertion signature is invalid');
  }

  const claims = decodeSegment(claimsSegment);
  if (!claims) refuse('the operator assertion is malformed');

  assertFreshness(claims, config);
  assertClaims(claims, requirement, config);

  const requestedBy = isRecord(claims.requestedBy) ? claims.requestedBy : undefined;
  const actorId = typeof requestedBy?.sub === 'string' ? requestedBy.sub.trim() : '';
  if (!actorId) refuse('the operator assertion names no operator');
  // A machine identity must never stand in for a human approving a tenant. Absent is refused too:
  // an unstated principal type is not a stated human one.
  if (requestedBy?.principalType !== 'user') {
    refuse('the operator assertion was not issued for a human operator');
  }

  return { actorId };
}

/**
 * THE LIFETIME IS THE VERIFIER'S, NOT THE ISSUER'S.
 *
 * `exp - iat` is two issuer-controlled numbers, so a check written only against their difference
 * measures nothing an issuer cannot choose. The binding rule is therefore `exp` against THIS
 * service's clock: an assertion may live at most `maxTtlSeconds` (300, hard-capped) forward of
 * now, and not one second past `exp`. `exp - iat` is still checked, because an incoherent pair is
 * a broken issuer worth refusing loudly, but it is no longer the thing that bounds the window.
 *
 * Skew is allowed only where a legitimately-minted assertion needs it — `iat`/`nbf` slightly ahead
 * of us — and never past `exp`, which would hand every assertion the skew tolerance as extra life.
 */
function assertFreshness(claims: Record<string, unknown>, config: AssertionConfig) {
  const now = Math.floor(Date.now() / 1000);
  const exp = numberClaim(claims.exp);
  const iat = numberClaim(claims.iat);

  if (exp === undefined) refuse('the operator assertion does not expire');
  if (now > exp) refuse('the operator assertion has expired');
  if (exp - now > config.maxTtlSeconds)
    refuse('the operator assertion is longer-lived than allowed');
  if (iat === undefined) refuse('the operator assertion carries no issue time');
  if (iat > exp) refuse('the operator assertion expires before it was issued');
  if (iat > now + config.clockSkewSeconds) refuse('the operator assertion is issued in the future');
  if (exp - iat > config.maxTtlSeconds)
    refuse('the operator assertion is longer-lived than allowed');
  // A `nbf` we cannot read is not an absent one. Treating `"9999999999"` as unset accepted a
  // not-yet-valid assertion on the strength of the claim being the wrong TYPE. JSON cannot produce
  // `undefined`, so anything present — including `null` — must parse as a number or be refused.
  if (claims.nbf !== undefined) {
    const nbf = numberClaim(claims.nbf);
    if (nbf === undefined) refuse('the operator assertion has an unreadable not-before');
    if (nbf > now + config.clockSkewSeconds) refuse('the operator assertion is not valid yet');
  }
}

function assertClaims(
  claims: Record<string, unknown>,
  requirement: OperatorAssertionRequirement,
  config: AssertionConfig,
) {
  if (claims.iss !== config.issuer)
    refuse('the operator assertion was not issued by this platform');
  if (claims.sub !== config.subject) refuse('the operator assertion has an unexpected subject');
  if (!audienceMatches(claims.aud, config.audience)) {
    refuse('the operator assertion was not minted for this service');
  }
  if (claims.tokenUse !== 'internal_service')
    refuse('the operator assertion has the wrong token use');
  // Command, permission and target together. Any one of them missing turns the assertion into a
  // bearer ticket for the whole command surface, which is what a stolen one would be used as.
  if (claims.purpose !== requirement.command)
    refuse('the operator assertion is for a different command');
  if (claims.permission !== requirement.permission) {
    refuse('the operator assertion does not carry the required permission');
  }
  if (claims.tenantId !== PLATFORM_TENANT_ID)
    refuse('the operator assertion is not platform-scope');
  if (claims.targetTenantId !== requirement.targetTenantId) {
    refuse('the operator assertion is for a different tenant');
  }
}

function audienceMatches(audience: unknown, expected: string): boolean {
  if (typeof audience === 'string') return audience === expected;
  return Array.isArray(audience) && audience.includes(expected);
}

function signatureMatches(signingInput: string, signature: string, keys: AssertionKey[]): boolean {
  const provided = Buffer.from(signature, 'base64url');
  let matched = false;
  for (const key of keys) {
    const expected = createHmac('sha256', key.secret).update(signingInput).digest();
    // No early exit: every candidate key is compared, so the number of configured keys cannot be
    // read off the response time during a rotation.
    if (provided.length === expected.length && timingSafeEqual(provided, expected)) matched = true;
  }
  return matched;
}

/** One spelling per assertion: the alphabet, then a round-trip that rejects non-canonical bytes. */
function isCanonicalBase64Url(segment: string): boolean {
  return (
    BASE64URL_SEGMENT.test(segment) &&
    Buffer.from(segment, 'base64url').toString('base64url') === segment
  );
}

/** Fatal UTF-8: a segment carrying invalid sequences is refused, not silently replacement-charactered. */
function decodeSegment(segment: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(UTF8.decode(Buffer.from(segment, 'base64url')));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read per call rather than cached at construction, for the same reason the IAM adapter reads its
 * token per call: these arrive by CSI file mount and are rotated under a running pod.
 *
 * `_SECRETS` is a comma-separated `kid=secret` ring so a rotation can publish the new key before the
 * gateway starts signing with it. A bare `_SECRET` is the single-key form.
 */
function readAssertionConfig(): AssertionConfig {
  const keys = readKeyRing();
  if (!keys.length) refuse('operator assertions are not configured for this service');
  return {
    // ISSUER, AUDIENCE AND SUBJECT ARE NOT CONFIGURABLE, and the reason is the whole of finding 6.
    // They used to read `_ISSUER`, `_AUDIENCE` and `_SUBJECT`. The gateway that mints these states
    // all three as constants (`platform-tenants.service.ts` `OPERATOR_ASSERTION`), so setting any
    // one of them here refused EVERY approval — a documented knob whose only reachable effect was
    // to break the feature. Nothing in `deploy/`, no test and no document ever set one. A knob
    // that cannot be turned coherently is not configuration; it is a trap, and the cheapest way to
    // keep the two sides equal is to have one spelling on each side and no way to disagree.
    // `_MAX_TTL_SEC` below is deliberately KEPT: it can only tighten the ceiling, it is tested,
    // and the gateway now reads the same variable and mints no longer than it allows.
    issuer: DEFAULT_ISSUER,
    audience: DEFAULT_AUDIENCE,
    subject: DEFAULT_SUBJECT,
    clockSkewSeconds: boundedSeconds(
      readEnv(`${ENV_PREFIX}_CLOCK_SKEW_SEC`),
      DEFAULT_CLOCK_SKEW_SECONDS,
      120,
    ),
    maxTtlSeconds: boundedSeconds(
      readEnv(`${ENV_PREFIX}_MAX_TTL_SEC`),
      DEFAULT_MAX_TTL_SECONDS,
      MAX_TTL_CEILING_SECONDS,
    ),
    keys,
  };
}

/**
 * A CONFIGURED FILE MOUNT IS AUTHORITATIVE, AND A BROKEN ONE REFUSES.
 *
 * The previous shape fell through: an unreadable or empty `_SECRETS_FILE` returned `undefined` and
 * resolution walked on to `_SECRET`. That is exactly the failure a rotation produces — the new key
 * is published as a mount, the mount is wrong or not yet projected, and the stale environment
 * secret is still sitting there from the last deployment. The service would then keep verifying
 * with the key the rotation existed to retire, so a holder of the compromised old key could still
 * forge tenant approvals, and every health signal would be green because approvals still worked.
 *
 * So: the FIRST configured source wins outright, and file sources come first. Missing, unreadable,
 * empty, malformed, duplicate-kid or an empty ring entry all refuse without consulting anything
 * below. A rotation that half-lands takes approvals down, loudly, which is the direction to fail:
 * approval is a human checkpoint that runs a handful of times a day, not a request path.
 *
 * Nothing here ever names the path or the secret in a refusal — this message crosses the RPC
 * boundary to the gateway.
 */
function readKeyRing(): AssertionKey[] {
  const ringFile = readEnv(`${ENV_PREFIX}_SECRETS_FILE`);
  if (ringFile) return parseKeyRing(readSecretFile(ringFile));
  const secretFile = readEnv(`${ENV_PREFIX}_SECRET_FILE`);
  if (secretFile) return singleKey(readSecretFile(secretFile));
  const ring = readEnv(`${ENV_PREFIX}_SECRETS`);
  if (ring) return parseKeyRing(ring);
  const secret = readEnv(`${ENV_PREFIX}_SECRET`);
  return secret ? singleKey(secret) : [];
}

function singleKey(secret: string | undefined): AssertionKey[] {
  if (!secret) refuse(UNUSABLE_KEYS);
  return [{ kid: readEnv(`${ENV_PREFIX}_ACTIVE_KID`), secret }];
}

/**
 * `kid=secret`, comma separated, every entry named and no name twice.
 *
 * ONE BAD ENTRY REFUSES THE WHOLE RING rather than being dropped. A ring is what a rotation
 * publishes; a half-written one that quietly verified with whichever half survived is the same
 * silent-degradation defect as the fallback above, one level down. A duplicate `kid` is refused for
 * the same reason — it means two different secrets answer to one name, and which one verifies then
 * depends on parse order.
 *
 * The split is on the FIRST `=`, so a base64 secret carrying `=` padding survives intact; a bare
 * entry with no `kid` is malformed here, because it is indistinguishable from a padded secret whose
 * kid was left off. The single-key form (`_SECRET` / `_SECRET_FILE`) is how an unnamed key is
 * configured, and it is never split.
 */
function parseKeyRing(ring: string | undefined): AssertionKey[] {
  if (!ring) refuse(UNUSABLE_KEYS);
  const keys: AssertionKey[] = [];
  const seen = new Set<string>();
  for (const entry of ring.split(',')) {
    const separator = entry.indexOf('=');
    const kid = separator > 0 ? entry.slice(0, separator).trim() : '';
    const secret = separator > 0 ? entry.slice(separator + 1).trim() : '';
    if (!kid || !secret || seen.has(kid)) refuse(UNUSABLE_KEYS);
    seen.add(kid);
    keys.push({ kid, secret });
  }
  return keys;
}

function readEnv(key: string): string | undefined {
  return process.env[key]?.trim() || undefined;
}

/** Missing, unreadable, a directory, or empty — all one answer, and the caller fails closed on it. */
function readSecretFile(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

function boundedSeconds(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(max, Math.floor(parsed));
}

function numberClaim(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refuse(message: string): never {
  throw new ForbiddenException({
    code: TENANCY_ERROR_CODES.operatorAssertionInvalid,
    message,
  });
}
