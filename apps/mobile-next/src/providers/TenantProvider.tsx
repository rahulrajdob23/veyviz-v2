import React from 'react';
import type { MobileTenantDiscovery } from '@veyviz/mobile-runtime';
import { api } from '../../app/runtime';

type TenantState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  tenants: MobileTenantDiscovery['tenants'];
  selectedTenantId: string | null;
  accountIdentifier: string | null;
  error: string | null;
};

type TenantContextValue = TenantState & {
  discover(email: string): Promise<void>;
  selectTenant(tenantId: string): boolean;
  clear(): void;
};

const TenantContext = React.createContext<TenantContextValue | null>(null);

export function TenantProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<TenantState>({
    status: 'idle',
    tenants: [],
    selectedTenantId: null,
    accountIdentifier: null,
    error: null,
  });

  const discover = React.useCallback(async (email: string) => {
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setState({
        status: 'error',
        tenants: [],
        selectedTenantId: null,
        accountIdentifier: null,
        error: 'Enter your work email address.',
      });
      return;
    }
    setState({
      status: 'loading',
      tenants: [],
      selectedTenantId: null,
      accountIdentifier: normalizedEmail.toLowerCase(),
      error: null,
    });
    const result = await api.discoverTenants({ email: normalizedEmail });
    if (!result.ok) {
      setState({
        status: 'error',
        tenants: [],
        selectedTenantId: null,
        accountIdentifier: normalizedEmail.toLowerCase(),
        error: userSafeTenantMessage(result.error.code),
      });
      return;
    }
    const tenants = distinctTenants(result.data.tenants);
    setState({
      status: 'ready',
      tenants,
      selectedTenantId: tenants.length === 1 ? tenants[0]!.tenantId : null,
      accountIdentifier: normalizedEmail.toLowerCase(),
      error: tenants.length === 0 ? 'No Veyviz tenant is available for this email address.' : null,
    });
  }, []);

  const selectTenant = React.useCallback(
    (tenantId: string) => {
      const selected = tenantId.trim();
      if (!state.tenants.some((tenant) => tenant.tenantId === selected)) return false;
      setState((previous) => ({ ...previous, selectedTenantId: selected, error: null }));
      return true;
    },
    [state.tenants],
  );

  const clear = React.useCallback(() => {
    setState({
      status: 'idle',
      tenants: [],
      selectedTenantId: null,
      accountIdentifier: null,
      error: null,
    });
  }, []);

  return (
    <TenantContext.Provider value={{ ...state, discover, selectTenant, clear }}>
      {children}
    </TenantContext.Provider>
  );
}

export function useTenantDiscovery() {
  const value = React.useContext(TenantContext);
  if (!value) throw new Error('useTenantDiscovery must be used within TenantProvider.');
  return value;
}

function distinctTenants(tenants: MobileTenantDiscovery['tenants']) {
  const seen = new Set<string>();
  return tenants.filter((tenant) => {
    const id = tenant.tenantId?.trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function userSafeTenantMessage(code: string) {
  if (code === 'MOBILE_UPSTREAM_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'HTTP_503') {
    return 'Veyviz could not look up your tenant. Check your connection and retry.';
  }
  return 'Veyviz could not find a tenant for that email address.';
}
