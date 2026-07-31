import { CAPABILITY_NAMES, type CapabilityName } from './capability';

export type ResolvedAccess = {
  granted: CapabilityName[];
  canAcknowledge: boolean;
  canTriage: boolean;
};

// The real permission catalogue is thirteen literal strings, enumerated in
// services/api-gateway/src/api/mobile/mobile-experience.client.ts:39-53.
// Do NOT pattern-match on segments like 'live' or 'acknowledge' - none of those
// words appear in any real permission, so a matcher built on them grants nothing
// and the app boots with every tab reporting the feature unavailable.
// Every entry lists the permissions the tab's OWN endpoints enforce, and ALL of them
// are required. A permission that merely unmasks a field (lpr.plates.full_read) or
// opens a different endpoint (camera.registry.read, dashboard.snapshots.read) does not
// belong here: granting on it hands the user a tab that 403s on every call.
const CAPABILITY_PERMISSIONS: Record<CapabilityName, string[]> = {
  // /live/cameras, /live/sessions and /live/preview-tickets are guarded by
  // camera.streams.read (mobile-live.controller.ts:91,112,133), NOT by
  // camera.registry.read, which only opens GET /mobile/cameras
  // (mobile-read.controller.ts:343). They are separate canonical permissions
  // (permission-aliases.ts:23).
  live: ['camera.streams.read'],
  recordings: ['recording.files.read'],
  // mobile-read.controller.ts:321
  analytics: ['analytics.kpis.read'],
  // mobile-read.controller.ts:573+. lpr.plates.full_read only unmasks the plate.
  lnpr: ['analytics.lnpr.read'],
  // The watchlist feed is getAlerts filtered by typeKey, so it needs the alert read
  // as well as the watchlist grant. No mobile route enforces watchlist.matches.read.
  watchlist: ['watchlist.matches.read', 'alerts.alerts.read'],
  // mobile-read.controller.ts:148,170,192,214
  notifications: ['alerts.alerts.read'],
  // There is no reports port in VeyvizApiPorts; report-delivery is a notification
  // resourceType (veyvizPorts.ts:240,251), so the notification read is the real gate.
  reports: ['alerts.alerts.read'],
};

// mobile-experience.service.ts:1419 and :1436 both test for this explicitly.
// An administrator holds it in place of the enumerated strings.
const WILDCARD = '*';

const ACKNOWLEDGE_PERMISSION = 'alerts.alerts.write';
const TRIAGE_PERMISSION = 'lpr.visits.annotate';

// ponytail: reads permissions/scopedPermissions locally instead of importing the
// shared state/records.ts reader (foundation-revision Task R1, not yet built in this
// worktree). Swap for readRows(access, 'permissions') once R1 lands so both modules
// share one defensive-read implementation.
function stringRows(source: unknown, key: string): string[] {
  if (!source || typeof source !== 'object') return [];
  const value = (source as Record<string, unknown>)[key];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function held(access: unknown): Set<string> {
  return new Set(
    [...stringRows(access, 'permissions'), ...stringRows(access, 'scopedPermissions')]
      .map((value) => value.trim().toLowerCase())
      // Defensive: if a scoped permission ever arrives as 'site-1:alerts.alerts.read',
      // the capability is the same either way, so the scope prefix is dropped.
      .map((value) => (value.includes(':') ? value.slice(value.lastIndexOf(':') + 1) : value))
      .filter(Boolean),
  );
}

function has(permissions: Set<string>, permission: string): boolean {
  return permissions.has(WILDCARD) || permissions.has(permission);
}

export function resolveAccess(access: unknown): ResolvedAccess {
  const permissions = held(access);
  return {
    granted: CAPABILITY_NAMES.filter((name) =>
      CAPABILITY_PERMISSIONS[name].every((permission) => has(permissions, permission)),
    ),
    canAcknowledge: has(permissions, ACKNOWLEDGE_PERMISSION),
    canTriage: has(permissions, TRIAGE_PERMISSION),
  };
}
