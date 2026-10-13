import React, { createContext, useContext, useMemo } from 'react';

import { CAPABILITY_NAMES, resolveCapabilities, type CapabilityName } from './capability';
import type { ResourceStatus } from './resourceState';

const EMPTY = Object.fromEntries(CAPABILITY_NAMES.map((name) => [name, false])) as Record<
  CapabilityName,
  boolean
>;

const CapabilityContext = createContext<Record<CapabilityName, boolean>>(EMPTY);

export function CapabilityProvider({
  granted,
  failed,
  children,
}: {
  granted: readonly string[];
  failed?: Partial<Record<CapabilityName, ResourceStatus>>;
  children: React.ReactNode;
}) {
  const value = useMemo(() => resolveCapabilities({ granted, failed }), [granted, failed]);
  return <CapabilityContext.Provider value={value}>{children}</CapabilityContext.Provider>;
}

export function useCapability(name: CapabilityName): boolean {
  return useContext(CapabilityContext)[name];
}
