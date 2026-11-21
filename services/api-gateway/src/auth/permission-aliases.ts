const LEGACY_TO_CANONICAL_PERMISSION_MAP: Record<string, string[]> = {
  'alert.view': ['alerts.alerts.read', 'alerts.stats.read'],
  'alert.manage': ['alerts.alerts.write', 'alerts.types.configure'],
  'analytics.view': [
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
  'analytics.manage': [
    'analytics.perimeters.delete',
    'analytics.camera_resets.execute',
  ],
  'camera.view': ['camera.registry.read', 'camera.streams.read'],
  'camera.update': ['camera.registry.write', 'camera.registry.delete'],
  'camera.control.ptz': ['camera.ptz.control'],
  'recording.view': ['recording.files.read'],
  'lpr.recordings.read': ['recording.files.read'],
  'recording.export': ['recording.signed_urls.export'],
  'recording.delete': ['recording.files.delete'],
  'report.run': ['report.jobs.execute', 'report.uploads.write'],
  'report.view': [
    'report.summary.read',
    'report.template_data.read',
    'report.recipients.read',
  ],
  'report.schedule': ['report.recipients.configure'],
  'operations.view': [
    'operations.ledger.read',
    'operations.rules.read',
    'operations.context.read',
    'operations.camera_capability.read',
  ],
  'operations.manage': [
    'operations.ledger.read',
    'operations.events.review',
    'operations.events.export',
    'operations.evidence.view',
    'operations.context.read',
    'operations.context.write',
    'operations.rules.read',
    'operations.rules.write',
    'operations.rules.publish',
    'operations.camera_capability.read',
    'operations.camera_capability.write',
    'operations.reports.run',
  ],
  'role.manage': [
    'iam.roles.read',
    'iam.roles.write',
    'iam.roles.delete',
    'iam.permissions.read',
    'iam.permissions.write',
    'iam.bindings.read',
    'iam.bindings.grant',
    'iam.bindings.revoke',
    'iam.revocations.read',
    'iam.revocations.revoke',
    'iam.audit.read',
    'legal.acceptances.read',
  ],
  'topology.view': [
    'topology.sites.read',
    'topology.zones.read',
    'topology.agents.read',
    'topology.features.read',
    'topology.polygons.read',
    'topology.ai_rule_criteria.read',
  ],
  'topology.manage': [
    'topology.sites.write',
    'topology.sites.delete',
    'topology.zones.write',
    'topology.zones.delete',
    'topology.agents.write',
    'topology.agents.delete',
    'topology.features.write',
    'topology.features.delete',
    'topology.polygons.write',
    'topology.polygons.delete',
    'topology.ai_rule_criteria.write',
    'topology.device_identity.configure',
    'topology.service_identity.configure',
  ],
  'watchlist.view': ['watchlist.people.read', 'watchlist.matches.read'],
  'watchlist.manage': [
    'watchlist.people.write',
    'watchlist.people.delete',
    'watchlist.alerting.configure',
  ],
  'watchlist.subscribers.configure': ['watchlist.alerting.configure'],
  'device.csr': ['device.csr.execute'],
  'device.rotate-cert': ['device.cert_rotation.execute'],
  'device.rtsp-publish': ['device.rtsp_publish.execute'],
  'service_identity.configure': ['topology.service_identity.configure'],
  'media.alert_ingest.ingest': ['alerts.ingest.write'],
  'media.recording_ingest.ingest': ['recordings.ingest.write'],
};

const CANONICAL_TO_LEGACY_PERMISSION_MAP = new Map<string, string[]>();
for (const [legacy, canonicals] of Object.entries(
  LEGACY_TO_CANONICAL_PERMISSION_MAP,
)) {
  canonicals.forEach((canonical) => {
    const existing = CANONICAL_TO_LEGACY_PERMISSION_MAP.get(canonical) ?? [];
    existing.push(legacy);
    CANONICAL_TO_LEGACY_PERMISSION_MAP.set(canonical, existing);
  });
}

function normalizePermission(value: string): string {
  return value.trim().toLowerCase();
}

function aliasesEnabled(): boolean {
  return process.env.IAM_ENABLE_PERMISSION_ALIASES !== 'false';
}

export function expandPermissionAliases(
  permissions: string[],
  { includeReverseAliases = true }: { includeReverseAliases?: boolean } = {},
): Set<string> {
  const expanded = new Set<string>();
  const enableAliases = aliasesEnabled();

  for (const permission of permissions) {
    const normalized = normalizePermission(permission);
    if (!normalized) continue;
    expanded.add(normalized);
    if (!enableAliases) continue;

    const canonicalAliases = LEGACY_TO_CANONICAL_PERMISSION_MAP[normalized];
    if (canonicalAliases?.length) {
      canonicalAliases.forEach((canonical) => expanded.add(canonical));
      continue;
    }

    if (!includeReverseAliases) continue;
    const legacyAliases = CANONICAL_TO_LEGACY_PERMISSION_MAP.get(normalized);
    if (legacyAliases?.length) {
      legacyAliases.forEach((legacy) => expanded.add(legacy));
    }
  }

  return expanded;
}

export function hasDirectPermission(
  permissions: string[],
  requiredPermission: string,
): boolean {
  const normalizedRequired = normalizePermission(requiredPermission);
  if (!normalizedRequired) return false;
  return permissions.some(
    (permission) => normalizePermission(permission) === normalizedRequired,
  );
}
