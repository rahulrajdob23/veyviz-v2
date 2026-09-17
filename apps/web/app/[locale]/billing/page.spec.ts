import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BILLING_RECOVERY_ROUTE,
  PAY_ONLY_EXEMPT_PREFIXES,
  isPayOnlyExemptPath,
} from '@/lib/menu-config';

const WEB_ROOT = path.join(__dirname, '..', '..', '..');

function read(...segments: string[]): string {
  return readFileSync(path.join(WEB_ROOT, ...segments), 'utf8');
}

function readCatalog(locale: 'en' | 'ar'): Record<string, unknown> {
  return JSON.parse(read('i18n', 'messages', `${locale}.json`)) as Record<string, unknown>;
}

function billingCopy(locale: 'en' | 'ar', block: 'lapsed' | 'active'): Record<string, string> {
  const billing = readCatalog(locale).billing as Record<string, unknown> | undefined;
  return (billing?.[block] ?? {}) as Record<string, string>;
}

/**
 * The array literal assigned to `name`, so a match cannot come from a comment elsewhere.
 *
 * Scans for the matching `]` rather than matching lazily. The lazy version stopped at the first
 * `]` in the source, which for `PUBLIC_PATHS` is the nested array inside its conditional spread —
 * so the window ended mid-declaration and an entry appended at the END of the list, which is
 * where anyone would naturally add one, was invisible to every assertion below.
 */
function arrayLiteral(source: string, name: string): string {
  const start = new RegExp(`${name}\\s*=\\s*\\[`, 'u').exec(source);
  if (!start) throw new Error(`no array literal named ${name}`);
  const open = start.index + start[0].length - 1;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '[') {
      depth += 1;
    } else if (source[index] === ']') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(open + 1, index);
      }
    }
  }
  throw new Error(`unterminated array literal named ${name}`);
}

/** The file names Next will serve a screen from. `page.js`/`page.jsx` are as real as the TS pair. */
const PAGE_MODULES = new Set(['page.tsx', 'page.ts', 'page.jsx', 'page.js']);

/** An intercepting segment: `(.)x`, `(..)x`, `(..)(..)x`, `(...)x`. */
const INTERCEPTING_SEGMENT = /^\(\.{1,3}\)/u;

/**
 * The same population by a DIFFERENT anchor — any file named `page.<one extension>`, matched by
 * shape rather than by the exact-name set the walk uses. The two counts have to agree.
 *
 * A floor alone only catches EMPTY discovery. Partial discovery is the failure that passes: the
 * walk's filter used to name `page.tsx` and `page.ts` and nothing else, so a `page.jsx` route was
 * invisible to it and reported as covered while the redirect had never been checked against it. Two
 * anchors disagree the moment one of them narrows; one anchor just returns a smaller answer.
 */
function countPageModules(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      total += countPageModules(path.join(dir, entry.name));
    } else if (/^page\.[a-z]+$/u.test(entry.name)) {
      total += 1;
    }
  }
  return total;
}

/**
 * Every screen route Next serves, read from disk rather than restated. `AppShell` wraps all of them
 * (`app/[locale]/layout.tsx`), so this is the exact population the pay-only redirect has to cover.
 *
 * Dynamic segments are kept as their literal folder name, which is only honest while every dynamic
 * route on disk has been reasoned about by hand — see DECLARED_DYNAMIC_ROUTES. A folder name is not
 * a URL: `/legal/[doc]` reads as covered here and serves `/legal/docs` at runtime, so a new one has
 * to be judged rather than absorbed.
 *
 * Intercepting folders are REPORTED, not walked. The previous rule discarded anything starting with
 * `(` or `@` as contributing no URL segment, which is right for a route group `(x)` and a parallel
 * slot `@x` and wrong for `(.)x` — that one serves a real URL, at a level the folder name does not
 * give. Guessing a path for it would be the fixture lying; naming it reddens the gate instead.
 */
function screenRoutes(): { routes: string[]; intercepting: string[]; pageModules: number } {
  const root = path.join(WEB_ROOT, 'app', '[locale]');
  const routes: string[] = [];
  const intercepting: string[] = [];
  const walk = (dir: string, route: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (INTERCEPTING_SEGMENT.test(entry.name)) {
          intercepting.push(`${route}/${entry.name}`);
          continue;
        }
        // Route groups `(x)` and parallel slots `@x` do not appear in the URL.
        const segment = /^[(@]/u.test(entry.name) ? '' : `/${entry.name}`;
        walk(path.join(dir, entry.name), `${route}${segment}`);
      } else if (PAGE_MODULES.has(entry.name)) {
        routes.push(route || '/');
      }
    }
  };
  walk(root, '');
  return {
    routes: routes.sort(),
    intercepting: intercepting.sort(),
    pageModules: countPageModules(root),
  };
}

const {
  routes: SCREEN_ROUTES,
  intercepting: INTERCEPTING_ROUTES,
  pageModules: PAGE_MODULE_COUNT,
} = screenRoutes();

/**
 * The exemptions this lane justified, one comment each, beside PAY_ONLY_EXEMPT_PREFIXES. Restated
 * here as ROUTES rather than prefixes so the assertion below is about what a customer can actually
 * open, not about the shape of the list.
 *
 * `/register` is deliberately absent: the exemption was removed because it could only ever have
 * served an already-authenticated lapsed customer, and it served them the registration flow.
 */
const JUSTIFIED_EXEMPT_ROUTES = ['/billing', '/legal/accept', '/legal/docs', '/login'].sort();

/**
 * Every dynamic route on disk, and the judgement that each one is safe to keep as a literal folder
 * name. A dynamic segment turns one route into an unbounded set of URLs, so the discovered string
 * stops being the population the redirect covers; the gate below refuses any that is not named here.
 *
 *  - `/settings/service-clients/[clientId]` — every expansion sits under `/settings`, which is
 *    covered and matches no exemption prefix, so every expansion inherits the redirect.
 *  - `/platform/tenants/[id]` — the operator tenant-detail screen. `[id]` is a single segment three
 *    levels deep, so every expansion is `/platform/tenants/<something>`: it can never start with
 *    `/billing`, `/login`, `/legal/accept` or `/legal/docs`, which are the only exemptions, and
 *    `isPayOnlyExemptPath` matches on segment boundaries so no id can straddle into one. A lapsed
 *    customer who types this URL is therefore redirected to the pay-to-restore screen by AppShell,
 *    exactly like every other covered route.
 *
 * The shape this exists to catch: a dynamic segment that can expand INTO an exemption prefix (a
 * top-level `[slug]`, a `[...rest]`, a `/legal/[doc]`) is exempt at runtime and reads as covered
 * here, which is the one direction a folder-name gate cannot see for itself.
 */
const DECLARED_DYNAMIC_ROUTES = [
  '/settings/service-clients/[clientId]',
  '/platform/tenants/[id]',
].sort();

const pageSource = read('app', '[locale]', 'billing', 'page.tsx');
const shellSource = read('components', 'layout', 'app-shell.tsx');
// Deduplicated: the eyebrow is rendered by both branches of the screen, which is one key, not two.
const lapsedKeys = [
  ...new Set([...pageSource.matchAll(/\bt\('([^']+)'\)/gu)].map((match) => match[1])),
];
const activeKeys = [
  ...new Set([...pageSource.matchAll(/\btActive\('([^']+)'\)/gu)].map((match) => match[1])),
];
const usedKeys: Record<'lapsed' | 'active', string[]> = {
  lapsed: lapsedKeys,
  active: activeKeys,
};
const BLOCKS = ['lapsed', 'active'] as const;

describe('lapsed subscription screen', () => {
  it('is a route Next can serve', () => {
    // A page module without a default export builds and then 404s at runtime.
    expect(pageSource).toMatch(/export default function BillingPage\(/u);
  });

  it('reads copy the catalogs actually carry, in both locales', () => {
    for (const block of BLOCKS) {
      expect(`${block}:${usedKeys[block].length > 0}`).toBe(`${block}:true`);
      for (const key of usedKeys[block]) {
        expect(`en:${block}.${key}=${typeof billingCopy('en', block)[key]}`).toBe(
          `en:${block}.${key}=string`,
        );
        expect(`ar:${block}.${key}=${typeof billingCopy('ar', block)[key]}`).toBe(
          `ar:${block}.${key}=string`,
        );
      }
    }
  });

  it('ships no copy the screen never renders', () => {
    // An orphan key is copy nobody reviews against a screen, and it survives every parity gate.
    // It is also what fires if either branch of this screen is deleted: the block's keys stay in
    // the catalog while nothing renders them.
    for (const block of BLOCKS) {
      expect(Object.keys(billingCopy('en', block)).sort()).toEqual([...usedKeys[block]].sort());
    }
  });

  it('leaves no Arabic string as its English original', () => {
    for (const block of BLOCKS) {
      const english = billingCopy('en', block);
      const arabic = billingCopy('ar', block);
      for (const key of Object.keys(english)) {
        expect(`${block}.${key}=${arabic[key]}`).not.toBe(`${block}.${key}=${english[key]}`);
      }
    }
  });

  it('reads a whole array literal, including a nested one', () => {
    // The regression behind the assertion in the next test: a lazy match ends at the first `]`.
    expect(arrayLiteral("const X = ['a', ...(f ? ['b'] : []), 'c'];", 'X')).toContain("'c'");
  });

  it('stays behind sign-in and outside the product chrome', () => {
    // BILL-001 keeps a lapsed customer signed in, so this route must NOT be public: making it
    // public would skip the token check in middleware and show the notice to strangers.
    expect(arrayLiteral(read('middleware.ts'), 'PUBLIC_PATHS')).not.toContain("'/billing'");
    // A lapsed customer has no enabled menus, so the sidebar would offer only closed doors.
    expect(arrayLiteral(shellSource, 'AUTH_ROUTES')).toContain("'/billing'");
  });

  it('is where the shell routes a pay-only customer from every other screen', () => {
    // BILL-001: every screen routes a lapsed customer to "pay to restore". AppShell wraps every
    // route, so it is the only place that also covers the screens with no MenuRouteGate.
    expect(shellSource).toContain('isPayOnlyAccess(access)');
    expect(shellSource).toMatch(/router\.replace\(\s*BILLING_RECOVERY_ROUTE/u);
  });

  it('reads its exemptions from the entitlement list, not from the chrome list', () => {
    // The round-3 defect in one line: AUTH_ROUTES answers "render without the product chrome", and
    // borrowing it as the entitlement exemption handed `/reports/template` a free pass. If the
    // shell goes back to gating the redirect on `authRoute`, this reddens.
    expect(shellSource).toContain('!isPayOnlyExemptPath(normalizedPathname)');
    const payOnlyExpression = /const payOnly =([\s\S]*?);/u.exec(shellSource)?.[1] ?? '';
    expect(payOnlyExpression).toContain('isPayOnlyExemptPath');
    expect(payOnlyExpression).not.toContain('authRoute');
  });

  it('renders nothing for a pay-only customer, including on a chrome-free route', () => {
    // The chrome-free branch returns `children`. If the pay-only branch sits below it, a covered
    // route that is ALSO chrome-free redirects and renders the screen anyway — which for a print
    // surface is the screen contents in a capture.
    const payOnlyReturn = shellSource.indexOf('if (payOnly) {');
    const authRouteReturn = shellSource.search(/if \(authRoute\) \{\s*\n\s*return \(/u);
    expect(payOnlyReturn).toBeGreaterThan(-1);
    expect(authRouteReturn).toBeGreaterThan(-1);
    expect(`payOnly-before-authRoute:${payOnlyReturn < authRouteReturn}`).toBe(
      'payOnly-before-authRoute:true',
    );
  });

  it('never redirects itself, whatever the exemption list is edited to say', () => {
    // The destination and its own opt-out are the same constant, so /billing -> /billing cannot be
    // reintroduced by editing a string. Asserted through the function rather than as source text,
    // so it survives a refactor of the expression that reads it.
    expect(isPayOnlyExemptPath(BILLING_RECOVERY_ROUTE)).toBe(true);
    expect(PAY_ONLY_EXEMPT_PREFIXES).toContain(BILLING_RECOVERY_ROUTE);
  });

  it('walks the whole screen population, not one branch of it', () => {
    // `screenRoutes()` walks `app/[locale]` and nothing else, and every assertion below inherits
    // that choice. It is correct only while `app/[locale]` holds EVERY page module — the shell that
    // carries the redirect is mounted in `app/[locale]/layout.tsx`, so a page outside it would be
    // rendered without `AppShell` and reach a lapsed customer with no redirect at all, while
    // reading as covered here because the walk never descends to it.
    //
    // Deliberately NOT the same walk widened: widening it would make the gate green again by
    // absorbing the new route into the covered set, which is the opposite of what the discovery has
    // to mean. A page module outside `app/[locale]` is a shell question before it is an entitlement
    // question, so it reddens here and is judged.
    const outside: string[] = [];
    const walk = (dir: string, insideLocale: boolean) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, insideLocale || entry.name === '[locale]');
        } else if (/^page\.[a-z]+$/u.test(entry.name) && !insideLocale) {
          outside.push(path.relative(WEB_ROOT, full).split(path.sep).join('/'));
        }
      }
    };
    walk(path.join(WEB_ROOT, 'app'), false);
    expect(outside).toEqual([]);
  });

  it('leaves the API surface to the layer that actually guards it', () => {
    // The other half of "every route the app can serve", named so a reader does not conclude the
    // redirect was meant to cover it and has a hole. `app/api/**` and `app/web-api/**` are route
    // handlers, not screens: a client-side redirect cannot guard them and never could, because a
    // direct request never mounts `AppShell`.
    //
    // What guards them is the grant itself, one layer down and proven separately: the lapsed roles
    // derive to exactly `billing.subscription.read`, which satisfies no matcher in
    // `lib/access-control.ts` — swept in full by `tools/deploy/tenancy-plan-catalogue.test.mjs` —
    // so a lapsed customer calling a BFF route is refused on permissions rather than redirected.
    // This asserts only the premise that keeps the two halves disjoint: no route handler lives
    // under `app/[locale]`, where it would be inside the screen population and covered by neither.
    const handlers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/^route\.[a-z]+$/u.test(entry.name)) {
          handlers.push(path.relative(WEB_ROOT, full).split(path.sep).join('/'));
        }
      }
    };
    walk(path.join(WEB_ROOT, 'app', '[locale]'));
    expect(handlers).toEqual([]);
  });

  it('sees every page module on disk, by two anchors that can disagree', () => {
    // Empty discovery is the floor's job. This is the other half: a filter that narrows returns a
    // smaller answer and every route it stopped seeing is reported as covered without ever being
    // checked. Counting the same files a second way turns that into a disagreement.
    expect(SCREEN_ROUTES.length).toBeGreaterThan(20);
    expect(`routes:${SCREEN_ROUTES.length}`).toBe(`routes:${PAGE_MODULE_COUNT}`);
  });

  it('maps every route shape on disk to a URL, or refuses to guess', () => {
    // A folder name is only a path for a static segment. Dynamic and intercepting folders are the
    // two shapes where it is not, and both can serve a URL that matches an exemption prefix while
    // the literal below does not — so each one is declared and judged, or it reddens here.
    expect(INTERCEPTING_ROUTES).toEqual([]);
    expect(SCREEN_ROUTES.filter((route) => route.includes('['))).toEqual(DECLARED_DYNAMIC_ROUTES);
  });

  it('names no exemption that guards nothing', () => {
    // The other direction, and the one the comparison below cannot make. An exemption that matches
    // no route on disk changes no filtered set, so adding a spurious prefix — or keeping one whose
    // screen was deleted — stays green there. A prefix is a hole waiting for a route to land in it.
    for (const prefix of PAY_ONLY_EXEMPT_PREFIXES) {
      const guarded = SCREEN_ROUTES.some(
        (route) => route === prefix || route.startsWith(`${prefix}/`),
      );
      expect(`${prefix}:guards-a-real-route:${guarded}`).toBe(`${prefix}:guards-a-real-route:true`);
    }
  });

  it('exempts a screen and what sits under it, never a sibling that shares its first letters', () => {
    // Raw `startsWith` made every one of these exempt. None is a static page today, and the gate
    // above reads folder names, so a dynamic or intercepting route could have minted one silently.
    for (const sibling of ['/billing-old', '/logins', '/legal/docsomething', '/register']) {
      expect(`${sibling}:exempt:${isPayOnlyExemptPath(sibling)}`).toBe(`${sibling}:exempt:false`);
    }
    // The children of an exemption stay exempt: `/legal/docs/terms` is one of the documents.
    expect(isPayOnlyExemptPath('/legal/docs/terms')).toBe(true);
  });

  it('covers every screen route on disk except the exemptions it names', () => {
    // The class assertion. Coverage is the DEFAULT: a route added tomorrow inherits the redirect,
    // and one that lands under an exemption prefix reddens here instead of shipping a hole.
    expect(SCREEN_ROUTES.filter((route) => isPayOnlyExemptPath(route))).toEqual(
      JUSTIFIED_EXEMPT_ROUTES,
    );
  });

  it('covers /reports/template and /register, the two routes that were exempt', () => {
    // Pinned as themselves. `/reports/template` is chrome-free and a product screen, and a lapsed
    // customer landing on its access-denied page instead of /billing is what failed round 3.
    // `/register` was exempt for a principal that cannot exist: only an authenticated session is
    // ever redirected, so the entry served a lapsed customer the signup flow — which auto-starts a
    // Keycloak registration on mount — instead of the screen they pay us through. Coverage here is
    // half of that; it takes effect once the access summary resolves, and the mount fires before
    // that. The arrival is refused in `middleware.ts`, pinned by `middleware.spec.ts`.
    expect(SCREEN_ROUTES).toContain('/reports/template');
    expect(isPayOnlyExemptPath('/reports/template')).toBe(false);
    expect(SCREEN_ROUTES).toContain('/register');
    expect(isPayOnlyExemptPath('/register')).toBe(false);
  });

  it('uses the pay-only marker as a marker and nowhere else', () => {
    // Mirror of the name allowlist in tools/deploy/tenancy-plan-catalogue.test.mjs: that sweep
    // exempts BILLING_RECOVERY_ACCESS by name, so a product screen gated on it would be reachable
    // by a lapsed customer with the sweep green. Two files may name it — the declaration, and the
    // lapse check that reads it. A page or component that imports it reddens here.
    const referencing: string[] = [];
    const skip = new Set([
      'node_modules',
      '.next',
      'coverage',
      'test-results',
      'playwright-report',
    ]);
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (skip.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.tsx?$/u.test(entry.name) && !/\.spec\.tsx?$/u.test(entry.name)) {
          if (readFileSync(full, 'utf8').includes('BILLING_RECOVERY_ACCESS')) {
            referencing.push(path.relative(WEB_ROOT, full).split(path.sep).join('/'));
          }
        }
      }
    };
    walk(WEB_ROOT);
    expect(referencing.sort()).toEqual(['lib/access-control.ts', 'lib/menu-config.ts']);
  });

  it('branches on the same pay-only signal the shell redirect uses', () => {
    // Otherwise a paying customer who types the most guessable URL for "manage my subscription"
    // is told their subscription has lapsed, on a page with the chrome stripped.
    expect(pageSource).toContain('isPayOnlyAccess(access)');
  });

  it('gives a customer who is not pay-only a way back into the product', () => {
    // /billing is in AUTH_ROUTES, so there is no sidebar to leave by. Without this the only
    // control on the page is Sign out.
    expect(pageSource).toContain('getFirstAllowedTopLevelRoute(menuConfig, access)');
    expect(pageSource).toMatch(/<Link href=\{backRoute\}>/u);
  });
});
