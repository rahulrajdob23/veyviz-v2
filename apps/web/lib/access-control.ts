export type EffectiveAccessSummary = {
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  roles: string[];
  permissions: string[];
  scopedPermissions?: string[];
};

export type PermissionMatcher = {
  any?: string[];
  all?: string[];
  prefixesAny?: string[];
};

export const DASHBOARD_NAV_ACCESS: PermissionMatcher = {
  any: ['dashboard.snapshots.read', 'dashboard.history.read', 'dashboard.events.read'],
};

export const ALERTS_NAV_ACCESS: PermissionMatcher = {
  any: ['alerts.alerts.read'],
};

export const ANALYTICS_NAV_ACCESS: PermissionMatcher = {
  any: [
    'analytics.perimeters.read',
    'analytics.history.read',
    'analytics.lnpr.read',
    'analytics.kpis.read',
    'analytics.global_kpis.read',
    'analytics.tree_grid.read',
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

export const FORENSICS_NAV_ACCESS: PermissionMatcher = {
  any: [
    'watchlist.people.read',
    'watchlist.people.write',
    'watchlist.people.delete',
    'watchlist.matches.read',
    'forensics.searches.execute',
  ],
};

export const OPERATIONS_LEDGER_NAV_ACCESS: PermissionMatcher = {
  any: ['operations.ledger.read'],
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

export const WATCHLIST_NAV_ACCESS: PermissionMatcher = {
  any: [
    'watchlist.people.read',
    'watchlist.people.write',
    'watchlist.people.delete',
    'watchlist.matches.read',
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

export function hasAccess(
  access: Pick<EffectiveAccessSummary, 'permissions' | 'scopedPermissions'> | null | undefined,
  matcher?: PermissionMatcher,
): boolean {
  if (!matcher) return true;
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

export function hasDirectAccess(
  access: Pick<EffectiveAccessSummary, 'permissions' | 'scopedPermissions'> | null | undefined,
  matcher?: PermissionMatcher,
): boolean {
  if (!access) return false;
  return hasAccess(
    {
      permissions: access.permissions ?? [],
      scopedPermissions: [],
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
