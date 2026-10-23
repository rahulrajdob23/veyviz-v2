import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The shell's legal gate, and why an operator is outside it.
 *
 * The owner signs in as the platform operator and `/en/platform` shows "Legal acceptance required".
 * The 403 behind it is `PlatformRealmGuard` confining the operator realm to `/api/platform/**` —
 * correct, and deliberately untouched: a platform operator has no business calling a customer API.
 * Making `/api/legal/me` reachable would move the wall rather than remove it, because the operator
 * holds no acceptance rows and `productAccessAllowed` would then gate on THAT instead. LEGAL-001
 * settles it the other way: staff are not customers, so the console does not consult customer legal
 * status at all.
 *
 * SOURCE-READ RATHER THAN EXECUTED. `tsconfig.json` sets `"jsx": "preserve"`, so ts-jest emits JSX
 * untransformed and a `.spec.ts` in this package cannot import a `.tsx` — `page.spec.ts` reads this
 * same file as text for the same reason. The env-dependent half, where a wrong answer would be a
 * security event, IS executed: see `lib/auth/tenant.spec.ts`.
 */
const WEB_ROOT = path.join(__dirname, '..', '..');
const source = readFileSync(path.join(WEB_ROOT, 'components', 'layout', 'app-shell.tsx'), 'utf8');

/** The balanced condition of the `if` at `ifIndex`. Balanced, because `Boolean(x)` is in there. */
function conditionAt(ifIndex: number): string {
  const open = source.indexOf('(', ifIndex);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '(') depth += 1;
    else if (source[index] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, index);
    }
  }
  throw new Error('unterminated condition');
}

/** Located from what it RENDERS, so renaming the variables it reads cannot make it invisible. */
function legalGateCondition(): string {
  const rendered = source.indexOf("tShell('legalGateTitle')");
  expect(rendered).toBeGreaterThan(-1);
  return conditionAt(source.lastIndexOf('if (', rendered));
}

/** The assignment of `name`, up to its terminating `;`. */
function assignment(name: string): string {
  const match = new RegExp(`const ${name} =([\\s\\S]*?);`, 'u').exec(source);
  if (!match) throw new Error(`no assignment named ${name}`);
  return match[1];
}

describe('the operator console is outside the customer legal gate', () => {
  it('reuses the provider’s notion of an operator instead of deriving a second one', () => {
    // Two notions of who an operator is, able to disagree, is the defect class this repository keeps
    // finding. The provider owns the predicate; the shell imports it.
    expect(source).toMatch(
      /import \{[^}]*isOperatorSession[^}]*\} from '@\/components\/providers\/legal-acceptance-provider'/u,
    );
    expect(assignment('operatorSession')).toContain('isOperatorSession(session)');
    // Not re-derived here, and never from a value the browser could set.
    expect(source).not.toContain('isPlatformOperator');
    expect(source).not.toMatch(/NEXT_PUBLIC_/u);
    expect(source).not.toMatch(/process\.env/u);
  });

  it('does not gate an operator on customer legal status', () => {
    expect(legalGateCondition()).toContain('!operatorSession');
  });

  it('gates a customer exactly as before, on all three cases', () => {
    // Loading, error, and refused. Deleting any one of them is a customer walking past the gate,
    // and it would be invisible to the operator assertion above.
    const condition = legalGateCondition();
    expect(condition).toContain('legal.loading');
    expect(condition).toContain('Boolean(legal.error)');
    expect(condition).toContain('legal.status && !legal.status.productAccessAllowed');
  });

  it('does not read customer sites and cameras for an operator either', () => {
    // Introduced BY the fix rather than pre-existing: today the operator's legal error holds this
    // false, so exempting them from the gate would switch on `useSites`/`useInventoryCameras` and
    // point the operator's browser at two more customer APIs that `PlatformRealmGuard` refuses.
    expect(assignment('globalSiteOptionsEnabled')).toContain('!operatorSession');
  });

  it('leaves the pay-only redirect alone, which an operator cannot trip', () => {
    // Stated rather than assumed, because "you moved the wall" is exactly the trap here.
    // `isPayOnlyAccess` requires `BILLING_RECOVERY_ACCESS` in the access summary; an operator's
    // summary carries no customer billing grant and a failed read is null, so `payOnly` is false.
    expect(assignment('payOnly')).not.toContain('operatorSession');
  });
});

it('does not cover page controls when the desktop sidebar expands', () => {
  expect(source).toContain('onMouseLeave={handleSidebarLeave}');
  expect(source).not.toContain('fixed inset-0 z-30 2xl:hidden');
});

it('wires settled session recovery to the current browser URL without changing the auth-route exemption', () => {
  expect(source).toContain('if (authRoute) return;');
  expect(source).toContain('sessionRecoveryLogin(status, session?.error, window.location.href, window.location.origin, locale)');
  expect(source).toContain('router.replace(target');
});
