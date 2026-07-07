'use client';

import * as React from 'react';
import type { ResolvedTenantMenuConfig } from '@/lib/menu-config';

const MenuConfigContext = React.createContext<ResolvedTenantMenuConfig | null>(null);

export function MenuConfigProvider({
  children,
  value,
}: {
  children: React.ReactNode;
  value: ResolvedTenantMenuConfig;
}) {
  return <MenuConfigContext.Provider value={value}>{children}</MenuConfigContext.Provider>;
}

export function useMenuConfig(): ResolvedTenantMenuConfig {
  const context = React.useContext(MenuConfigContext);
  if (!context) {
    throw new Error('useMenuConfig must be used within a MenuConfigProvider.');
  }
  return context;
}
