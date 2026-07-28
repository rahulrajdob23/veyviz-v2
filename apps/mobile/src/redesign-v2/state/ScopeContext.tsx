import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { createBiometricFlagStorage } from '../auth/protectedStorage';
import { useOptionalServices } from './ServicesContext';

export type Scope = { kind: 'all-sites' } | { kind: 'site'; siteId: string; siteName: string };

export const ALL_SITES: Scope = { kind: 'all-sites' };

// Same namespace as the other on-device preferences (theme, unlock delay).
const SCOPE_KEY = 'veyviz.mobile.v2.scope';

const ScopeContext = createContext<{ scope: Scope; setScope: (next: Scope) => void }>({
  scope: ALL_SITES,
  setScope: () => undefined,
});

// Anything read back out of storage is untrusted: a half-written or older value
// must fall back to all sites rather than restore a filter that cannot be named.
function storedScope(raw: string | null): Scope | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as { kind?: unknown; siteId?: unknown; siteName?: unknown };
    if (candidate.kind === 'all-sites') return ALL_SITES;
    return candidate.kind === 'site' &&
      typeof candidate.siteId === 'string' &&
      typeof candidate.siteName === 'string'
      ? { kind: 'site', siteId: candidate.siteId, siteName: candidate.siteName }
      : null;
  } catch {
    return null;
  }
}

export function ScopeProvider({ children }: { children: React.ReactNode }) {
  const [scope, setScopeState] = useState<Scope>(ALL_SITES);
  // A site belongs to one business, so the choice is stored per business.
  // Sharing one key would restore a site from the previous workspace after a
  // switch and show its name as the active filter for a business it is not in.
  const workspaceId = useOptionalServices()?.activeWorkspaceId ?? null;
  const storageKey = `${SCOPE_KEY}.${workspaceId ?? 'default'}`;

  // The choice used to be forgotten on every relaunch, so the owner re-picked
  // their site each time the app opened. Device-local only - the server has no
  // mobile scope preference to read yet, so this does not follow them to
  // another phone. Storage being unavailable simply leaves the default.
  useEffect(() => {
    let cancelled = false;
    void createBiometricFlagStorage()
      .getItemAsync(storageKey)
      .then((raw) => {
        if (cancelled) return;
        // Nothing stored for this business means all sites - which is also what
        // clears a site left over from the business the owner just switched
        // away from. Returning the current value untouched when it is already
        // that keeps the read from being a state change at all.
        const stored = storedScope(raw);
        setScopeState((current) => stored ?? (current === ALL_SITES ? current : ALL_SITES));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [storageKey]);

  const setScope = useCallback(
    (next: Scope) => {
      setScopeState(next);
      // The switch the owner just made must not wait on, or be undone by, a
      // storage write that a device without a keystore will reject outright.
      void createBiometricFlagStorage()
        .setItemAsync(storageKey, JSON.stringify(next))
        .catch(() => undefined);
    },
    [storageKey],
  );

  const value = useMemo(() => ({ scope, setScope }), [scope, setScope]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

export function useScope() {
  return useContext(ScopeContext);
}

// Scope labels are always human names. Never render a tenant or site identifier.
export function scopeLabel(scope: Scope, allSitesLabel = 'All sites'): string {
  return scope.kind === 'all-sites' ? allSitesLabel : scope.siteName;
}
