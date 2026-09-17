import { Diagram } from '../excalidraw.mjs';

export const file = '01-tenant-provisioning-architecture.excalidraw';
export const title = 'Multi-tenant provisioning - target architecture';

const COL = { entry: 80, plane: 420, auth: 760, data: 1100 };
const COL_W = 300;
const NODE_W = 250;
const BAND_Y = 170;
const BAND_H = 640;
const ROW = (i) => 240 + i * 118;

export function build() {
  const d = new Diagram({
    title: 'Multi-tenant provisioning - target architecture',
    subtitle:
      'One control plane owns tenant identity, lifecycle and entitlements. Existing services stay the executing authorities for their own domain. Verified against the repo 2026-08-04.',
  });

  d.band({ x: COL.entry, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Entry points', kind: 'human' });
  d.band({ x: COL.plane, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Platform control plane', kind: 'platform' });
  d.band({ x: COL.auth, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Executing authorities', kind: 'authority' });
  d.band({ x: COL.data, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Tenant data plane', kind: 'data' });
  d.band({ x: 80, y: 870, w: 1320, h: 250, label: 'Catalog consumers - today read deploy-time env JSON', kind: 'consumer' });

  const n = (col, i, id, label, sub, kind) =>
    d.node({ id, x: col + (COL_W - NODE_W) / 2, y: ROW(i), w: NODE_W, label, sub, kind });

  n(COL.entry, 0, 'signup', 'Self-service signup', 'Pack 09 - plan, cameras, region', 'human');
  n(COL.entry, 1, 'operator', 'Operator portal', 'Pack 02 - create, approve, retry', 'human');
  d.note({
    x: COL.entry + 25,
    y: ROW(2) + 10,
    w: NODE_W,
    text: 'Both produce the same thing: a tenant intent. Nothing is provisioned until an operation is accepted.',
    kind: 'human',
  });

  // Catalog sits last in the column on purpose: its bus leaves the south edge and
  // runs down to the consumer band, so anything below it would be drawn through.
  n(COL.plane, 0, 'aggregate', 'Tenant aggregate', 'id, slug, lifecycle, plan, cell', 'platform');
  n(COL.plane, 1, 'ops', 'Operation engine', 'saga steps, retry, lease, timeline', 'platform');
  n(COL.plane, 2, 'entitle', 'Entitlement snapshots', 'modules, limits, revision', 'platform');
  n(COL.plane, 3, 'verify', 'Verification canary', 'positive + wrong-tenant proof', 'platform');
  n(COL.plane, 4, 'catalog', 'Catalog projection', 'one revision -> every surface', 'platform');

  n(COL.auth, 0, 'kc', 'Keycloak provisioner', 'realm, clients, realm roles', 'gap');
  n(COL.auth, 1, 'iam', 'IAM bootstrap', 'roles, permissions, bindings', 'authority');
  n(COL.auth, 2, 'devid', 'device-identity', 'service clients, certificates', 'ok');
  n(COL.auth, 3, 'rpl', 'redis-publisher-lifecycle', 'publishers, ACL revisions', 'authority');
  n(COL.auth, 4, 'iac', 'IaC reconciler', 'Tier D only - Terraform, Helm', 'data');

  n(COL.data, 0, 'realms', 'Keycloak realms', 'one per tenant, Cloud SQL', 'data');
  n(COL.data, 1, 'mongo', 'Owner authorities', '13 service-prefixed databases', 'data');
  n(COL.data, 2, 'gcs', 'Object storage', 'per-tenant prefixes', 'data');
  n(COL.data, 3, 'redis', 'Redis', 'cache and streams, never truth', 'data');
  n(COL.data, 4, 'audit', 'policy-audit', 'hash chain, per tenant', 'data');

  const consumers = [
    ['gw', 'api-gateway', 'tenant labels, mobile allowlist'],
    ['web', 'web BFF', 'login realm discovery'],
    ['reports', 'reports', 'REPORT_TENANT_CATALOG_JSON'],
    ['analytics', 'analytics', 'workspace catalog'],
    ['topology', 'topology', 'workspace catalog'],
    ['opsledger', 'operations-ledger', 'per-tenant module config'],
  ];
  consumers.forEach(([id, label, sub], i) => {
    d.node({ id, x: 100 + i * 213, y: 940, w: 190, h: 104, label, sub, kind: 'consumer' });
  });

  d.arrow({ from: 'signup', to: 'ops', label: '202 + operationId' });
  d.arrow({ from: 'operator', to: 'ops' });

  // The two vertical channels - x=735 between the plane and authority bands, and
  // x=1075 between the authority and data bands - are deliberately kept empty so
  // long arrows have somewhere to run without crossing a box.
  const CHANNEL_AUTH = 735;
  const CHANNEL_DATA = 1075;

  d.arrow({ from: 'ops', to: 'kc', kind: 'platform', label: 'step 4' });
  d.arrow({ from: 'ops', to: 'iam', kind: 'platform', label: 'step 5' });
  d.arrow({ from: 'ops', to: 'devid', kind: 'platform', dashed: true, label: 'Pack 07' });
  d.arrow({
    from: 'ops',
    to: 'rpl',
    kind: 'platform',
    dashed: true,
    fromSide: 'e',
    toSide: 'w',
    via: [
      [CHANNEL_AUTH, ROW(1) + 46],
      [CHANNEL_AUTH, ROW(3) + 46],
    ],
    label: 'Pack 08',
  });
  d.arrow({
    from: 'ops',
    to: 'iac',
    kind: 'platform',
    dashed: true,
    fromSide: 'e',
    toSide: 'w',
    via: [
      [CHANNEL_AUTH, ROW(1) + 46],
      [CHANNEL_AUTH, ROW(4) + 46],
    ],
    label: 'hours, not minutes',
  });

  d.arrow({ from: 'kc', to: 'realms', kind: 'authority' });
  d.arrow({ from: 'iam', to: 'mongo', kind: 'authority' });
  d.arrow({ from: 'devid', to: 'mongo', kind: 'authority' });
  d.arrow({ from: 'rpl', to: 'redis', kind: 'authority' });
  d.arrow({
    from: 'iam',
    to: 'audit',
    kind: 'authority',
    dashed: true,
    fromSide: 'e',
    toSide: 'w',
    via: [
      [CHANNEL_DATA, ROW(1) + 46],
      [CHANNEL_DATA, ROW(4) + 46],
    ],
    label: 'every mutation',
  });

  // Catalog bus: down the free channel between the columns and the consumer band.
  consumers.forEach(([id], i) => {
    d.arrow({
      from: 'catalog',
      to: id,
      fromSide: 's',
      toSide: 'n',
      kind: 'consumer',
      via: [
        [COL.plane + COL_W / 2, 843],
        [100 + i * 213 + 95, 843],
      ],
      label: i === 0 ? 'tenancy.catalog.get - RPC + 30s cache, no deploy' : undefined,
    });
  });

  d.arrow({
    from: 'verify',
    to: 'gw',
    fromSide: 'w',
    toSide: 's',
    kind: 'platform',
    dashed: true,
    via: [
      [60, ROW(3) + 46],
      [60, 1170],
      [195, 1170],
    ],
    label: 'probes the real product',
  });

  d.legend({
    x: 1460,
    y: 170,
    items: [
      ['platform', 'New build - control plane'],
      ['gap', 'Does not exist today'],
      ['authority', 'Existing service, extended'],
      ['ok', 'Verified working today'],
      ['consumer', 'Reads the tenant catalog'],
      ['data', 'Datastore / slow path'],
      ['human', 'Human action'],
    ],
  });

  d.note({
    x: 1460,
    y: 460,
    w: 460,
    text: 'TODAY there is no tenant CRUD anywhere. The tenant list is five separate deploy-time env JSONs plus three sign-in allowlists, all rendered by Helm and enforced by validate-helm-runtime-chart.mjs. Adding one tenant is a 21-step runbook ending in a Cloud Build and a Helm deploy.',
    kind: 'gap',
  });

  d.note({
    x: 1460,
    y: 660,
    w: 460,
    text: 'UNCHANGED by this design. Tenant is fixed at authentication time from the Keycloak realm. The internal RPC adapter refuses any call without a tenantId, so platform-scope commands adopt the reserved "platform" tenant. Every owner service stays tenant-scoped; none gains cross-tenant reach.',
    kind: 'ok',
  });

  d.note({
    x: 1460,
    y: 880,
    w: 460,
    text: 'The control plane never holds customer business data. It holds tenant identity, lifecycle, entitlements, operation timelines and component status - counts and revisions, never alerts, footage or faces.',
    kind: 'platform',
  });

  return d;
}
