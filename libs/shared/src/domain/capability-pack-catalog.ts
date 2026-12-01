import { isExplicitOnlyPermission } from './explicit-permission-policy';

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

/**
 * The permission array defines assignability; explicit-only actions are excluded from default grants.
 *
 * `deriveRoleSpecs` (services/iam/src/domain/tenant-role-bootstrap.service.ts:487) folds these
 * arrays into a provisioned tenant's `prod.admin`/`prod.viewer`, and `PermissionsGuard` refuses
 * every route whose `@RequirePermission` key is absent. Until 2026-08-19 these arrays named roughly
 * a third of the keys their own screens call, so a console-provisioned customer's administrator got
 * 35 keys against the 171 a legacy env-bootstrapped tenant holds -- measured live on
 * `mangoplantation`: dashboard denied, alerts denied, Access Control renders and cannot save, and
 * live video silently broken because nothing granted `ws.tickets.execute`.
 *
 * THE RULE, applied to every addition below: a key belongs on a pack when the gateway has a route
 * carrying `@RequirePermission('<key>')` that the pack's own screens call. A key with no route is a
 * decoy -- it reads as a grant, opens nothing, and hides the fact that the screen is unreachable.
 * So `alerts.alerts.delete`, `watchlist.matches.read`, `analytics.tree_grid.read`,
 * `lpr.policies.delete`, `lpr.gate.execute` and the `operations.*.{export,view,publish}` family are
 * deliberately NOT here despite a legacy tenant holding them: the gateway has no route for any of
 * them.
 *
 * MACHINE KEYS STAY OFF HUMAN PACKS. `mongo.*`, `redis.*`, `storage.*` and every `*.ingest` key are
 * on no human pack and must not be added to one -- a legacy `prod.admin` holds 51 storage/database
 * keys that gate nothing and never belonged on a person's role. `external-ingest` keeps them where
 * they belong and `isHumanPack` keeps that pack out of both derived roles.
 *
 * STILL GRANTED BY NO PACK, and each is an owner decision rather than an omission to be quietly
 * fixed: the whole Operations Ledger family (9 gateway keys), service-client enrolment
 * (`topology.service_identity.configure`), and `forensics`, which is a real pack the owner's
 * approved per-tier table names in no tier.
 *
 * DEVICE ENROLMENT WAS ON THAT LIST AND IS NOW ITS OWN SELLABLE `devices` PACK. The correction is
 * recorded rather than quietly applied, and it was made TWICE, so both steps are written down:
 *
 *   1. It was granted by no pack and named in no menu, which blocked every console-created customer
 *      at setup while legacy env-bootstrapped tenants -- whose flat 171-key role happened to include
 *      these keys -- kept working. Measured on the cell: a console-created `prod.admin` held 81 keys
 *      and none of the three. That asymmetry is why it went unnoticed for as long as no customer was
 *      created here.
 *   2. It was then put on the BASE `site-topology` pack, on my reasoning that no customer can use
 *      the product without a connector. THE OWNER REVERSED THAT, and he was right to: whether a
 *      customer enrols their own box is a COMMERCIAL decision of the same shape as Watchlist or LPR,
 *      and inferring it from "they need one to work" is a product decision that is his, not mine.
 *      Some customers will have their connector set up for them and should never see the screen.
 *
 * The three machine-side `device.*` keys stay off both, under the rule above.
 */
export const CAPABILITY_PACK_CATALOG = [
  {
    id: 'platform-core',
    version: 'v1',
    // No new menu id for `/billing`: it is where a LAPSED customer LANDS, not a sidebar entry, and
    // a menuId would put "Billing" in every tenant's navigation. `appShell` and `health` predate
    // this lane and are not sidebar entries either.
    menuIds: ['appShell', 'health'],
    // `/billing` is carried HERE rather than by a pack of its own, and that is the whole design.
    // BILL-001's pay-only sign-in is "platform-core and nothing else", and
    // `planCatalogueEntrySchema` refuses a degraded capability the plan does not already hold --
    // lapsing must never GAIN a customer anything. So a separate `billing-recovery` pack would
    // have had to be added to BOTH paying tiers, which in turn forces an edit to the gate named
    // "the seeded plans match the owner-approved per-tier screen table" so it admits a capability
    // the owner's approved table does not contain. That gate is the one worth leaving unedited.
    // Carrying the route on the pack every plan already holds introduces no new capability id
    // anywhere, and the owner-table gate passes untouched.
    routes: ['/login', '/api/healthz', '/billing'],
    // `iam.permissions.read` used to be here, and it is a member of BOTH `IAM_NAV_ACCESS` and
    // `SETTINGS_NAV_ACCESS` in `apps/web/lib/access-control.ts`, whose `any` lists `hasAccess`
    // treats as OR. So the one pack a lapsed customer keeps was opening the IAM and Settings
    // navigation and the `/iam` page body. The key moved to `admin-iam` -- the pack that is
    // supposed to open IAM -- and every plan that grants `platform-core` also grants `admin-iam`,
    // so no paying customer loses anything.
    //
    // `billing.subscription.read` replaced it and does two jobs, neither of them a product screen.
    // It marks the pay-to-restore surface, and it keeps the derived viewer role non-empty --
    // `deriveRoleSpecs` refuses a grant whose `*.*.read` subset is empty, so a permission-less
    // `platform-core` would make a lapsed tenant's bootstrap fail rather than sign in. It matches
    // no PRODUCT matcher in `apps/web/lib/access-control.ts`, which is what makes the pay-only
    // grant pay-only; `tools/deploy/tenancy-plan-catalogue.test.mjs` sweeps EVERY matcher in that
    // file rather than the two this lane happened to start from.
    //
    // Stated rather than smoothed over: this pack is `human-and-machine`, and a machine principal
    // CAN reach this key. An earlier version of this comment claimed no machine authorization path
    // derives permissions from capability packs; a reviewer contradicted it and the reviewer is
    // right. The path, read end to end:
    //   1. `deriveRoleSpecs` (services/iam/src/domain/tenant-role-bootstrap.service.ts:487-518)
    //      folds every pack whose `authSurface` is `human` OR `human-and-machine` (`isHumanPack`,
    //      :213-215) into the derived `prod.admin` / `prod.viewer` tenant roles, so this key lands
    //      in both.
    //   2. `upsertBinding` (services/iam/src/domain/iam.service.ts:1627-1670) accepts
    //      `principalType` of `user|client|device` (`PRINCIPAL_TYPES`, :29) against ANY existing
    //      tenant role, those two included.
    //   3. `PermissionsGuard` (services/api-gateway/src/auth/permissions.guard.ts:63,102-118)
    //      resolves those bindings with the request's own `principalType`, machine types included.
    // Service-client and mTLS permissions are established separately, but they are not the only
    // machine authorization path, which is what the old comment got wrong.
    //
    // NOT closed here, deliberately. An earlier round of this comment argued it COULD NOT be closed
    // by narrowing this pack to `human`, because `deriveRoleSpecs` would then skip it and a lapsed
    // tenant -- whose only pack this is -- would derive empty roles and hit `capabilityGrantsNothing`,
    // turning the pay-only sign-in BILL-001 requires into the lockout it forbids. THAT ARGUMENT IS
    // FALSE and a reviewer was right to say so: `isHumanPack` (:213-215) accepts `human` AND
    // `human-and-machine`, so narrowing to `human` keeps the pack folded into the derived roles and
    // empties nothing. It is left here corrected rather than deleted because a comment that
    // reassures with a false argument is worse than no comment, and the next reader would otherwise
    // re-derive it.
    //
    // The exposure is still real, and the metadata change alone would still not close it: step 2
    // above is generic. `upsertBinding` accepts a `client` or `device` principal against ANY
    // existing tenant role, and `PermissionsGuard` resolves those bindings whatever the principal
    // type -- neither consults the `authSurface` of the packs the role was derived from, so the
    // roles keep carrying this key no matter how the pack is labelled.
    //
    // THE CLOSURE, named so nobody re-derives it either: enforce auth-surface compatibility between
    // the ROLE and the PRINCIPAL, at binding time or at resolution -- refuse a machine principal
    // against a role derived from human packs. That is an IAM-boundary change touching
    // `iam.service.ts` and `permissions.guard.ts`, it changes what every existing binding is allowed
    // to do, and it belongs in its own lane rather than smuggled into a billing one.
    //
    // What bounds it until then: reaching the key needs an operator to DELIBERATELY bind a client or
    // device principal to `prod.admin`/`prod.viewer`, and the key gates nothing today because no
    // billing service exists in this repository -- its only consumers are the web app's pay-only
    // marker (`apps/web/lib/access-control.ts` BILLING_RECOVERY_ACCESS) and the role derivation
    // above. If a billing service is ever built, its authorization must not treat this key as
    // machine authority: checking the key alone is not enough, it must also check that the principal
    // is a user.
    permissions: ['billing.subscription.read'],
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
    permissions: ['dashboard.snapshots.read', 'dashboard.events.read', 'dashboard.history.read'],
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
    // `alerts.alerts.delete` is NOT here: no gateway route requires it. The alerts screen's own
    // three calls are the list, the acknowledge/close write, the rollup counters and the taxonomy
    // editor -- the counters and the editor are what a provisioned tenant was missing.
    permissions: [
      'alerts.alerts.read',
      'alerts.alerts.write',
      'alerts.response_policies.read',
      'alerts.response_policies.configure',
      'alerts.stats.read',
      'alerts.types.configure',
    ],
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
    // `ws.tickets.execute` is HUMAN, and its absence is why a provisioned tenant saw no picture.
    // `api/ws/ws-ticket.controller.ts:57-58` is `@Roles('admin','viewer')` and every live surface
    // goes through it -- the web preview canvas, the analytics page, the forensics workspace and
    // the LNPR hook all call `/web-api/ws-ticket` before a stream opens. It is also a member of the
    // built-in `forensics.operator` role, alongside plainly-human keys. It rides `live-video`
    // because that is the pack whose screens cannot function without it.
    permissions: ['camera.streams.read', 'camera.ptz.control', 'ws.tickets.execute'],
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
    permissions: ['recording.files.read', 'recording.signed_urls.export', 'recording.files.delete', 'recording.retention.configure'],
    authSurface: 'human-and-machine',
    servicePackRefs: ['recordings'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['recordings-service-pack-present'],
  },
  {
    id: 'site-topology',
    version: 'v1',
    // `drawings` is a menu id of its own so the drawing tool can be a navigable entry rather than a
    // button on another screen. It stays on THIS pack because the tool draws the zones and lines that
    // are site topology -- it is not separately sellable.
    menuIds: ['siteTopology', 'drawings'],
    routes: ['/inventory', '/admin/tools/drawing'],
    permissions: [
      'camera.registry.read',
      'camera.registry.write',
      'camera.registry.delete',
      'topology.sites.read',
      'topology.sites.write',
      'topology.sites.delete',
      'topology.zones.read',
      'topology.zones.write',
      'topology.zones.delete',
      'topology.agents.read',
      'topology.agents.write',
      'topology.agents.delete',
      'topology.features.read',
      'topology.features.write',
      'topology.features.delete',
      'topology.polygons.read',
      'topology.polygons.write',
      'topology.polygons.delete',
      'topology.ai_rule_criteria.read',
      'topology.ai_rule_criteria.write',
      // `topology.sync.read` is NOT here, and it was here in an earlier draft of this lane -- the
      // correction is recorded rather than quietly applied. It guards exactly two routes,
      // `GET /api/topology/{snapshot,changes}` (`api/topology/topology-sync.controller.ts:18,25`),
      // which are the EXTERNAL RUNTIME's sync feed: `apps/web/lib/service-clients.ts:29` offers it
      // in the service-client capability menu as "Read topology sync updates for the external
      // runtime", beside `lpr.recognitions.ingest` and `topology.ai_rule_measurements.ingest`. No
      // human screen calls either route. It also reaches a second door: `@RequirePermission` is OR
      // (`permissions.guard.ts:126` `required.find`), and
      // `api/service-clients/service-clients.controller.ts:241-245` accepts it as an ALTERNATIVE to
      // `topology.service_identity.configure` on the service-client webhook-config read -- an
      // owner-decision area this pack has no business opening. `watchlist.sync.read` is excluded
      // from the `watchlist` pack for the identical reason.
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
    // Two keys opened the Analytics NAVIGATION and none of the page's own panels. Every key below
    // carries a route on `api/analytics/analytics.controller.ts`; the panels they serve are the
    // ones a provisioned tenant watched fail one by one.
    //
    // `analytics.lnpr.read` is deliberately NOT here -- it rides `lnpr`, because BILL-001 puts the
    // Number-plate screens in `business` and this pack is in both tiers.
    permissions: [
      'analytics.kpis.read',
      'analytics.history.read',
      'analytics.global_kpis.read',
      'analytics.trends.read',
      'analytics.floor_traffic.read',
      'analytics.hot_cold_zones.read',
      'analytics.leaderboards.read',
      'analytics.conversion.read',
      'analytics.directory.read',
      'analytics.infrastructure.read',
      'analytics.perimeters.read',
      'analytics.perimeters.delete',
      'analytics.camera_resets.execute',
    ],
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
    // `analytics.lnpr.read` rides HERE rather than on `analytics`: it is the key the number-plate
    // visit list and its mobile equivalents read, and BILL-001 gives the Number-plate screens to
    // `business` while `analytics` is in both tiers. Putting it on `analytics` would hand every
    // starter customer the LNPR data the owner's approved table reserves for business.
    //
    // `lpr.policies.delete` and `lpr.gate.execute` are NOT here: no gateway route requires either,
    // so granting them would read as a grant and open nothing.
    permissions: [
      'lpr.policies.read',
      'lpr.settings.configure',
      'analytics.lnpr.read',
      'lpr.policies.write',
      'lpr.purposes.read',
      'lpr.purposes.write',
      'lpr.visits.annotate',
      'lpr.authorities.notify',
    ],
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
    // The screen could list people and configure alerting, and could not ADD or REMOVE one.
    //
    // `watchlist.sync.read` is NOT here, for the reason spelled out on `site-topology` above: it
    // guards `GET watchlist/{snapshot,changes}` (`api/watchlist/watchlist.controller.ts:59,66`),
    // the external runtime's sync feed, and `apps/web/lib/service-clients.ts:22` offers it in the
    // service-client capability menu. `watchlist.matches.read` is absent because no gateway route
    // requires it, despite a legacy `prod.admin` holding it.
    permissions: [
      'watchlist.people.read',
      'watchlist.people.write',
      'watchlist.people.delete',
      'watchlist.alerting.configure',
    ],
    authSurface: 'human-and-machine',
    servicePackRefs: ['watchlist'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['watchlist-service-pack-present'],
  },
  {
    /**
     * DEVICE ENROLMENT, AS A MODULE THE OPERATOR TICKS -- not a base tool.
     *
     * It briefly sat on the BASE `site-topology` pack, on the reasoning that no customer can use the
     * product without a connector. The owner corrected that: whether a customer enrols their own box
     * is a COMMERCIAL decision, the same shape as Watchlist or LPR, and inferring it from "they need
     * one to work" is a product decision I do not get to take. Some customers will have their
     * connector set up for them and should never see this screen.
     *
     * Before either of those it was granted by NO pack and named in no menu at all, which is what
     * blocked every console-created customer at setup while legacy env-bootstrapped tenants -- whose
     * flat 171-key role happened to include these keys -- kept working. That asymmetry is why it went
     * unnoticed, and it is the reason this pack exists rather than the keys being left off entirely.
     *
     * Sellability is DERIVED: `SELLABLE_MODULE_IDS` is every human pack that is neither a base tool
     * nor deferred, so declaring this pack is what puts Devices on the Plan & Features screen. It is
     * off until an operator ticks it, like every other module.
     *
     * EXACTLY THREE PERMISSIONS, and the closure is measured rather than chosen: every route on
     * `api/device/device.controller.ts` requires `topology.device_identity.configure` alone, or ORed
     * with one of the two `topology.device_certificates.*` keys.
     *
     * `device.csr.execute`, `device.enrollment.{execute,configure}`, `device.cert_rotation.execute`
     * and `device.rtsp_publish.execute` are DELIBERATELY ABSENT: they are the connector's OWN
     * credentials, presented by the box at the machine ingress door, and no human screen calls a
     * route carrying them. A legacy `prod.admin` holding them is evidence of the machine-keys-on-a-
     * human-pack mistake this file's header names, not a precedent for repeating it.
     *
     * `topology.service_identity.configure` is absent too: that gates Service Clients, a separate
     * owner-decision area, not device enrolment.
     */
    id: 'devices',
    version: 'v1',
    menuIds: ['devices'],
    routes: ['/devices'],
    permissions: [
      'topology.device_identity.configure',
      'topology.device_certificates.read',
      'topology.device_certificates.configure',
    ],
    authSurface: 'human',
    servicePackRefs: ['site-topology'],
    connectivityModes: ['tailscale', 'customer-vpn', 'dual', 'public-mtls'],
    validationChecks: ['site-topology-service-pack-present'],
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
    // Reports could be RUN and summarised, and the scheduled-delivery half BILL-001 names as a
    // `business` feature ("scheduled email/WhatsApp reports") had no key at all: the recipient list
    // could be neither read nor edited, so nothing could be scheduled to anybody.
    permissions: [
      'report.jobs.execute',
      'report.summary.read',
      'report.template_data.read',
      'report.uploads.write',
      'report.recipients.read',
      'report.recipients.configure',
    ],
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
    // `iam.permissions.read` sits here rather than in `platform-core` because this is the pack
    // that opens IAM. Keeping it on the pack every tenant holds -- including a lapsed one -- was
    // what let a non-paying customer into IAM and Settings.
    //
    // THREE READ KEYS AND NO WRITE KEY IS WHY THE ACCESS CONTROL TAB RENDERED AND COULD NOT SAVE --
    // the owner measured exactly that on `mangoplantation`. A tenant administrator who cannot grant
    // a role cannot onboard their own staff, so the product's own administration was unreachable
    // for every console-provisioned customer.
    //
    // `legal.acceptances.read` rides here rather than on `platform-core`: it is the Settings
    // screen's read of who accepted which document, and `platform-core` is the pack a LAPSED
    // customer keeps, where it would open a screen BILL-001 says they do not get.
    permissions: [
      'iam.roles.read',
      'iam.roles.write',
      'iam.roles.delete',
      'iam.bindings.read',
      'iam.bindings.grant',
      'iam.bindings.revoke',
      'iam.permissions.read',
      'iam.permissions.write',
      'iam.permissions.delete',
      'iam.revocations.read',
      'iam.revocations.revoke',
      'iam.audit.read',
      'legal.acceptances.read',
    ],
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
      'watchlist.recognitions.ingest',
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

/**
 * Only packs a HUMAN can authenticate against — the ones that fold into a tenant's derived
 * `prod.admin`/`prod.viewer`. `external-ingest` is `machine`, and its keys belong to device and
 * service-client identities rather than to a person's role.
 *
 * LIVES HERE, NOT IN THE IAM SERVICE, and that is the point: `deriveRoleSpecs` folds the roles and
 * `capabilityGrantFingerprint` decides when they need re-deriving, so the two MUST agree on which
 * packs count. A second copy of this predicate is how a pack silently starts being granted by one
 * of them and not the other. Structural — read off the pack's own `authSurface` rather than a
 * hand-kept list of pack ids that would go stale the day a pack is added.
 */
export function isHumanCapabilityPack(entry: CapabilityPackCatalogEntry): boolean {
  return entry.authSurface === 'human' || entry.authSurface === 'human-and-machine';
}

const VIEWER_MANAGEMENT_READS = new Set([
  'iam.permissions.read', 'iam.roles.read', 'iam.bindings.read',
  'iam.revocations.read', 'iam.audit.read', 'legal.acceptances.read',
]);

export function isViewerCapabilityPermission(permission: string, capabilityId: string): boolean {
  return (permission.split('.')[2] === 'read' && !VIEWER_MANAGEMENT_READS.has(permission)) ||
    (capabilityId === 'live-video' && permission === 'ws.tickets.execute');
}

/**
 * A stable digest of everything that decides a human role's permissions.
 *
 * IT IS THE REPAIR SWEEP'S "HAS THE ANSWER CHANGED?" AND NOTHING ELSE. `TenantOperationEngine`
 * builds a per-tenant idempotency key from it, and the unique index on
 * `{ tenantId, operationType, idempotencyKey }` then does all the work: while this value is
 * unchanged a re-run finds the row it already wrote and opens nothing, and the first boot after
 * these arrays change opens exactly one repair per tenant. So the sweep is a no-op forever until
 * the grant actually moves.
 *
 * DERIVED RATHER THAN DECLARED, deliberately. A hand-bumped `GRANT_VERSION = 'v2'` constant is one
 * more thing to forget, and forgetting it means an edit to the arrays above silently never reaches
 * a single existing customer — which is the exact failure this whole lane exists to repair. A
 * digest cannot be forgotten.
 *
 * Machine packs are excluded because they are excluded from the derivation: `external-ingest`
 * changing moves no human role, and sweeping every tenant for it would be churn that repairs
 * nothing. Ids are sorted with their permissions so that reordering an array — which the derivation
 * sorts away anyway — is not mistaken for a change.
 *
 * THE PARAMETER EXISTS SO THE ONE PROPERTY THAT MATTERS CAN BE PUT TO IT DIRECTLY. Every caller
 * passes nothing; a test passes a perturbed catalog and asserts the digest moved. Without it the
 * claim this whole repair rests on — "an edit to the arrays above reaches every existing customer"
 * — is untestable without editing the arrays, which is to say untested.
 */
export function capabilityGrantFingerprint(
  catalog: readonly CapabilityPackCatalogEntry[] = CAPABILITY_PACK_CATALOG,
): string {
  const material = catalog
    .filter(isHumanCapabilityPack)
    .map((entry) => {
      const permissions = entry.permissions.filter((permission) => !isExplicitOnlyPermission(permission)).sort();
      return `${entry.id}=${permissions.join(',')};viewer=${permissions.filter((permission) => isViewerCapabilityPermission(permission, entry.id)).join(',')}`;
    })
    .sort()
    .join('|');
  // FNV-1a, 32-bit, rendered hex. Not a security boundary and never presented as one: this value
  // only has to CHANGE when the grant changes, and it is compared against a copy of itself in an
  // idempotency key. Hand-rolled rather than `node:crypto` because this module is imported by the
  // web app as well as by services, and pulling a Node builtin in here would break that bundle.
  let hash = 0x811c9dc5;
  for (let index = 0; index < material.length; index += 1) {
    hash ^= material.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
