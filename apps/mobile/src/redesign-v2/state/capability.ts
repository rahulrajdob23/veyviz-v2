import type { ResourceStatus } from './resourceState';

export type CapabilityName =
  | 'live'
  | 'recordings'
  | 'analytics'
  | 'lnpr'
  | 'watchlist'
  | 'notifications'
  | 'reports';

export const CAPABILITY_NAMES: readonly CapabilityName[] = [
  'live',
  'recordings',
  'analytics',
  'lnpr',
  'watchlist',
  'notifications',
  'reports',
];

// A route that answers denied or unavailable proves the capability is not really there,
// so the section is removed from the layout rather than shown as a dead control.
const REMOVING_STATUSES: ReadonlySet<ResourceStatus> = new Set<ResourceStatus>([
  'denied',
  'unavailable',
]);

export function resolveCapabilities(input: {
  granted: readonly string[];
  failed?: Partial<Record<CapabilityName, ResourceStatus>>;
}): Record<CapabilityName, boolean> {
  const granted = new Set(input.granted);
  const resolved = {} as Record<CapabilityName, boolean>;
  for (const name of CAPABILITY_NAMES) {
    const failure = input.failed?.[name];
    resolved[name] = granted.has(name) && !(failure && REMOVING_STATUSES.has(failure));
  }
  return resolved;
}
