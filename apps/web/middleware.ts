import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { isLocalE2EAuthEnabled } from '@/lib/auth/local-e2e-auth';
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
  '/mobile-preview',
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
  return (
    !isPathMatch(pathname, '/api') &&
    !isPathMatch(pathname, '/web-api') &&
    !isPathMatch(pathname, '/mobile-preview')
  );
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

  if (isPublicPathname(normalizedPathname)) {
    if (!pathLocale && shouldLocalizePath(normalizedPathname)) {
      return redirectWithLocale(req, locale, normalizedPathname);
    }
    return continueWithLocale(req, locale);
  }

  if (!pathLocale && shouldLocalizePath(normalizedPathname)) {
    return redirectWithLocale(req, locale, normalizedPathname);
  }

  const callbackUrl = localizePathname(normalizedPathname, locale) + req.nextUrl.search;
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

  return continueWithLocale(req, locale);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|webmanifest)$).*)',
  ],
};
