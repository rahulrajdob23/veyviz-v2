import { createHash } from 'node:crypto';

/**
 * ONE HASH FUNCTION, SHARED BY THE ENGINE THAT MINTS AND THE RESOLVER THAT CHECKS.
 *
 * Its own module for a reason the round-2 review would otherwise find again: if the minting side
 * and the checking side each carried their own copy, a change to one would not redden a test on the
 * other — it would simply refuse every entitlement read, which is fail-closed but silent, and the
 * saga would park on configuration for a defect that is nothing of the kind. There is exactly one
 * definition, so there is nothing to keep in sync.
 *
 * SHA-256 with no salt and no key, deliberately. The input is 32 bytes of `randomBytes`, so it has
 * no structure to guess and nothing a rainbow table could hold; a salt would defend a low-entropy
 * secret this is not, and a key would need somewhere to live, which is the shared-secret problem
 * this whole capability exists to route around. What the hash is for is that a database read of the
 * operation collection — a backup, a support query, a log of a slow query — must not yield anything
 * that can be presented back as authorization.
 *
 * Hex rather than base64url so the stored value is safe in a Mongo index, a log line and a URL
 * without ever being escaped differently in one of them.
 */
export function hashEntitlementReadCapability(capability: string): string {
  return createHash('sha256').update(capability, 'utf8').digest('hex');
}

/** Bytes of entropy the engine mints. Stated once so a test can assert the floor rather than a literal. */
export const ENTITLEMENT_READ_CAPABILITY_BYTES = 32;
