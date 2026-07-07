export const CANONICAL_PERMISSION_CATALOG = {
  alerts: {
    alerts: ['read', 'write', 'delete'],
    stats: ['read'],
    types: ['configure'],
    ingest: ['write'],
  },
  analytics: {
    perimeters: ['read', 'delete'],
    history: ['read'],
    lnpr: ['read'],
    kpis: ['read'],
    global_kpis: ['read'],
    tree_grid: ['read'],
    trends: ['read'],
    floor_traffic: ['read'],
    infrastructure: ['read'],
    leaderboards: ['read'],
    hot_cold_zones: ['read'],
    conversion: ['read'],
    directory: ['read'],
    camera_resets: ['execute'],
  },
  camera: {
    registry: ['read', 'write', 'delete'],
    streams: ['read'],
    ptz: ['control'],
  },
  dashboard: {
    snapshots: ['read'],
    history: ['read'],
    events: ['read'],
  },
  device: {
    enrollment: ['execute', 'configure'],
    csr: ['execute'],
    cert_rotation: ['execute'],
    rtsp_publish: ['execute'],
  },
  forensics: {
    searches: ['read', 'execute'],
    callbacks: ['write'],
  },
  iam: {
    permissions: ['read', 'write', 'delete'],
    roles: ['read', 'write', 'delete'],
    bindings: ['read', 'grant', 'revoke'],
    revocations: ['read', 'revoke'],
    audit: ['read'],
  },
  lpr: {
    recognitions: ['ingest'],
    policies: ['read', 'write', 'delete'],
    visits: ['annotate'],
    recordings: ['read'],
    gate: ['execute'],
    authorities: ['notify'],
    settings: ['configure'],
    purposes: ['read', 'write'],
  },
  legal: {
    acceptances: ['read'],
  },
  media: {
    recording_ingest: ['ingest'],
    alert_ingest: ['ingest'],
  },
  mongo: {
    databases: ['read', 'write', 'delete', 'aggregate', 'index', 'configure'],
    collections: ['read', 'write', 'delete', 'aggregate', 'index', 'configure'],
    documents: ['read', 'write', 'delete', 'aggregate', 'index', 'configure'],
  },
  operations: {
    ledger: ['read'],
    events: ['review', 'export'],
    evidence: ['view'],
    context: ['read', 'write'],
    rules: ['read', 'write', 'publish'],
    camera_capability: ['read', 'write'],
    reports: ['run'],
    identity: ['read', 'write'],
  },
  redis: {
    keys: ['read', 'write', 'delete', 'publish', 'subscribe', 'configure'],
    streams: ['read', 'write', 'delete', 'publish', 'subscribe', 'configure'],
    channels: ['read', 'write', 'delete', 'publish', 'subscribe', 'configure'],
  },
  recording: {
    files: ['read', 'delete'],
    signed_urls: ['export'],
  },
  recordings: {
    ingest: ['write'],
  },
  report: {
    jobs: ['execute'],
    summary: ['read'],
    template_data: ['read'],
    uploads: ['write'],
    recipients: ['read', 'configure'],
  },
  service_identity: {
    cert_rotation: ['execute'],
  },
  storage: {
    objects: ['read', 'write', 'delete', 'sign', 'configure'],
    signed_urls: ['read', 'write', 'delete', 'sign', 'configure'],
    buckets: ['read', 'write', 'delete', 'sign', 'configure'],
  },
  topology: {
    sites: ['read', 'write', 'delete'],
    zones: ['read', 'write', 'delete'],
    agents: ['read', 'write', 'delete'],
    features: ['read', 'write', 'delete'],
    polygons: ['read', 'write', 'delete'],
    ai_rule_criteria: ['read', 'write'],
    ai_rule_measurements: ['ingest'],
    device_identity: ['configure'],
    service_identity: ['configure'],
    device_certificates: ['read', 'configure'],
    sync: ['read'],
    calibration_readiness: ['write'],
  },
  watchlist: {
    people: ['read', 'write', 'delete'],
    matches: ['read'],
    subscribers: ['configure'],
    alerting: ['configure'],
    sync: ['read'],
  },
  ws: {
    tickets: ['execute'],
  },
} as const;

export type CanonicalPermissionCatalog = typeof CANONICAL_PERMISSION_CATALOG;

export function flattenCanonicalPermissionCatalog(): string[] {
  const services = Object.entries(CANONICAL_PERMISSION_CATALOG) as Array<
    [string, Record<string, readonly string[]>]
  >;
  return services.flatMap(([service, resources]) =>
    Object.entries(resources).flatMap(([resource, actions]) =>
      actions.map((action: string) => `${service}.${resource}.${action}`),
    ),
  );
}
