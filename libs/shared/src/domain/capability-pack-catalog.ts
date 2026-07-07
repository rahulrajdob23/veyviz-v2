export const CONNECTIVITY_MODES = ['tailscale', 'customer-vpn', 'dual', 'public-mtls'] as const;

export type ConnectivityMode = (typeof CONNECTIVITY_MODES)[number];
export type CapabilityPackState = 'enabled' | 'disabled';
export type CapabilityPackAuthSurface = 'human' | 'machine' | 'human-and-machine' | 'none';

export interface CapabilityPackCatalogEntry {
  id: string;
  version: string;
  menuIds: readonly string[];
  routes: readonly string[];
  permissions: readonly string[];
  authSurface: CapabilityPackAuthSurface;
  servicePackRefs: readonly string[];
  connectivityModes: readonly ConnectivityMode[];
  validationChecks: readonly string[];
  metadataOnly?: boolean;
}

export const CAPABILITY_PACK_CATALOG = [
  {
    id: 'platform-core',
    version: 'v1',
    menuIds: ['appShell', 'health'],
    routes: ['/login', '/api/healthz'],
    permissions: ['iam.permissions.read'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['platform-core'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['platform-core-service-pack-present', 'auth-boundaries-separated'],
  },
  {
    id: 'dashboard',
    version: 'v1',
    menuIds: ['dashboard'],
    routes: ['/'],
    permissions: ['dashboard.snapshots.read', 'dashboard.events.read'],
    authSurface: 'human',
    servicePackRefs: ['dashboard'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['dashboard-service-pack-present', 'dashboard-menu-capability-backed'],
  },
  {
    id: 'integrations',
    version: 'v1',
    menuIds: [],
    routes: ['/web-api/integrations'],
    permissions: [
      'integrations.subscriptions.read',
      'integrations.subscriptions.write',
      'integrations.webhooks.deliver',
    ],
    authSurface: 'human-and-machine',
    servicePackRefs: ['integrations'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: [
      'integrations-service-pack-present',
      'webhook-egress-default-deny',
      'webhook-signing-secret-ref-present',
    ],
    metadataOnly: true,
  },
  {
    id: 'alerts',
    version: 'v1',
    menuIds: ['alerts'],
    routes: ['/alerts'],
    permissions: ['alerts.alerts.read', 'alerts.alerts.write'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['alerts'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['alerts-service-pack-present'],
  },
  {
    id: 'live-video',
    version: 'v1',
    menuIds: ['live'],
    routes: ['/live'],
    permissions: ['camera.streams.read', 'camera.ptz.control'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['live-video'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['live-video-media-plane-present'],
  },
  {
    id: 'recordings',
    version: 'v1',
    menuIds: ['recordings'],
    routes: ['/recordings'],
    permissions: ['recording.files.read', 'recording.signed_urls.export'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['recordings'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['recordings-service-pack-present'],
  },
  {
    id: 'site-topology',
    version: 'v1',
    menuIds: ['siteTopology'],
    routes: ['/inventory', '/admin/tools/drawing'],
    permissions: [
      'camera.registry.read',
      'camera.registry.write',
      'camera.registry.delete',
      'topology.sites.read',
      'topology.zones.read',
      'topology.agents.read',
      'topology.features.read',
      'topology.polygons.read',
      'topology.polygons.write',
      'topology.polygons.delete',
      'topology.ai_rule_criteria.read',
      'topology.ai_rule_criteria.write',
    ],
    authSurface: 'human-and-machine',
    servicePackRefs: ['site-topology'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['site-topology-service-pack-present'],
  },
  {
    id: 'analytics',
    version: 'v1',
    menuIds: ['analytics'],
    routes: ['/analytics'],
    permissions: ['analytics.kpis.read', 'analytics.history.read'],
    authSurface: 'human',
    servicePackRefs: ['analytics'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['analytics-service-pack-present'],
  },
  {
    id: 'lnpr',
    version: 'v1',
    menuIds: ['lnpr'],
    routes: ['/lnpr', '/settings/lnpr'],
    permissions: ['lpr.policies.read', 'lpr.settings.configure'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['lnpr'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['lnpr-service-pack-present', 'lnpr-stream-not-durable-source-of-truth'],
  },
  {
    id: 'watchlist',
    version: 'v1',
    menuIds: ['watchlist'],
    routes: ['/watchlist'],
    permissions: ['watchlist.people.read', 'watchlist.alerting.configure'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['watchlist'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['watchlist-service-pack-present'],
  },
  {
    id: 'forensics',
    version: 'v1',
    menuIds: ['forensics'],
    routes: ['/forensics'],
    permissions: ['forensics.searches.read', 'forensics.searches.execute'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['forensics'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['forensics-service-pack-present'],
  },
  {
    id: 'reports',
    version: 'v1',
    menuIds: ['reports'],
    routes: ['/reports', '/settings/reports'],
    permissions: ['report.jobs.execute', 'report.summary.read'],
    authSurface: 'human',
    servicePackRefs: ['reports'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['reports-service-pack-present'],
  },
  {
    id: 'admin-iam',
    version: 'v1',
    menuIds: ['iam', 'settings'],
    routes: ['/settings', '/settings/iam'],
    permissions: ['iam.roles.read', 'iam.bindings.read'],
    authSurface: 'human',
    servicePackRefs: ['admin-iam'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['admin-iam-service-pack-present'],
  },
  {
    id: 'external-ingest',
    version: 'v1',
    menuIds: [],
    routes: ['/ingest-api', '/ingest-bootstrap'],
    permissions: [
      'lpr.recognitions.ingest',
      'media.alert_ingest.ingest',
      'topology.ai_rule_measurements.ingest',
    ],
    authSurface: 'machine',
    servicePackRefs: ['external-ingest'],
    connectivityModes: ['customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['machine-auth-not-human-auth', 'external-ingest-service-pack-present'],
  },
] as const satisfies readonly CapabilityPackCatalogEntry[];

export type KnownCapabilityPackId = (typeof CAPABILITY_PACK_CATALOG)[number]['id'];

export const CAPABILITY_PACK_CATALOG_BY_ID: Readonly<Record<string, CapabilityPackCatalogEntry>> =
  Object.freeze(Object.fromEntries(CAPABILITY_PACK_CATALOG.map((entry) => [entry.id, entry])));

export function getCapabilityPackCatalogEntry(id: string): CapabilityPackCatalogEntry | undefined {
  return CAPABILITY_PACK_CATALOG_BY_ID[id];
}

export function isKnownCapabilityPackId(id: string): id is KnownCapabilityPackId {
  return id in CAPABILITY_PACK_CATALOG_BY_ID;
}
