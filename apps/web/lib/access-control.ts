export type EffectiveAccessSummary = {
  tenant?: { realm: string; displayName: string };
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  roles: string[];
  permissions: string[];
  scopedPermissions?: string[];
  runtimeCapabilities?: {
    dashboardStatsAllAuthorizedSites?: boolean;
    dashboardStatsSiteId?: string | null;
    sdTicket?: { cameraId: string; allowed: boolean };
  };
};

export type PermissionMatcher = {
  rolesAll?: string[];
  any?: string[];
  all?: string[];
  prefixesAny?: string[];
};

export const DASHBOARD_NAV_ACCESS: PermissionMatcher = {
  any: ['dashboard.snapshots.read', 'dashboard.history.read', 'dashboard.events.read'],
};

export const ALERTS_NAV_ACCESS: PermissionMatcher = {
  any: ['alerts.alerts.read', 'alerts.response_policies.read'],
};

/**
 * ANALYTICS ACCEPTS ONLY ITS OWN MODULE'S KEYS. `analytics.lnpr.read` is granted by the `lnpr` pack,
 * not by `analytics` -- BILL-001 reserves the Number-plate screens for `business` -- so accepting it
 * here put Analytics in the sidebar of a customer who bought LPR and NOT Analytics. Same shape as the
 * Forensics leak, one module over, and it would have shipped unnoticed for the same reason: the menus
 * are gated in this file and the modules that grant their keys in another.
 *
 * `analytics.tree_grid.read` is dropped as well, for a different reason: NO capability pack grants
 * it, because the gateway carries no route for it. A key nothing can hold cannot open a menu, so it
 * read as coverage while contributing nothing -- the kind of decoy that makes the next reader believe
 * this list is wider than it is.
 */
export const ANALYTICS_NAV_ACCESS: PermissionMatcher = {
  any: [
    'analytics.perimeters.read',
    'analytics.history.read',
    'analytics.kpis.read',
    'analytics.global_kpis.read',
    'analytics.trends.read',
    'analytics.floor_traffic.read',
    'analytics.infrastructure.read',
    'analytics.leaderboards.read',
    'analytics.hot_cold_zones.read',
    'analytics.conversion.read',
    'analytics.directory.read',
  ],
};

export const LNPR_NAV_ACCESS: PermissionMatcher = {
  any: ['analytics.lnpr.read'],
};

export const LNPR_SETTINGS_ACCESS: PermissionMatcher = {
  any: [
    'lpr.settings.configure',
    'lpr.purposes.read',
    'lpr.purposes.write',
    'alerts.types.configure',
  ],
};

export const LIVE_NAV_ACCESS: PermissionMatcher = {
  any: ['camera.streams.read'],
};

export const LIVE_PTZ_ACCESS: PermissionMatcher = {
  any: ['camera.ptz.control'],
};

export const RECORDINGS_NAV_ACCESS: PermissionMatcher = {
  any: ['recording.files.read'],
};

/**
 * FORENSICS ACCEPTS ONLY ITS OWN MODULE'S KEYS, and that is the fix for the defect the owner saw:
 * a customer with Forensics switched OFF in the console still had Forensics in their sidebar.
 *
 * It used to accept the four `watchlist.people.*` / `watchlist.matches.read` keys as well. Because a
 * tenant's permissions are DERIVED from its enabled modules, accepting another module's keys makes a
 * menu appear on the strength of a module the customer did not buy -- Watchlist on, Forensics off,
 * Forensics in the navigation. Measured on the cell: the customer's role held `watchlist.people.*`
 * and no `forensics.*` key at all, and the entry rendered.
 *
 * This is what "the module set should gate the menu" reduces to, and it needs no new server call to
 * do it: the permission list the browser already holds IS the module set, projected. A menu matcher
 * confined to its own module's keys therefore tracks the ticks in the console exactly.
 *
 * The page keeps its watchlist-only workspace for a tenant that HAS Forensics -- that is a real
 * mode, not a leak. What changes is that a tenant WITHOUT the module never gets there.
 * `watchlist.matches.read` is absent for a second reason as well: no capability pack grants it,
 * because the gateway has no route for it, so it is a key that can never be held.
 */
export const FORENSICS_NAV_ACCESS: PermissionMatcher = {
  any: ['forensics.searches.read', 'forensics.searches.execute'],
};

export const OPERATIONS_LEDGER_NAV_ACCESS: PermissionMatcher = {
  any: ['operations.ledger.read'],
};
export const OPERATIONS_LEDGER_MENU_ACCESS: PermissionMatcher = {
  any: ['operations.ledger.read', 'operations.ledger_visits.read'],
};

export const OPERATIONS_EVENT_REVIEW_ACCESS: PermissionMatcher = {
  any: ['operations.events.review'],
};

export const OPERATIONS_CONTEXT_WRITE_ACCESS: PermissionMatcher = {
  any: ['operations.context.write'],
};

export const OPERATIONS_CAMERA_CAPABILITY_WRITE_ACCESS: PermissionMatcher = {
  any: ['operations.camera_capability.write'],
};

export const OPERATIONS_REPORT_RUN_ACCESS: PermissionMatcher = {
  any: ['operations.reports.run'],
};

// `watchlist.matches.read` is dropped: no capability pack grants it, because the gateway has no
// route for it, so it could never open this menu. The three `people` keys and `alerting.configure`
// are the `watchlist` pack's own grant and are what actually decide this entry.
export const WATCHLIST_NAV_ACCESS: PermissionMatcher = {
  any: [
    'watchlist.people.read',
    'watchlist.people.write',
    'watchlist.people.delete',
    'watchlist.alerting.configure',
  ],
};

export const RECORDING_EXPORT_ACCESS: PermissionMatcher = {
  any: ['recording.signed_urls.export'],
};

export const RECORDING_DELETE_ACCESS: PermissionMatcher = {
  any: ['recording.files.delete'],
};

export const INVENTORY_NAV_ACCESS: PermissionMatcher = {
  any: [
    'topology.sites.read',
    'topology.agents.read',
    'topology.zones.read',
    'camera.registry.read',
    'topology.features.read',
    'topology.polygons.read',
    'topology.ai_rule_criteria.read',
    'topology.sites.write',
    'topology.agents.write',
    'topology.zones.write',
    'camera.registry.write',
    'topology.features.write',
    'topology.polygons.write',
    'topology.ai_rule_criteria.write',
    'topology.sites.delete',
    'topology.agents.delete',
    'topology.zones.delete',
    'camera.registry.delete',
    'topology.features.delete',
    'topology.polygons.delete',
  ],
};

export const INVENTORY_ANALYTICS_DATA_ACCESS: PermissionMatcher = {
  any: ['analytics.perimeters.read'],
};

export const IAM_NAV_ACCESS: PermissionMatcher = {
  rolesAll: ['admin'],
  any: [
    'iam.permissions.read',
    'iam.roles.read',
    'iam.bindings.read',
    'iam.revocations.read',
    'iam.audit.read',
  ],
};

export const IAM_BINDINGS_REVOKE_ACCESS: PermissionMatcher = {
  any: ['iam.bindings.revoke'],
};

export const LEGAL_ACCEPTANCE_AUDIT_ACCESS: PermissionMatcher = {
  rolesAll: ['admin'],
  any: ['legal.acceptances.read'],
};

export const SETTINGS_NAV_ACCESS: PermissionMatcher = {
  any: [
    'alerts.types.configure',
    'lpr.settings.configure',
    'lpr.purposes.read',
    'lpr.purposes.write',
    'report.recipients.read',
    'report.recipients.configure',
    'topology.device_identity.configure',
    'topology.device_certificates.read',
    'topology.device_certificates.configure',
    'legal.acceptances.read',
    'iam.permissions.read',
    'iam.roles.read',
    'iam.bindings.read',
    'iam.revocations.read',
    'iam.audit.read',
  ],
};

export const ALERT_NOTIFICATION_ROUTING_ACCESS: PermissionMatcher = {
  any: ['alerts.types.configure'],
};

export const REDIS_PUBLISHER_MANAGE_ACCESS: PermissionMatcher = {
  any: ['topology.service_identity.configure'],
};

export const ADMIN_DRAWING_TOOL_ACCESS: PermissionMatcher = {
  any: ['topology.features.write', 'topology.polygons.write', 'topology.ai_rule_criteria.write'],
};

export const DEVICES_NAV_ACCESS: PermissionMatcher = {
  rolesAll: ['admin'],
  any: [
    'topology.device_identity.configure',
    'topology.device_certificates.read',
    'topology.device_certificates.configure',
  ],
};

export const REPORT_EXECUTE_ACCESS: PermissionMatcher = {
  any: ['report.jobs.execute'],
};

export const REPORT_SUMMARY_ACCESS: PermissionMatcher = {
  any: ['report.summary.read'],
};

export const REPORT_TEMPLATE_ACCESS: PermissionMatcher = {
  any: ['report.template_data.read'],
};

export const REPORTS_NAV_ACCESS: PermissionMatcher = {
  any: [
    'report.jobs.execute',
    'report.summary.read',
    'report.template_data.read',
    'report.uploads.write',
    'report.recipients.read',
    'report.recipients.configure',
  ],
};

export const SERVICE_CLIENT_MANAGE_ACCESS: PermissionMatcher = {
  any: ['topology.service_identity.configure'],
};

export const FORENSICS_SEARCH_ACCESS: PermissionMatcher = {
  any: ['forensics.searches.execute'],
};

export const WATCHLIST_READ_ACCESS: PermissionMatcher = {
  any: [
    'watchlist.people.read',
    'watchlist.people.write',
    'watchlist.people.delete',
    'watchlist.matches.read',
  ],
};

export const WATCHLIST_MANAGEMENT_ACCESS: PermissionMatcher = {
  any: ['watchlist.people.write', 'watchlist.people.delete'],
};

export const WATCHLIST_ALERTING_ACCESS: PermissionMatcher = {
  any: ['watchlist.alerting.configure', 'alerts.types.configure'],
};

// The one permission BILL-001's degraded (pay-only) capability pack grants. Deliberately NOT a
// product-screen matcher: `isPayOnlyAccess` in lib/menu-config.ts reads it as the marker that a
// principal is a lapsed customer rather than a principal with no grant at all.
export const BILLING_RECOVERY_ACCESS: PermissionMatcher = {
  any: ['billing.subscription.read'],
};

export function hasAccess(
  access: (Pick<EffectiveAccessSummary, 'permissions' | 'scopedPermissions'> & Partial<Pick<EffectiveAccessSummary, 'roles'>>) | null | undefined,
  matcher?: PermissionMatcher,
): boolean {
  if (!matcher) return true;
  if (matcher.rolesAll?.some((role) => !access?.roles?.includes(role))) return false;
  const permissionSet = new Set([
    ...(access?.permissions ?? []),
    ...(access?.scopedPermissions ?? []),
  ]);

  if (matcher.all?.length && !matcher.all.every((permission) => permissionSet.has(permission))) {
    return false;
  }

  const anyChecks: boolean[] = [];
  if (matcher.any?.length) {
    anyChecks.push(matcher.any.some((permission) => permissionSet.has(permission)));
  }
  if (matcher.prefixesAny?.length) {
    anyChecks.push(
      Array.from(permissionSet).some((permission) =>
        matcher.prefixesAny?.some((prefix) => permission.startsWith(prefix)),
      ),
    );
  }

  if (!anyChecks.length) return true;
  return anyChecks.some(Boolean);
}

export function canReadDashboardStatsForSite(
  access: EffectiveAccessSummary | null | undefined,
  siteId: string | null | undefined,
): boolean {
  return Boolean(
    siteId &&
      hasAccess(access, { any: ['analytics.history.read'] }) &&
      (access?.runtimeCapabilities?.dashboardStatsSiteId === siteId ||
        access?.runtimeCapabilities?.dashboardStatsAllAuthorizedSites === true),
  );
}

export function hasDirectAccess(
  access: (Pick<EffectiveAccessSummary, 'permissions' | 'scopedPermissions'> & Partial<Pick<EffectiveAccessSummary, 'roles'>>) | null | undefined,
  matcher?: PermissionMatcher,
): boolean {
  if (!access) return false;
  return hasAccess(
    {
      permissions: access.permissions ?? [],
      scopedPermissions: [],
      roles: access.roles,
    },
    matcher,
  );
}

export function canFetchProtectedFrontendData({
  status,
  accessLoading,
  access,
  matcher,
}: {
  status: 'authenticated' | 'loading' | 'unauthenticated';
  accessLoading: boolean;
  access: Pick<EffectiveAccessSummary, 'permissions' | 'scopedPermissions'> | null | undefined;
  matcher: PermissionMatcher;
}): boolean {
  return status === 'authenticated' && !accessLoading && hasAccess(access, matcher);
}

export function canManageRedisPublishers(
  access:
    | Pick<EffectiveAccessSummary, 'roles' | 'permissions' | 'scopedPermissions'>
    | null
    | undefined,
  sessionRoles?: string[] | null,
): boolean {
  const roles = new Set([...(access?.roles ?? []), ...(sessionRoles ?? [])]);
  return roles.has('admin') && hasDirectAccess(access, REDIS_PUBLISHER_MANAGE_ACCESS);
}

export function canRevokeIamBindings(
  access:
    | Pick<EffectiveAccessSummary, 'roles' | 'permissions' | 'scopedPermissions'>
    | null
    | undefined,
  sessionRoles?: string[] | null,
): boolean {
  const roles = new Set([...(access?.roles ?? []), ...(sessionRoles ?? [])]);
  return roles.has('admin') && hasAccess(access, IAM_BINDINGS_REVOKE_ACCESS);
}

export function canAccessAdminDrawingTools(
  access:
    | Pick<EffectiveAccessSummary, 'roles' | 'permissions' | 'scopedPermissions'>
    | null
    | undefined,
  sessionRoles?: string[] | null,
): boolean {
  const roles = new Set([...(access?.roles ?? []), ...(sessionRoles ?? [])]);
  return roles.has('admin') && hasDirectAccess(access, ADMIN_DRAWING_TOOL_ACCESS);
}

/**
 * Detects a permission denial in a fetch error string. The BFF surfaces upstream failures as
 * plain messages rather than structured errors, so screens sniff the status out of the text to
 * show "you are not authorized" instead of a generic failure.
 */
export function isForbiddenErrorMessage(error: string | null | undefined): boolean {
  if (!error) return false;
  return /\bstatus\s+403\b/i.test(error) || /\b403\b/.test(error);
}
