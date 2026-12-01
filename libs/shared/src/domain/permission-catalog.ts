/**
 * THIS CATALOG AND `CAPABILITY_PACK_CATALOG` ARE ONE LIST, AND THEY DISAGREED IN PRODUCTION.
 *
 * This file says what a permission IS -- `RoleUpsertSchema` and `iam.service.ts` refuse any key that
 * is not here. `capability-pack-catalog.ts` says which permissions a customer's modules GRANT. A key
 * granted by a pack but absent here is written straight into a tenant's role by the bootstrap, which
 * does not consult this file, and then refused the moment anything validates that role.
 *
 * That is what happened. `billing.subscription.read` and the three `integrations.*` keys were granted
 * by the `platform-core` and `integrations` packs and were in NEITHER of this file's service maps, so
 * every console-created customer's `prod.admin` carried four keys the product would not accept back.
 * Measured on the cell: the Access Control screen loads the role's full permission list into its Edit
 * dialog and posts ALL of it, so the save was refused with "One or more validations failed" no matter
 * what the operator ticked -- the four keys were always in the payload. Legacy env-bootstrapped
 * tenants held 171 keys and none of the four, so their roles saved fine and nothing looked broken.
 *
 * `billing` and `integrations` are added HERE rather than removed there, because both grants are
 * deliberate and load-bearing: `billing.subscription.read` marks the pay-to-restore surface AND keeps
 * a lapsed tenant's derived viewer role non-empty (`deriveRoleSpecs` refuses an empty `*.*.read`
 * subset, so removing it would fail the bootstrap of every lapsed customer), and the `integrations`
 * keys are the outbound webhook grant D9 defines.
 *
 * Neither service has a gateway route today, which is why they were missed: the rule for putting a
 * key on a PACK is "the gateway has a route carrying it". That rule is about what a grant OPENS. This
 * catalog is a different question -- whether the key is a legitimate name at all -- and a grant with
 * no route still has to be a name the validator accepts. `tools/architecture/check-menu-module-agreement.test.mjs`
 * now asserts the two files agree, so the next key added to a pack cannot be absent from here.
 */
export const CANONICAL_PERMISSION_CATALOG = {
  ai: {
    jobs: ['execute'],
  },
  alerts: {
    alerts: ['read', 'write', 'delete'],
    response_policies: ['read', 'configure'],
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
  // Granted by `platform-core`, so EVERY customer's derived roles carry it. No gateway route: it
  // marks the pay-to-restore surface for a lapsed tenant and keeps the derived viewer role's
  // `*.*.read` subset non-empty. See the header.
  billing: {
    subscription: ['read'],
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
  // D9's outbound webhook grant, carried by the `integrations` pack. No gateway route and no
  // customer screen -- the pack is `metadataOnly` for exactly that reason -- but the keys are real
  // names that reach a tenant's role, so they belong here. See the header.
  integrations: {
    subscriptions: ['read', 'write'],
    webhooks: ['deliver'],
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
    ledger_visits: ['read', 'write'],
    events: ['review', 'export'],
    evidence: ['view'],
    context: ['read', 'write'],
    rules: ['read', 'write', 'publish'],
    camera_capability: ['read', 'write'],
    reports: ['run'],
    identity: ['read', 'write'],
  },
  platform: {
    // `verify` gates accepting a customer whose provisioning verification could not be completed --
    // the operator override for `services/tenancy`'s `verify` step, which parks when nothing answers
    // and would otherwise park for ever. Its own action rather than folding into `approve` (that one
    // approves a signup request, before any provisioning has run) or into `platform.operations.retry`
    // (that one asks the machine to check again; this one records the answer it could not give).
    tenants: ['view', 'create', 'approve', 'suspend', 'delete', 'purge', 'verify'],
    // Veyviz's OWN staff, not a customer's users. `operators` is its own resource rather than an
    // action on `tenants` because the subject is different: a tenant is a customer, an operator is
    // a colleague, and `platform.tenants.view` must not start meaning "read the staff list".
    //
    // SPLIT INTO A READ AND A WRITE, the same split `tenants` makes and for the stronger reason.
    // `invite` is the most privileged action on this console: the human who redeems the link is
    // bound to `prod.admin`, which holds every key in this block including `tenants.delete`. So it
    // is the one action that can hand out every other one, and an account entitled to see who is on
    // staff is not thereby entitled to add to it. A resend rides `invite` — it IS an invite, minting
    // a fresh link and retiring the previous one.
    //
    // There is no `revoke` here and its absence is deliberate rather than pending: removing a BOUND
    // operator needs a binding delete, `/api/iam/bindings` is refused for the operator realm by
    // `PlatformRealmGuard`'s inverse fence, and a key with no route would fail this catalogue's own
    // route/grant set-equality assertion. It is a separate lane, named in the controller.
    operators: ['view', 'invite'],
    entitlements: ['manage'],
    placement: ['manage'],
    support_access: ['request', 'approve'],
    break_glass: ['execute'],
    ai: ['manage'],
    redis_publishers: ['manage'],
    audit: ['view'],
    operations: ['retry'],
  },
  redis: {
    keys: ['read', 'write', 'delete', 'publish', 'subscribe', 'configure'],
    streams: ['read', 'write', 'delete', 'publish', 'subscribe', 'configure'],
    channels: ['read', 'write', 'delete', 'publish', 'subscribe', 'configure'],
  },
  recording: {
    files: ['read', 'delete'],
    retention: ['configure'],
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
    supervision: ['read', 'configure'],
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
    recognitions: ['ingest'],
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
