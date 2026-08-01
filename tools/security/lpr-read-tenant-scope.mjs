/**
 * One rule, imported by both tenant-isolation gate scripts.
 *
 * This check used to be copied into each script as a fixed occurrence count, and the two
 * copies drifted: adding an eighth LPR read method updated one gate and left the other
 * asserting seven, so the release chain went red on a change that was actually correct.
 * A fixed count also fails in the wrong direction — a new read that FORGETS the tenant
 * leaves the total unchanged, so the gate passes while the hole is open.
 *
 * Every async entrypoint on the LPR native read service must normalise the tenant through
 * the shared helper before it touches Mongo. Names go in the allowlist only with a reason;
 * an unlisted unscoped entrypoint is a cross-tenant read.
 */

export const LPR_READ_SERVICE_PATH = 'services/lpr/src/domains/lpr-read.service.ts';

const UNSCOPED_ALLOWLIST = new Set();

// Every async method, whatever its visibility, so that a method body is measured up to the
// next declaration rather than running on into a helper that happens to normalise a tenant.
const METHOD_DECLARATION = /^[ \t]+(?:(public|protected|private) )?async (\w+)\s*\(/gm;

// Only the public surface is asserted. A `private async` method is not reachable from the
// RPC boundary — the controller can only call the public entrypoints — so it is a helper
// working on a tenant its caller already normalised, not an entrypoint of its own.
const PRIVATE = 'private';

const TENANT_NORMALISATION = 'this.requireTenant(payload)';

/**
 * @param {string} source contents of the LPR native read service
 * @returns {{ total: number, unscoped: string[] }}
 */
export function findUnscopedLprReadMethods(source) {
  const declarations = Array.from(source.matchAll(METHOD_DECLARATION));
  const unscoped = [];
  let total = 0;
  declarations.forEach(([, visibility, name], index) => {
    if (visibility === PRIVATE || UNSCOPED_ALLOWLIST.has(name)) {
      return;
    }
    total += 1;
    const bodyEnd = declarations[index + 1]?.index ?? source.length;
    if (!source.slice(declarations[index].index, bodyEnd).includes(TENANT_NORMALISATION)) {
      unscoped.push(name);
    }
  });
  return { total, unscoped };
}

/**
 * @param {string} source contents of the LPR native read service
 * @returns {string|null} failure message, or null when every entrypoint is tenant-scoped
 */
export function describeLprReadTenantScopeFailure(source) {
  const { total, unscoped } = findUnscopedLprReadMethods(source);
  if (total === 0) {
    return 'no async read entrypoints found — the LPR native read service moved or was renamed, so this gate is no longer checking anything';
  }
  if (unscoped.length > 0) {
    return `every LPR native read method must normalize tenantId through the shared helper (unscoped: ${unscoped.join(', ')})`;
  }
  return null;
}
