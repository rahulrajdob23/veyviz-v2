import { Diagram } from '../excalidraw.mjs';

export const file = '09-combined-platform-architecture.excalidraw';
export const title = 'Combined platform architecture - provisioning, AI enablement, Redis publishing';

// ---------------------------------------------------------------------------
// One grid for the whole canvas so every band lines up column-for-column and
// the gutters between columns are guaranteed dead space. Cross-band arrows
// travel only in those gutters, in the 30px horizontal gaps between bands, or
// on the right rail at x=1900 (every node ends at 1880).
// ---------------------------------------------------------------------------
const X = [80, 340, 600, 860, 1120, 1380, 1640]; // 7 columns, 240 wide, 20px gutters
const W = 240;
const MID = X.map((x) => x + W / 2); // 200 460 720 980 1240 1500 1760

// Vertical channels - no node ever occupies these x values.
const CH = { c2: 590, c3: 850, c4a: 1105, c4b: 1112, c5: 1370, c6: 1630, right: 1900 };

// Bands: [y, h] and the row the nodes sit on: [nodeY, nodeH].
const B1 = { y: 170, h: 215, ny: 245, nh: 115 }; // actors
const B2 = { y: 415, h: 205, ny: 485, nh: 115 }; // edge + entry
const B3 = { y: 650, h: 265, ny: 720, nh: 175 }; // control plane
const B4 = { y: 945, h: 265, ny: 1015, nh: 175 }; // executing authorities
const B5 = { y: 1240, h: 195, ny: 1305, nh: 110 }; // tenant data plane
const B6 = { y: 1465, h: 205, ny: 1530, nh: 115 }; // product services

// Horizontal rails in the gaps between bands.
const G12 = 402;
const G23 = 636;
const G34 = 936;
const G45 = 1225;
const G56 = 1450;

const BAND_X = 60;
const BAND_W = 1860;
const SIDE = 1960; // legend + notes column

export function build() {
  const d = new Diagram({
    title: 'Combined platform architecture - provisioning, AI enablement, Redis publishing',
    subtitle:
      'One canvas for the whole program: journey A provisions a tenant, journey B enables AI for one, journey C carries a vendor event to the customer. Colour is the build map - red must be built, green is verified working today. Verified against the repo 2026-08-04.',
  });

  d.band({ x: BAND_X, y: B1.y, w: BAND_W, h: B1.h, label: '1. Actors - who starts each journey', kind: 'human' });
  d.band({
    x: BAND_X,
    y: B2.y,
    w: BAND_W,
    h: B2.h,
    label: '2. Edge and entry - the only ways in. Browser talks to the web BFF; the phone and every machine talk to the API Gateway.',
    kind: 'authority',
  });
  d.band({
    x: BAND_X,
    y: B3.y,
    w: BAND_W,
    h: B3.h,
    label: '3. Platform control plane - services/tenancy (NEW, Pack 01). Tenant identity, lifecycle, entitlements, operations - never customer footage, alerts or faces.',
    kind: 'platform',
  });
  d.band({
    x: BAND_X,
    y: B4.y,
    w: BAND_W,
    h: B4.h,
    label: '4. Executing authorities - the control plane states desired config; each of these still does the work and owns the truth for its own domain.',
    kind: 'authority',
  });
  d.band({
    x: BAND_X,
    y: B5.y,
    w: BAND_W,
    h: B5.h,
    label: '5. Tenant data plane - Mongo is the durable per-service authority; Redis is transient and never the source of truth.',
    kind: 'data',
  });
  d.band({
    x: BAND_X,
    y: B6.y,
    w: BAND_W,
    h: B6.h,
    label: '6. Product services - tenant catalog consumers. Today each reads a deploy-time env JSON (C1); after Pack 03 WI-4 each reads tenancy.catalog.get and acks the revision.',
    kind: 'consumer',
  });

  const put = (band, col, id, label, sub, kind) =>
    d.node({ id, x: X[col], y: band.ny, w: W, h: band.nh, label, sub, kind });

  // ---- Band 1: actors -----------------------------------------------------
  put(B1, 0, 'operator', 'Veyviz operator', 'operator realm; enters a tenant only under a timed grant (Pack 05)', 'human');
  put(B1, 1, 'signup', 'Customer signing up', 'Pack 09: plan, cameras, region. Payment provider undecided (D3)', 'human');
  put(B1, 2, 'tenantadmin', 'Tenant admin', 'clicks Enable AI; invited by email, never handed a password (Pack 04)', 'human');
  put(B1, 3, 'approver', 'Platform approver', 'D6 sets the quorum: second person for admin-scope grants', 'human');
  put(B1, 4, 'edge', 'Cameras + site connector', 'RTSP and MQTT, client cert issued by the device CA', 'external');
  put(B1, 5, 'vendor', 'External AI vendor', 'own key + CSR; mTLS ingest and/or XADD to the publisher gateway', 'external');
  put(B1, 6, 'phone', 'Customer on phone / web', 'journey C is not finished until this box lights up', 'external');

  // ---- Band 2: edge and entry --------------------------------------------
  put(B2, 0, 'portal', 'Platform portal UI', 'NOT BUILT (Pack 02 WI-3). A customer-realm session gets 404', 'gap');
  put(B2, 1, 'webbff', 'web BFF (apps/web)', 'app/web-api/**; the browser never calls a service directly', 'authority');
  put(B2, 2, 'gateway', 'api-gateway', "/api/platform/** resolves against the reserved tenantId 'platform' (C3)", 'authority');
  put(B2, 3, 'assertion', 'Acting-tenant assertion', 'NOT BUILT (Pack 05 WI-3): operatorSub, actingTenantId, grantId, exp, jti', 'gap');
  put(B2, 4, 'mtlsedge', 'machine-ingress mTLS edge', 'external ingest terminates at the gateway (deploy/k8s external-ingest)', 'ok');
  put(B2, 5, 'redisgw', 'Redis publisher gateway', 'TLS-only, AOF; ACL grants only +xadd +ping +hello', 'ok');
  put(B2, 6, 'mobileapi', 'Mobile + product read APIs', 'mobile.v1.p0, strictly additive; the phone talks only to the gateway', 'authority');

  // ---- Band 3: platform control plane -------------------------------------
  put(
    B3,
    0,
    'aggregate',
    'Tenant aggregate',
    'id, slug, lifecycleState, planId, entitlementRevision, dataRegion, isolationTier, cellId, desired/observedConfigurationRevision',
    'platform',
  );
  put(
    B3,
    1,
    'ops',
    'Operation engine (saga)',
    'operationId, idempotencyKey, stepResults[], claim lease. POST returns 202 {tenantId, operationId, state} and never blocks',
    'platform',
  );
  put(
    B3,
    2,
    'entitle',
    'Entitlement snapshots',
    'revision, planId, modules{}, limits{cameras, sites, streams, retentionDays, aiPacks[], redisPublishers}. Single writer',
    'platform',
  );
  put(
    B3,
    3,
    'grants',
    'Support-access grants',
    'SupportAccessGrant{principalId, tenantId, scope, reason, ticketRef, approvedBy, startsAt, expiresAt, revokedAt}',
    'platform',
  );
  put(
    B3,
    4,
    'health',
    'Health read model',
    'TenantComponentStatus{tenantId, component, state, observedRevision, reportedAt}, newest wins, into deriveTenantReadiness()',
    'platform',
  );
  put(
    B3,
    5,
    'catalog',
    'Catalog projection',
    'ONE versioned document: revision + the five C1 surfaces. tenancy.catalog.get, cache <=30s, consumers ack the revision (D2)',
    'platform',
  );
  put(
    B3,
    6,
    'aiagg',
    'AiIntegration aggregate',
    'references only: serviceClientId, certificateSerial, subscriptionIds, redisPublisherId?, cameraIds, capabilityPack, readiness',
    'platform',
  );

  // ---- Band 4: executing authorities --------------------------------------
  put(
    B4,
    0,
    'kc',
    'Keycloak provisioner',
    'MISSING at runtime: realm, clients and roles exist only as a Helm-hook Job today. Port ensureRealm/ensureClient/ensureRealmRole (Pack 03 WI-2)',
    'gap',
  );
  put(
    B4,
    1,
    'iam',
    'IAM bootstrap',
    'roles prod.admin/prod.viewer + permission sets, zero bindings. DEFECT C7: upsertRole wraps delete-then-insert in an empty catch',
    'authority',
  );
  put(
    B4,
    2,
    'devid',
    'device-identity',
    'service clients keyed (tenant_id, client_id); bootstrap tokens 32 bytes stored as SHA-256, TTL 1-60 min, single-consume',
    'ok',
  );
  put(
    B4,
    3,
    'iac',
    'IaC reconciler',
    'Tier D only: Cloud Build -> Terraform -> Helm. Hours, scheduled - never on the 10-minute path (Pack 03 WI-6, decision D7)',
    'data',
  );
  put(
    B4,
    4,
    'rpl',
    'redis-publisher-lifecycle',
    'publishers tenant-scoped, 32-byte password shown once. G8: ACL sync is a 60s sweep with no lease and no revoke trigger',
    'authority',
  );
  put(
    B4,
    5,
    'bridge',
    'redis-publisher-bridge',
    'the 8-step cross-tenant validation chain is solid. G1 attribution read from the payload; G2 cursors in memory from 0-0; G3 no consumer groups',
    'gap',
  );
  put(
    B4,
    6,
    'aiadapter',
    'AI runtime adapter',
    'cross-repo, versioned contract: deployIntegration / pauseIntegration / undeployIntegration / reportObserved. Its P0s are Pack 10 gates',
    'external',
  );

  // ---- Band 5: tenant data plane ------------------------------------------
  put(B5, 0, 'realms', 'Keycloak realms', 'one per tenant, Cloud SQL; realm name = slug, reserved at placement', 'data');
  put(B5, 1, 'iamdb', 'IAM authority (Mongo)', 'roles, permissions, bindings - every collection tenant-keyed', 'data');
  put(B5, 2, 'didb', 'device-identity (Postgres)', 'service clients, certificates, bootstrap tokens, all tenant-keyed', 'data');
  put(B5, 3, 'audit', 'policy-audit', 'per-tenant hash chain; every IAM mutation and every grant action', 'data');
  put(B5, 4, 'gcs', 'Object storage', 'per-tenant prefixes: evidence, recordings, report PDFs', 'data');
  put(B5, 5, 'redis', 'Redis streams', 'gateway stream + forwarded streams. Transient, never the truth', 'data');
  put(B5, 6, 'mongo', 'Owner authorities (Mongo)', '13 service-prefixed databases; cross-database access denied', 'data');

  // ---- Band 6: product services / catalog consumers -----------------------
  put(B6, 0, 'reports', 'reports', 'REPORT_TENANT_CATALOG_JSON is its ONLY tenant source (C1)', 'consumer');
  put(B6, 1, 'topology', 'topology', 'workspace catalog; camera and site authority', 'consumer');
  put(B6, 2, 'opsledger', 'operations-ledger', 'OPERATIONS_LEDGER_TENANT_CONFIG_JSON per-tenant modules', 'consumer');
  put(B6, 3, 'watchlist', 'watchlist', 'projection + face photo signing; tenant-scoped outbox', 'consumer');
  put(B6, 4, 'mobexp', 'mobile-experience', "the phone's read model; tenant and site scoped", 'consumer');
  put(B6, 5, 'alerts', 'alerts', 'alert authority: create persists AND notifies in one call', 'consumer');
  put(B6, 6, 'analytics', 'analytics', 'workspace names; consumes the forwarded Redis streams with XREAD from $ (G3)', 'consumer');

  // =========================================================================
  // Legend + notes
  // =========================================================================
  d.legend({
    x: SIDE,
    y: 170,
    title: 'Legend = build map',
    items: [
      ['platform', 'New build - services/tenancy'],
      ['gap', 'MUST BE BUILT / defect to fix'],
      ['ok', 'Verified working today'],
      ['authority', 'Existing service, extended'],
      ['consumer', 'Reads the tenant catalog'],
      ['data', 'Datastore / slow path'],
      ['external', 'Outside our trust boundary'],
      ['human', 'Human action or decision'],
    ],
  });

  d.note({
    x: SIDE,
    y: 484,
    w: 400,
    kind: 'neutral',
    text: 'THREE JOURNEYS, drawn as routed paths. A (violet) provision a tenant: intent -> operation -> realm + IAM + catalog revision -> every consumer acks. B (blue) enable AI: AiIntegration -> service client, certificate, subscriptions, optional publisher. C (orange) a vendor event: XADD -> bridge -> analytics -> Mongo -> the customer sees it.',
  });

  d.note({
    x: SIDE,
    y: 654,
    w: 400,
    kind: 'platform',
    text: 'PHASES (README). 0 Unblock: staging DNS, Tailscale, the saved Terraform apply, notifications on, IAM write fix, Keycloak bootstrap idempotency. 1 See: packs 01 + 02. 2 Create: packs 03 + 04. 3 Operate safely: packs 05 + 06. 4 Enable AI: packs 07 + 08 (08 can start in phase 1). 5 Sell: packs 09 + 11 (connector + camera intake - see diagram 11). 6 Certify: pack 10. Critical path to the 10-minute demo: Phase 0 -> 01 -> 03 -> 04 -> 09.',
  });

  d.note({
    x: SIDE,
    y: 869,
    w: 400,
    kind: 'gap',
    text: 'NOT TRUE TODAY. There is no tenant CRUD, no operator console, no user-creation or invitation code anywhere. The tenant list is five deploy-time env JSONs plus three sign-in allowlists, enforced by validate-helm-runtime-chart.mjs. Adding one customer is a 21-step runbook ending in a Cloud Build and a Helm deploy. Nothing checks a tenant lifecycle state, so there is no way to suspend one.',
  });

  d.note({
    x: SIDE,
    y: 1074,
    w: 400,
    kind: 'ok',
    text: 'VERIFIED WORKING TODAY. Tenant is fixed at auth time from the Keycloak realm and the internal RPC adapter refuses any call without a tenantId. Service clients, certificates and bootstrap tokens are tenant-keyed at the schema level; rotation signs the replacement first, in one transaction. The Redis bridge already runs an 8-step cross-tenant validation chain and its ACLs grant only +xadd +ping +hello on the tenant prefix.',
  });

  d.note({
    x: SIDE,
    y: 1314,
    w: 400,
    kind: 'human',
    text: 'THE TEN-MINUTE ANSWER. Tier S (shared cell) can hit 10 minutes because every step above is a runtime API call - zero Terraform, zero Helm, zero image builds. Tier D (dedicated cell) runs the IaC reconciler and takes hours, scheduled. Decision D7 says whether Tier D is sold at launch.',
  });

  d.note({
    x: SIDE,
    y: 1494,
    w: 400,
    kind: 'authority',
    text: 'UNCHANGED BY ALL OF THIS. No cross-tenant principal is created: platform commands adopt the reserved "platform" tenant, and an operator entering a customer tenant carries a time-boxed assertion instead of a copied user. Every owner service stays tenant-scoped; none gains cross-tenant reach.',
  });

  // =========================================================================
  // JOURNEY A - provision a tenant (platform / violet)
  // =========================================================================
  d.arrow({ from: 'signup', to: 'webbff', kind: 'platform', label: 'A1 submit intent' });
  d.arrow({ from: 'operator', to: 'portal', kind: 'platform', label: 'A1 operator create' });
  d.arrow({ from: 'portal', to: 'webbff', kind: 'platform' });
  d.arrow({ from: 'webbff', to: 'gateway', kind: 'platform' });
  d.arrow({
    from: 'gateway',
    to: 'ops',
    fromSide: 's',
    toSide: 'n',
    kind: 'platform',
    label: 'A2 202 + operationId',
  });
  d.arrow({ from: 'ops', to: 'aggregate', kind: 'platform', label: 'A3 slug reserved' });
  d.arrow({ from: 'ops', to: 'entitle', kind: 'platform' });
  d.arrow({ from: 'ops', to: 'kc', fromSide: 's', toSide: 'n', kind: 'platform', label: 'A4 realm, 30-60s' });
  d.arrow({ from: 'ops', to: 'iam', fromSide: 's', toSide: 'n', kind: 'platform', label: 'A5 roles, no bindings' });
  d.arrow({
    from: 'ops',
    to: 'iac',
    fromSide: 's',
    toSide: 'n',
    kind: 'platform',
    dashed: true,
    label: 'Tier D only - hours',
  });
  d.arrow({
    from: 'ops',
    to: 'catalog',
    fromSide: 'n',
    toSide: 'n',
    kind: 'platform',
    via: [
      [MID[1], 700],
      [MID[5], 700],
    ],
    label: 'A6 write catalog revision',
  });
  d.arrow({
    from: 'entitle',
    to: 'catalog',
    fromSide: 'n',
    toSide: 'n',
    kind: 'platform',
    dashed: true,
    via: [
      [MID[2], 706],
      [MID[5], 706],
    ],
  });
  d.arrow({
    from: 'catalog',
    to: 'gateway',
    fromSide: 'n',
    toSide: 's',
    kind: 'consumer',
    dashed: true,
    via: [
      [MID[5], G23],
      [MID[2] + 60, G23],
    ],
    label: 'tenant labels, mobile allowlists, web login discovery',
  });

  // The catalog bus: one trunk down the free x=850 channel, then along the
  // band5/band6 gap into each consumer.
  const consumers = ['reports', 'topology', 'opsledger', 'watchlist', 'mobexp', 'alerts', 'analytics'];
  consumers.forEach((id, i) => {
    d.arrow({
      from: 'catalog',
      to: id,
      fromSide: 's',
      toSide: 'n',
      kind: 'consumer',
      bidirectional: i === 0,
      via: [
        [MID[5], G34 - 6],
        [CH.c3, G34 - 6],
        [CH.c3, G56],
        [MID[i], G56],
      ],
      label: i === 0 ? 'A7 get + ack observed revision' : undefined,
    });
  });

  // Authorities write their own data plane.
  d.arrow({ from: 'kc', to: 'realms', fromSide: 's', toSide: 'n', kind: 'authority' });
  d.arrow({ from: 'iam', to: 'iamdb', fromSide: 's', toSide: 'n', kind: 'authority' });
  d.arrow({ from: 'devid', to: 'didb', fromSide: 's', toSide: 'n', kind: 'authority' });
  d.arrow({
    from: 'iam',
    to: 'audit',
    fromSide: 's',
    toSide: 'n',
    kind: 'authority',
    dashed: true,
    via: [
      [MID[1], G45],
      [MID[3], G45],
    ],
    label: 'every mutation, hash chained',
  });
  d.arrow({ from: 'rpl', to: 'redis', fromSide: 's', toSide: 'n', kind: 'authority' });

  // Pack 05: approval and the acting-tenant assertion.
  d.arrow({
    from: 'approver',
    to: 'grants',
    fromSide: 's',
    toSide: 'n',
    kind: 'human',
    via: [
      [MID[3], G12],
      [CH.c4a, G12],
      [CH.c4a, 700],
    ],
  });
  d.arrow({
    from: 'grants',
    to: 'assertion',
    fromSide: 'n',
    toSide: 's',
    kind: 'gap',
    dashed: true,
    label: 'minted while the grant lives; jti denylisted on revoke',
  });

  // =========================================================================
  // JOURNEY B - enable AI for one tenant (authority / blue)
  // =========================================================================
  d.arrow({ from: 'tenantadmin', to: 'webbff', kind: 'authority', label: 'B1 Enable AI' });
  d.arrow({
    from: 'gateway',
    to: 'aiagg',
    fromSide: 's',
    toSide: 'n',
    kind: 'authority',
    via: [
      [MID[2], 630],
      [MID[6], 630],
    ],
    label: 'B2 create AiIntegration operation',
  });
  d.arrow({
    from: 'aiagg',
    to: 'devid',
    fromSide: 's',
    toSide: 'n',
    kind: 'authority',
    via: [
      [MID[6], G34],
      [MID[2], G34],
    ],
    label: 'B3 service client, least-privilege purposes',
  });
  d.arrow({
    from: 'aiagg',
    to: 'rpl',
    fromSide: 's',
    toSide: 'n',
    kind: 'authority',
    dashed: true,
    via: [
      [MID[6], G34 + 6],
      [MID[4], G34 + 6],
    ],
    label: 'B4 optional publisher (Pack 08)',
  });
  d.arrow({
    from: 'aiagg',
    to: 'aiadapter',
    fromSide: 's',
    toSide: 'n',
    kind: 'external',
    dashed: true,
    label: 'mode: managed only',
  });
  d.arrow({
    from: 'mtlsedge',
    to: 'devid',
    fromSide: 's',
    toSide: 'n',
    kind: 'gap',
    dashed: true,
    via: [
      [MID[4], 644],
      [CH.c4b, 644],
      [CH.c4b, 1005],
      [MID[2] + 100, 1005],
    ],
    label: 'cert status: TTL 30s, grace 600s - revocation lags up to 10 min',
  });

  // =========================================================================
  // JOURNEY C - an external vendor event reaches the customer (external)
  // =========================================================================
  d.arrow({ from: 'edge', to: 'mtlsedge', fromSide: 's', toSide: 'n', kind: 'external', label: 'RTSP + MQTT' });
  d.arrow({
    from: 'vendor',
    to: 'mtlsedge',
    fromSide: 's',
    toSide: 'n',
    kind: 'external',
    via: [
      [MID[5], G12],
      [MID[4] + 50, G12],
    ],
  });
  d.arrow({
    from: 'vendor',
    to: 'redisgw',
    fromSide: 's',
    toSide: 'n',
    kind: 'external',
    label: 'C1 XADD tenant:<id>:publisher:<pid>:<stream>',
  });
  d.arrow({
    from: 'redisgw',
    to: 'bridge',
    fromSide: 's',
    toSide: 'n',
    kind: 'external',
    via: [
      [MID[5], 648],
      [CH.c6, 648],
      [CH.c6, 1000],
    ],
    label: 'C2',
  });
  d.arrow({
    from: 'bridge',
    to: 'redis',
    fromSide: 's',
    toSide: 'n',
    kind: 'external',
    label: 'C3 forward, stamp source_message_id',
  });
  d.arrow({
    from: 'redis',
    to: 'analytics',
    fromSide: 's',
    toSide: 'w',
    kind: 'external',
    via: [
      [MID[5], G56],
      [CH.c6, G56],
      [CH.c6, B6.ny + B6.nh / 2],
    ],
    label: 'C4 analytics ingests',
  });
  d.arrow({ from: 'analytics', to: 'mongo', fromSide: 'n', toSide: 's', kind: 'external', label: 'C5 OWNER_PERSISTED' });
  d.arrow({
    from: 'mongo',
    to: 'mobileapi',
    fromSide: 'e',
    toSide: 'e',
    kind: 'external',
    via: [
      [CH.right, B5.ny + B5.nh / 2],
      [CH.right, B2.ny + B2.nh / 2],
    ],
    label: 'C6 READ_MODEL_PROJECTED',
  });
  d.arrow({
    from: 'mobileapi',
    to: 'phone',
    fromSide: 'n',
    toSide: 's',
    kind: 'external',
    label: 'C7 CUSTOMER_VISIBLE - only now may customerVisibleWrite be true (G5)',
  });

  // Observed state flows back up into the health read model.
  d.arrow({
    from: 'bridge',
    to: 'health',
    fromSide: 'n',
    toSide: 's',
    kind: 'platform',
    dashed: true,
    via: [
      [MID[5], 1000],
      [MID[4], 1000],
    ],
    label: 'per-publisher observed state (WI-3) - today a Helm boolean (G6)',
  });

  return d;
}
