import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * LEGAL-001: staff are not customers. The three active legal documents are CUSTOMER end-user terms,
 * and they must not be seeded onto the operator realm — so the operator console must not consult
 * customer legal status at all. Not consult it and pass. Not consult it.
 *
 * SOURCE-READ RATHER THAN EXECUTED, and the reason is a property of this package rather than a
 * choice: `tsconfig.json` sets `"jsx": "preserve"`, so ts-jest emits JSX untransformed and node
 * refuses it — a `.spec.ts` here cannot import a `.tsx` at all. `app/[locale]/billing/page.spec.ts`
 * reads `app-shell.tsx` the same way for the same reason. What IS executable is the derivation this
 * flag comes from, and that is where every fail-closed case is proven: `lib/auth/tenant.spec.ts`.
 */
const WEB_ROOT = path.join(__dirname, '..', '..');
const source = readFileSync(
  path.join(WEB_ROOT, 'components', 'providers', 'legal-acceptance-provider.tsx'),
  'utf8',
);

describe('the legal acceptance provider does not ask on behalf of an operator', () => {
  it('owns the one definition of an operator session, read off the stamped session flag', () => {
    // Stamped server-side in the NextAuth session callback, where `PLATFORM_OPERATOR_REALM` is
    // readable. `=== true` rather than truthiness: the flag arrives over the wire as JSON, and a
    // string, a number or an object must not read as an operator.
    expect(source).toMatch(/export function isOperatorSession\(/u);
    expect(source).toContain('session?.isPlatformOperator === true');
  });

  it('derives nothing from a value the browser could set', () => {
    // A `NEXT_PUBLIC_*` realm would be a SECOND source of truth for the highest-privilege name in
    // the system, inlined at build time while the real one is supplied at deploy time by Helm.
    expect(source).not.toMatch(/NEXT_PUBLIC_/u);
    expect(source).not.toMatch(/process\.env/u);
  });

  it('never asks the customer legal endpoint for an operator session', () => {
    // The strongest available form of "it never asked": there is exactly ONE read of customer legal
    // status in this file, and the operator return sits above it. Deleting the guard, or moving the
    // read above it, reddens here.
    const reads = [...source.matchAll(/fetchLegalAcceptanceStatus\(/gu)].map((m) => m.index ?? -1);
    const calls = reads.filter((index) => !source.slice(0, index).endsWith('import '));
    expect(`legal-reads:${calls.length}`).toBe('legal-reads:1');

    expect(source).toContain('const operatorSession = isOperatorSession(session);');
    const guard = source.indexOf('if (operatorSession) {');
    expect(guard).toBeGreaterThan(-1);
    expect(`guard-before-read:${guard < calls[0]}`).toBe('guard-before-read:true');
  });

  it('leaves an operator in the state the shell reads as "nothing to gate on"', () => {
    // Belt to the shell's braces. Even if the shell's own exemption were removed, a null status,
    // no error and no pending load is what its existing expression already treats as ungated — so
    // the two halves fail closed together rather than one silently carrying the other.
    const guard = source.indexOf('if (operatorSession) {');
    const branch = source.slice(guard, guard + 400);
    expect(branch).toContain('setState({ status: null, loading: false, error: null })');
  });
});
