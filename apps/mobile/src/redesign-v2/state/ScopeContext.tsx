import React, { createContext, useContext, useMemo, useState } from 'react';

export type Scope = { kind: 'all-sites' } | { kind: 'site'; siteId: string; siteName: string };

export const ALL_SITES: Scope = { kind: 'all-sites' };

const ScopeContext = createContext<{ scope: Scope; setScope: (next: Scope) => void }>({
  scope: ALL_SITES,
  setScope: () => undefined,
});

export function ScopeProvider({ children }: { children: React.ReactNode }) {
  const [scope, setScope] = useState<Scope>(ALL_SITES);
  const value = useMemo(() => ({ scope, setScope }), [scope]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

export function useScope() {
  return useContext(ScopeContext);
}

// Scope labels are always human names. Never render a tenant or site identifier.
export function scopeLabel(scope: Scope, allSitesLabel = 'All sites'): string {
  return scope.kind === 'all-sites' ? allSitesLabel : scope.siteName;
}
