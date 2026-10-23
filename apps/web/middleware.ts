import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { isLocalE2EAuthEnabled } from '@/lib/auth/local-e2e-auth';
// `operator-realm`, not `operator-portal`: the portal module imports `zod` and declares twenty
// schemas, and nothing else in this middleware's graph reaches `zod`. Same functions either way —
// the portal re-exports these — so there is still one notion of who an operator is.
import { confineOperatorSession } from '@/lib/platform/operator-realm';
import {
  DEFAULT_LOCALE,
  extractLocaleFromPathname,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  localizePathname,
  NEXT_INTL_LOCALE_HEADER,
  resolveLocaleFromClaims,
  resolveLocalePreference,
  stripLocaleFromPathname,
  type AppLocale,
} from '@/lib/i18n';

const ALLOW_REGISTRATION = process.env.NEXT_PUBLIC_ALLOW_REGISTRATION === 'true';
const LOCALE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
// Match Gateway's default API_BODY_LIMIT. Next's clone needs bounded overflow
// headroom (next.config.mjs), otherwise it truncates before this admission check.
const WEB_API_BODY_LIMIT = 20 * 1024 * 1024;
const FORBIDDEN_QUERY_KEYS = new Set([
  'access_token',
  'id_token',
  'token',
  'ticket',
  'jwt',
  'authorization',
  'assertion',
  'bearer',
]);

const PUBLIC_PATHS = [
  '/login',
  '/api/auth',
  '/api/legal/public',
  '/legal/docs',
  '/manifest.webmanifest',
  '/sw.js',
  '/offline.html',
  ...(ALLOW_REGISTRATION ? ['/register'] : []),
];
const AUTH_COOKIE_BASE_NAMES = [
  'next-auth.state',
  'next-auth.pkce.code_verifier',
  'next-auth.nonce',
  'next-auth.csrf-token',
  'next-auth.callback-url',
  'next-auth.session-token',
] as const;
const AUTH_COOKIE_PREFIXES = ['', '__Secure-', '__Host-'] as const;

function isPathMatch(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function isPublicPathname(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => isPathMatch(pathname, path));
}

function isMachineLiveClientPathname(pathname: string): boolean {
  return isPathMatch(pathname, '/web-api/live/client');
}

function isServiceClientsApiPathname(pathname: string): boolean {
  return isPathMatch(pathname, '/web-api/service-clients');
}

function shouldLocalizePath(pathname: string): boolean {
  return !isPathMatch(pathname, '/api') && !isPathMatch(pathname, '/web-api');
}

function parseOrigin(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw.trim());
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return undefined;
  }
}

function resolveConfiguredOrigin(): string | undefined {
  return (
    parseOrigin(process.env.NEXTAUTH_URL) ||
    parseOrigin(process.env.NEXT_PUBLIC_APP_URL) ||
    parseOrigin(process.env.APP_BASE_URL)
  );
}

function resolveRequestOrigin(req: NextRequest): string | undefined {
  const forwardedHost =
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host')?.split(',')[0]?.trim();
  if (!forwardedHost || /[\s/\\]/.test(forwardedHost)) return undefined;

  const forwardedProto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    req.nextUrl.protocol.replace(':', '').trim();
  const protocol = forwardedProto.toLowerCase();
  if (protocol !== 'http' && protocol !== 'https') return undefined;

  return `${protocol}://${forwardedHost}`;
}

function resolveExternalOrigin(req: NextRequest): string {
  return resolveConfiguredOrigin() || resolveRequestOrigin(req) || req.nextUrl.origin;
}

function isAuthCookieVariant(name: string, candidate: string): boolean {
  if (name === candidate) {
    return true;
  }

  if (!name.startsWith(`${candidate}.`)) {
    return false;
  }

  const suffix = name.slice(candidate.length + 1);
  return /^\d+$/u.test(suffix);
}

function clearAuthCookies(req: NextRequest, response: NextResponse) {
  const namesToClear = new Set<string>();

  AUTH_COOKIE_PREFIXES.forEach((prefix) => {
    AUTH_COOKIE_BASE_NAMES.forEach((name) => {
      namesToClear.add(`${prefix}${name}`);
    });
  });

  req.cookies.getAll().forEach(({ name }) => {
    if ([...namesToClear].some((candidate) => isAuthCookieVariant(name, candidate))) {
      namesToClear.add(name);
    }
  });

  namesToClear.forEach((name) => {
    response.cookies.set(name, '', { path: '/', maxAge: 0 });
  });
}

function hasForbiddenQueryParams(searchParams: URLSearchParams): boolean {
  let foundForbidden = false;
  searchParams.forEach((_value, key) => {
    if (!foundForbidden && FORBIDDEN_QUERY_KEYS.has(key.toLowerCase())) {
      foundForbidden = true;
    }
  });
  return foundForbidden;
}

function buildLocaleHeaders(req: NextRequest, locale: AppLocale): Headers {
  const headers = new Headers(req.headers);
  headers.set(LOCALE_HEADER, locale);
  headers.set(NEXT_INTL_LOCALE_HEADER, locale);
  headers.set('accept-language', locale);
  return headers;
}

function applyLocale(response: NextResponse, req: NextRequest, locale: AppLocale) {
  response.headers.set(LOCALE_HEADER, locale);
  response.headers.set(NEXT_INTL_LOCALE_HEADER, locale);
  response.headers.set('content-language', locale);
  response.cookies.set(LOCALE_COOKIE, locale, {
    sameSite: 'lax',
    secure: req.nextUrl.protocol === 'https:' || process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: LOCALE_COOKIE_MAX_AGE_SECONDS,
  });
  return response;
}

function continueWithLocale(req: NextRequest, locale: AppLocale) {
  const requestHeaders = buildLocaleHeaders(req, locale);
  const response = NextResponse.next({ request: { headers: requestHeaders } });

  return applyLocale(response, req, locale);
}

function redirectWithLocale(
  req: NextRequest,
  locale: AppLocale,
  pathname: string,
  search = req.nextUrl.search,
) {
  const response = NextResponse.redirect(
    new URL(`${localizePathname(pathname, locale)}${search}`, resolveExternalOrigin(req)),
  );
  return applyLocale(response, req, locale);
}

function resolveTenant(req: NextRequest, token: Record<string, unknown> | null): string {
  const tokenTenant = typeof token?.tenant === 'string' ? token.tenant : undefined;
  const headerTenant = req.headers.get('x-veyviz-tenant')?.trim();
  const cookieTenant = req.cookies.get('vv_tenant')?.value;

  return tokenTenant?.trim() || cookieTenant?.trim() || headerTenant || '';
}

function resolveActiveLocale(
  req: NextRequest,
  token: Record<string, unknown> | null,
  pathLocale: AppLocale | null,
): AppLocale {
  if (pathLocale) {
    return pathLocale;
  }

  return resolveLocalePreference({
    pathname: null,
    userPreference: resolveLocaleFromClaims(token),
    tenantDefault: null,
    cookieLocale: req.cookies.get(LOCALE_COOKIE)?.value ?? null,
  });
}

export async function middleware(req: NextRequest) {
  const pathname = req.nextUrl.pathname;
  const normalizedPathname = stripLocaleFromPathname(pathname);
  const pathLocale = extractLocaleFromPathname(pathname);
  const searchParams = req.nextUrl.searchParams;

  if (hasForbiddenQueryParams(searchParams)) {
    const response = NextResponse.json(
      { error: 'query token parameters are not allowed' },
      { status: 400 },
    );
    return applyLocale(response, req, DEFAULT_LOCALE);
  }

  if (isPathMatch(normalizedPathname, '/web-api') && !['GET', 'HEAD'].includes(req.method)) {
    const tooLarge = () => NextResponse.json(
      { error: 'REQUEST_BODY_TOO_LARGE', detail: 'Request body exceeds the 20 MiB limit.' },
      { status: 413, headers: { 'cache-control': 'no-store' } },
    );
    const declaredLength = req.headers.get('content-length');
    if (declaredLength !== null && Number(declaredLength) > WEB_API_BODY_LIMIT) {
      return tooLarge();
    }
    // Count actual bytes even when length is missing or understated. Middleware
    // reads Next's separate clone; the original remains available to the BFF.
    if (req.body) {
      const reader = req.body.getReader();
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > WEB_API_BODY_LIMIT) {
            void reader.cancel().catch(() => undefined);
            return tooLarge();
          }
        }
      } finally {
        reader.releaseLock();
      }
    }
  }

  if (isMachineLiveClientPathname(normalizedPathname)) {
    return continueWithLocale(req, pathLocale ?? DEFAULT_LOCALE);
  }

  if (isServiceClientsApiPathname(normalizedPathname)) {
    return continueWithLocale(req, pathLocale ?? DEFAULT_LOCALE);
  }

  const token = (await readNextAuthToken(req)) as Record<string, unknown> | null;
  const locale = resolveActiveLocale(req, token, pathLocale);

  if (isPathMatch(normalizedPathname, '/login')) {
    const authError = searchParams.get('error');
    if (authError) {
      const response = pathLocale
        ? continueWithLocale(req, locale)
        : redirectWithLocale(req, locale, normalizedPathname);
      clearAuthCookies(req, response);
      return response;
    }
  }

  // BILL-001: a signed-in visitor must never REACH `/register`. The screen auto-starts a Keycloak
  // registration on mount (`app/[locale]/register/register-client.tsx:45-50`), and the shell's
  // pay-only redirect cannot stop it: `payOnly` is false while the access summary is still loading
  // (`components/layout/app-shell.tsx:102-106`) and `/register` is chrome-free, so its children
  // render inside that window and the handoff has already left for Keycloak before `/billing`
  // replaces anything. Removing `/register` from PAY_ONLY_EXEMPT_PREFIXES was necessary and is not
  // sufficient on its own, and the window cannot be closed in the shell either: a cold load starts
  // at `status === 'loading'`, where `isAuthenticated` is false as well, so no shell expression is
  // true early enough. Middleware holds the session cookie before any of that renders, so here the
  // window does not exist.
  //
  // This must sit ABOVE the public-path branch: `/register` is public when registration is enabled,
  // and that branch returns.
  //
  // `/` and not `/billing`, because middleware knows there is a session and not whether it has
  // lapsed. A paying customer lands on the product; a lapsed one is routed on to `/billing` by the
  // shell; a stale or errored token re-enters the session checks below on the next request, because
  // `/` is not public. The query string is dropped — `?tenant=` only ever fed the signup form.
  if (token && isPathMatch(normalizedPathname, '/register')) {
    return redirectWithLocale(req, locale, '/', '');
  }

  if (isPublicPathname(normalizedPathname)) {
    if (!pathLocale && shouldLocalizePath(normalizedPathname)) {
      return redirectWithLocale(req, locale, normalizedPathname);
    }
    return continueWithLocale(req, locale);
  }

  if (!pathLocale && shouldLocalizePath(normalizedPathname)) {
    return redirectWithLocale(req, locale, normalizedPathname);
  }

  const callbackUrl =
    (shouldLocalizePath(normalizedPathname)
      ? localizePathname(normalizedPathname, locale)
      : normalizedPathname) + req.nextUrl.search;
  const tenant = resolveTenant(req, token);
  const loginUrl = new URL(localizePathname('/login', locale), resolveExternalOrigin(req));
  loginUrl.searchParams.set('callbackUrl', callbackUrl || localizePathname('/', locale));
  if (tenant) {
    loginUrl.searchParams.set('tenant', tenant);
  }

  if (!token) {
    const edgeTenant = req.headers.get('x-veyviz-tenant')?.trim();
    loginUrl.searchParams.delete('tenant');
    if (edgeTenant) {
      loginUrl.searchParams.set('tenant', edgeTenant);
    }

    const response = NextResponse.redirect(loginUrl);
    response.cookies.set('vv_tenant', '', { path: '/', maxAge: 0 });
    return applyLocale(response, req, locale);
  }

  const sessionHandle = typeof token.sessionHandle === 'string' ? token.sessionHandle.trim() : '';
  const authMode = typeof token.authMode === 'string' ? token.authMode.trim() : '';
  const legacyAccessToken = typeof token.accessToken === 'string' ? token.accessToken.trim() : '';
  if (!sessionHandle && !legacyAccessToken) {
    loginUrl.searchParams.set('error', 'SessionError');
    const response = NextResponse.redirect(loginUrl);
    response.cookies.set('vv_tenant', '', { path: '/', maxAge: 0 });
    clearAuthCookies(req, response);
    return applyLocale(response, req, locale);
  }
  if (!sessionHandle && !isLocalE2EAuthEnabled() && authMode !== 'local-e2e') {
    loginUrl.searchParams.set('error', 'SessionError');
    const response = NextResponse.redirect(loginUrl);
    response.cookies.set('vv_tenant', '', { path: '/', maxAge: 0 });
    clearAuthCookies(req, response);
    return applyLocale(response, req, locale);
  }

  const tokenError = typeof token.error === 'string' && token.error.length > 0;
  if (tokenError) {
    loginUrl.searchParams.set('error', 'SessionError');
    const response = NextResponse.redirect(loginUrl);
    response.cookies.set('vv_tenant', '', { path: '/', maxAge: 0 });
    clearAuthCookies(req, response);
    return applyLocale(response, req, locale);
  }

  // A MEMBER OF VEYVIZ STAFF NEVER ARRIVES ON A CUSTOMER SCREEN. Owner report: "its operator console
  // not product users so clicking the logo icon shouldnt show the dashboard tab and access denied".
  //
  // The refusal they saw is `PlatformRealmGuard` confining the operator realm to `/api/platform/**`,
  // which is correct and stays. What was wrong is that the browser was ever sent somewhere that ends
  // in a refusal. Fixing the logo's `href` would fix one of twenty-one product routes and none of the
  // next ones, so the ARRIVAL is refused instead — the same shape, and for the same stated reason, as
  // the `/register` refusal above: this is the only place with the answer before anything renders.
  //
  // `token.tenant` ONLY — never `resolveTenant`, which falls back to the `vv_tenant` cookie and the
  // `x-veyviz-tenant` header. Both are client-settable, so reading them here would let a staff session
  // clear one cookie and walk out of its own confinement.
  //
  // AFTER the session checks, so a broken or errored staff session still goes to sign-in rather than
  // being bounced to a console it cannot load. And `confineOperatorSession` yields nothing at all when
  // the operator realm is unconfigured or unreadable, so the failure mode is "staff are not
  // redirected", never "a customer cannot reach the product" — see its own note.
  // BROWSER PAGES ONLY, AND WITHOUT THAT CLAUSE THIS BROKE THE ENTIRE CONSOLE. `config.matcher` below
  // matches `/web-api/**` — the two early returns at the top of this function are direct evidence of
  // that — and `isPlatformAreaPath('/web-api/platform/tenants')` is false, because the console's URL
  // prefix is `/platform` and its BFF's is `/web-api/platform`. So an operator's own data calls were
  // 307'd to `/en/platform`; `operator-client.ts` follows redirects, so every one came back as the
  // console's HTML at 200, `JSON.parse` threw, and the payload was `null`. The Customers screen showed
  // "could not be reached" with no rows and Approve reported "we could not tell whether this went
  // through" WITHOUT THE REQUEST EVER LEAVING THE BROWSER — strictly worse than the navigation problem
  // this confinement was added to fix.
  //
  // `shouldLocalizePath` is the repo's OWN "is this a browser page" predicate, already used twice above
  // to decide whether a path gets a locale segment, and it already answers false for `/api` and
  // `/web-api`. Reusing it rather than adding a third carve-out is the point: a fourth API prefix added
  // later gets the locale rule and this rule together, instead of one of them.
  //
  // A REDIRECT IS THE WRONG TOOL FOR AN API PATH REGARDLESS of which prefixes exist. The gateway's
  // `PlatformRealmGuard` is the fence for those, it answers with a status a client can read, and a
  // fetch cannot follow a redirect to HTML and learn anything true.
  const sessionRealm = typeof token.tenant === 'string' ? token.tenant : null;
  const confinedTo = shouldLocalizePath(normalizedPathname)
    ? confineOperatorSession(sessionRealm, normalizedPathname)
    : null;
  if (confinedTo) {
    // The query string is dropped: it belonged to the customer screen they are being taken off.
    return redirectWithLocale(req, locale, confinedTo, '');
  }

  return continueWithLocale(req, locale);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|webmanifest)$).*)',
  ],
};
