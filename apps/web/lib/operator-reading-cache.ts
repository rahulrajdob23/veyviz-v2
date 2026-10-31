import type { EffectiveAccessSummary } from './access-control';

const snapshots = new Map<string, unknown>();
const LIMIT = 32;
let activeScope: string | null = null;
let activePolicy: string | null = null;
let epoch = 0;
export const operatorReadingEpoch = () => epoch;

export function operatorReadingPolicy(access: EffectiveAccessSummary | null): string | null {
  return access ? JSON.stringify([
    access.tenant?.realm, access.principalType, [...(access.principalIds ?? [])].sort(),
    [...(access.roles ?? [])].sort(), [...(access.permissions ?? [])].sort(), [...(access.scopedPermissions ?? [])].sort(),
    access.runtimeCapabilities?.dashboardStatsAllAuthorizedSites ?? false,
    access.runtimeCapabilities?.dashboardStatsSiteId ?? null,
  ]) : null;
}

export function clearOperatorReadingSnapshots() {
  epoch += 1;
  snapshots.clear();
  activeScope = null;
  activePolicy = null;
}

/** Last owner responses survive navigation only within the same login and access policy. */
export function activateOperatorReadingScope(scope: string | null, policy: string | null) {
  if (activeScope !== scope || activePolicy !== policy) clearOperatorReadingSnapshots();
  activeScope = scope;
  activePolicy = policy;
}

export function readOperatorSnapshot<T>(scope: string | null, policy: string | null, key: string): T | null {
  if (!scope || policy === null || scope !== activeScope || policy !== activePolicy) return null;
  return (snapshots.get(key) as T | undefined) ?? null;
}

export function writeOperatorSnapshot<T>(scope: string, policy: string | null, key: string, value: T, expectedEpoch: number) {
  if (expectedEpoch !== epoch || scope !== activeScope || policy !== activePolicy || policy === null) return;
  snapshots.delete(key);
  snapshots.set(key, value);
  if (snapshots.size > LIMIT) snapshots.delete(snapshots.keys().next().value!);
}

export function removeOperatorSnapshot(key: string) { snapshots.delete(key); }
