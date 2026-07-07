import { NextRequest, NextResponse } from 'next/server';
import {
  discoverTenantForEmail,
  listTenantDiscoveryCandidates,
  normalizeDiscoveryEmail,
  parseTenantDiscoveryConfig,
} from '@/lib/auth/tenant-discovery';
import { discoverTenantFromKeycloakUsers } from '@/lib/auth/keycloak-tenant-discovery';
import {
  authRateLimitConfig,
  consumeWebRateLimit,
  nextRequestRateLimitIdentifiers,
} from '@/lib/server/rate-limit';

export const dynamic = 'force-dynamic';

function jsonNoStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('cache-control', 'no-store');
  return response;
}

export async function POST(req: NextRequest) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return jsonNoStore({ error: 'invalid_email' }, { status: 400 });
  }

  const rawEmail =
    payload && typeof payload === 'object' && 'email' in payload
      ? (payload as { email?: unknown }).email
      : undefined;
  const email = normalizeDiscoveryEmail(rawEmail);
  if (!email) {
    return jsonNoStore({ error: 'invalid_email' }, { status: 400 });
  }

  const rateLimitConfig = authRateLimitConfig();
  if (rateLimitConfig.enabled) {
    const rateLimit = await consumeWebRateLimit({
      scope: 'auth',
      identifiers: [...nextRequestRateLimitIdentifiers(req), `email:${email}`],
      limit: rateLimitConfig.limit,
      windowMs: rateLimitConfig.windowMs,
    });
    if (!rateLimit.allowed) {
      const response = jsonNoStore({ error: 'Too Many Requests' }, { status: 429 });
      if (rateLimit.retryAfterSeconds) {
        response.headers.set('Retry-After', String(rateLimit.retryAfterSeconds));
      }
      response.headers.set('X-RateLimit-Limit', String(rateLimit.limit));
      response.headers.set('X-RateLimit-Remaining', String(rateLimit.remaining));
      return response;
    }
  }

  const config = parseTenantDiscoveryConfig(process.env.TENANT_DISCOVERY_CONFIG_JSON);
  const result = discoverTenantForEmail(email, config, process.env.KEYCLOAK_ALLOWED_TENANTS);
  if (result.status !== 'none') {
    return jsonNoStore(result);
  }

  const keycloakResult = await discoverTenantFromKeycloakUsers(
    email,
    listTenantDiscoveryCandidates(config, process.env.KEYCLOAK_ALLOWED_TENANTS),
  );
  if (keycloakResult) {
    return jsonNoStore(keycloakResult);
  }

  return jsonNoStore(result);
}
