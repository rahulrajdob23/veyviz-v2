'use client';

import type { Session } from 'next-auth';
import type { EffectiveAccessSummary } from '@/lib/access-control';

type EffectiveAccessCacheEntry = {
  access?: EffectiveAccessSummary;
  fetchedAt: number;
  requestId: number;
  promise?: Promise<EffectiveAccessSummary>;
};

type ResolveEffectiveAccessOptions = {
  force?: boolean;
};

const effectiveAccessCache = new Map<string, EffectiveAccessCacheEntry>();
export const EFFECTIVE_ACCESS_CACHE_TTL_MS = 30_000;

/**
 * The ceiling on serving a summary that could not be refreshed.
 *
 * EFFECTIVE_ACCESS_CACHE_TTL_MS says how long a summary is FRESH. Nothing said how long a FAILED
 * refresh may keep serving the last good one, so the answer was "forever": a customer who lapsed
 * kept their pre-lapse permissions for as long as the fetch kept failing, and the TTL the code
 * advertises was not a bound on anything.
 *
 * An entitlement that cannot be read is UNRESOLVED — not "no plan", and not "the last good answer
 * indefinitely". So: serve last-known-good, keep retrying (the provider ticks every TTL), surface
 * the failure (the provider sets `error`), and stop serving it here. Past this ceiling the entry is
 * dropped and the app falls back to no access, which is the fail-closed side: access-denied rather
 * than a screen the plan may no longer buy.
 *
 * Five TTLs, measured from the last SUCCESSFUL fetch — `fetchedAt` is deliberately not advanced by
 * a failure, so repeated failures cannot walk the clock forward. Stated honestly, the real
 * worst-case staleness is this ceiling plus up to one TTL: the provider's interval and this entry's
 * `fetchedAt` run off independent clocks, so a tick landing inside the window issues no request and
 * the next one is a TTL later.
 */
export const EFFECTIVE_ACCESS_MAX_STALE_MS = 5 * EFFECTIVE_ACCESS_CACHE_TTL_MS;

export const EFFECTIVE_ACCESS_IAM_MUTATION_EVENT = 'veyviz:iam-access-mutated';

function normalizeScopePart(value: string | number | null | undefined, fallback: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || fallback;
}

export function buildEffectiveAccessScope(
  session: Pick<Session, 'tenant' | 'sessionHandle' | 'accessTokenIssuedAt' | 'authMode'> & {
    user?: Session['user'];
  },
): string {
  const tenant = normalizeScopePart(session.tenant, 'tenant:unknown');
  const sessionHandle = normalizeScopePart(session.sessionHandle, 'session:unknown');
  const issuedAt = normalizeScopePart(session.accessTokenIssuedAt, 'issuedAt:unknown');
  const email = normalizeScopePart(session.user?.email?.toLowerCase(), 'user:unknown');
  const authMode = normalizeScopePart(session.authMode, 'authMode:unknown');
  return [tenant, sessionHandle, issuedAt, email, authMode].join('|');
}

export function peekEffectiveAccessCache(scope: string): EffectiveAccessCacheEntry | null {
  return effectiveAccessCache.get(scope) ?? null;
}

export function setEffectiveAccessCache(
  scope: string,
  access: EffectiveAccessSummary,
): EffectiveAccessSummary {
  effectiveAccessCache.set(scope, {
    access,
    fetchedAt: Date.now(),
    requestId: 0,
  });
  return access;
}

export function invalidateEffectiveAccessCache(scope?: string): void {
  if (typeof scope === 'string' && scope.trim()) {
    effectiveAccessCache.delete(scope);
    return;
  }
  effectiveAccessCache.clear();
}

export const clearEffectiveAccessCache = invalidateEffectiveAccessCache;

export function invalidateEffectiveAccessAfterIamMutation(scope?: string): void {
  const normalizedScope = typeof scope === 'string' && scope.trim() ? scope.trim() : undefined;
  invalidateEffectiveAccessCache(normalizedScope);

  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }

  if (typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(EFFECTIVE_ACCESS_IAM_MUTATION_EVENT, {
        detail: { scope: normalizedScope },
      }),
    );
  }
}

export async function resolveEffectiveAccessSummary(
  scope: string,
  fetcher: () => Promise<EffectiveAccessSummary>,
  options?: ResolveEffectiveAccessOptions,
): Promise<EffectiveAccessSummary> {
  const cached = effectiveAccessCache.get(scope);
  const now = Date.now();
  const hasFreshAccess =
    cached?.access != null && now - cached.fetchedAt <= EFFECTIVE_ACCESS_CACHE_TTL_MS;

  if (!options?.force && hasFreshAccess && cached?.access) {
    return cached.access;
  }

  if (!options?.force && cached?.promise) {
    return cached.promise;
  }

  const requestId = (cached?.requestId ?? 0) + 1;
  const promise = fetcher()
    .then((access) => {
      const current = effectiveAccessCache.get(scope);
      if (current?.requestId === requestId) {
        setEffectiveAccessCache(scope, access);
      }
      return access;
    })
    .catch((error) => {
      const current = effectiveAccessCache.get(scope);
      if (current?.promise === promise && current.requestId === requestId) {
        // Keep the last good summary while the failure is plausibly transient, and only while it
        // is still inside EFFECTIVE_ACCESS_MAX_STALE_MS of the fetch that produced it. `fetchedAt`
        // is carried through unchanged, so a run of failures cannot keep resetting the clock.
        const withinStalenessCeiling =
          current.access != null && Date.now() - current.fetchedAt <= EFFECTIVE_ACCESS_MAX_STALE_MS;
        if (withinStalenessCeiling && current.access) {
          effectiveAccessCache.set(scope, {
            access: current.access,
            fetchedAt: current.fetchedAt,
            requestId,
          });
        } else {
          effectiveAccessCache.delete(scope);
        }
      }
      throw error;
    });

  effectiveAccessCache.set(scope, {
    access: cached?.access,
    fetchedAt: cached?.fetchedAt ?? 0,
    requestId,
    promise,
  });

  return promise;
}
