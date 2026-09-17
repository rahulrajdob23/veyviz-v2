import { Diagram } from '../excalidraw.mjs';

export const file = '10-combined-end-to-end-journey.excalidraw';
export const title = 'End-to-end journey - stranger picks a plan to an AI event on the phone';

// ---------------------------------------------------------------------------
// Geometry. One horizontal time axis, six actor lanes, eleven time slots.
// Columns are time slots, not owners: two nodes may share a column when they
// happen in the same budget window but in different lanes.
// ---------------------------------------------------------------------------
const COL_X0 = 70;
const COL_PITCH = 224;
const NODE_W = 200; // 24px clear between adjacent columns in the same lane
const NODE_H = 140;

const BAND_X = 50;
const BAND_W = 2486;
const BAND_H = 210;
const LANE_Y0 = 200;
const LANE_PITCH = 224;

const colX = (i) => COL_X0 + COL_PITCH * i;
const colCx = (i) => colX(i) + NODE_W / 2;
const laneY = (k) => LANE_Y0 + LANE_PITCH * k;
const nodeY = (k) => laneY(k) + 50;
const nodeCy = (k) => nodeY(k) + NODE_H / 2;
const nodeBottom = (k) => nodeY(k) + NODE_H;
// Empty horizontal channel between lane k and lane k+1, used for routing.
const corridorY = (k) => laneY(k) + BAND_H + 7;

// Vertical channels deliberately left empty for routing.
const MARK_X = 1850; // between column 7 and column 8 - the 10-minute boundary
const CH_RIGHT_OF_6 = colX(6) + NODE_W + 12; // 1626
const CH_RIGHT_OF_8 = colX(8) + NODE_W + 12; // 2074

const CUSTOMER = 0;
const OPERATOR = 1;
const PLANE = 2;
const AUTHORITY = 3;
const VENDOR = 4;
const SURFACE = 5;

export function build() {
  const d = new Diagram({
    title:
      'End-to-end journey - a stranger picks a plan, that customer sees an AI event on the phone',
    subtitle:
      'One timeline, Tier S (shared cell). Packs 03, 04, 07, 08, 09. PLAN - nothing here is built. Verified against the repo 2026-08-04.',
  });

  // ------------------------------------------------------------ time axis
  d.text({ x: 1742, y: 118, text: '|  10-MINUTE MARK  |', size: 15, kind: 'ok', bold: true });

  const markers = [
    [0, 't0  submit'],
    [1, '+ email verify'],
    [2, '< 30 s'],
    [3, '30-60 s / < 15 s'],
    [4, '<= 60 s'],
    [5, '1-3 min'],
    [6, '< 2 min'],
    [7, '~4-7 min typical'],
    [8, "later - vendor's pace"],
    [9, 'steady state'],
    [10, 'proof'],
  ];
  markers.forEach(([i, label]) => {
    d.text({ x: colX(i), y: 150, text: label, size: 13, kind: 'muted', w: NODE_W });
  });
  d.freeArrow({
    points: [
      [60, 182],
      [2510, 182],
    ],
    kind: 'neutral',
  });

  // ---------------------------------------------------------------- lanes
  const lanes = [
    [CUSTOMER, 'CUSTOMER - the person buying Veyviz', 'human'],
    [OPERATOR, 'VEYVIZ OPERATOR - platform staff, operator portal (Pack 02)', 'human'],
    [PLANE, 'PLATFORM CONTROL PLANE - services/tenancy, new build (Packs 01-03)', 'platform'],
    [
      AUTHORITY,
      'AUTHORITIES - Keycloak, IAM, device-identity, redis-publisher-bridge, owner services',
      'authority',
    ],
    [VENDOR, 'AI VENDOR - outside our trust boundary', 'external'],
    [SURFACE, 'PRODUCT SURFACES - apps/web and apps/mobile', 'consumer'],
  ];
  lanes.forEach(([k, label, kind]) => {
    d.band({ x: BAND_X, y: laneY(k), w: BAND_W, h: BAND_H, label, kind });
  });

  const n = (id, lane, col, label, sub, kind) =>
    d.node({ id, x: colX(col), y: nodeY(lane), w: NODE_W, h: NODE_H, label, sub, kind });

  // ------------------------------------------------------------- customer
  n(
    'c1',
    CUSTOMER,
    0,
    'Questionnaire',
    'plan, cameras, sites, region, AI yes/no, first-admin email. Nothing is provisioned yet - this is a DRAFT intent',
    'human',
  );
  n(
    'c2',
    CUSTOMER,
    1,
    'Email verification',
    'verified BEFORE provisioning starts, and it is the earliest smoke test of email deliverability',
    'human',
  );
  n(
    'c3',
    CUSTOMER,
    6,
    'First admin sets a password',
    'one-time link, TTL <= 72 h. The platform never generates, stores or emails one',
    'human',
  );
  n(
    'c4',
    CUSTOMER,
    8,
    'Tenant admin enables AI',
    'AI per camera = the billing grid; registry serves only assigned cameras',
    'human',
  );

  // ------------------------------------------------------------- operator
  n(
    'o1',
    OPERATOR,
    1,
    'Approval mode',
    'LAUNCH: one operator click (platform.tenants.approve). AUTO: only when the margin guard reads green',
    'human',
  );
  n(
    'o2',
    OPERATOR,
    5,
    'Operations queue',
    'Pack 02 read-only inventory: per-step timeline, alerting on any intent stuck past the SLA',
    'human',
  );
  n(
    'o3',
    OPERATOR,
    9,
    'Per-publisher state',
    'today ACL status is a Helm boolean string and dead-letter count is never set anywhere',
    'gap',
  );

  // ------------------------------------------------------- control plane
  n(
    'p1',
    PLANE,
    2,
    'Saga steps 1-3',
    'validate slug, region, plan; reserve the slug; place on a cell with capacity headroom',
    'platform',
  );
  n(
    'p2',
    PLANE,
    3,
    'Saga steps 4-5',
    'drives the authorities. Tier S: zero Terraform, zero Helm, zero image builds',
    'platform',
  );
  n(
    'p3',
    PLANE,
    4,
    'Step 6: catalog',
    'one versioned revision replaces five deploy-time env JSONs and three allowlists',
    'platform',
  );
  n(
    'p4',
    PLANE,
    5,
    'Step 7: canary',
    'positive proof per enabled module plus a wrong-tenant negative proof, written to the operation',
    'platform',
  );
  n(
    'p5',
    PLANE,
    6,
    'Step 8: activate',
    'ACTIVE derived from component readiness; the invitation is dispatched, status pending',
    'platform',
  );
  n(
    'p6',
    PLANE,
    8,
    'AI orchestrator',
    "entitlement check, camera validation, a service client with ONLY this pack's purposes, subscriptions",
    'platform',
  );
  n(
    'p7',
    PLANE,
    10,
    'Staged canary',
    'CUSTOMER_VISIBLE, WRONG_TENANT_REFUSED, and a result for an UNASSIGNED camera refused + flagged (layer 4)',
    'platform',
  );

  // --------------------------------------------------------- authorities
  n(
    'a1',
    AUTHORITY,
    3,
    'Keycloak + IAM',
    'realm, clients, realm roles 30-60 s; prod.admin and prod.viewer < 15 s; no users, no passwords',
    'gap',
  );
  n(
    'a2',
    AUTHORITY,
    4,
    'Catalog consumers',
    'gateway, web, reports, analytics, topology, ops-ledger ack the revision - no pod restart',
    'gap',
  );
  n(
    'a3',
    AUTHORITY,
    8,
    'device-identity',
    'signs the vendor CSR. Bootstrap token: 32 bytes, SHA-256 at rest, TTL 1-60 min, single-consume',
    'ok',
  );
  n(
    'a4',
    AUTHORITY,
    9,
    'Bridge validates',
    '8 steps: registered, active, key shape, key tenant = publisher tenant, stream allowed, payload tenant matches',
    'ok',
  );
  n(
    'a5',
    AUTHORITY,
    10,
    'Owner + read model',
    'Mongo is the authority, Redis never truth. Analytics must enforce sourceStream:sourceMessageId at ingestion',
    'authority',
  );

  // -------------------------------------------------------------- vendor
  n(
    'v1',
    VENDOR,
    8,
    'Bootstrap package',
    'gateway URL, tenant, client id, token, CA bundle. The vendor makes its own key and CSR',
    'external',
  );
  n(
    'v2',
    VENDOR,
    9,
    'Publishes events',
    'mTLS at the ingest edge, or XADD to tenant:<id>:<stream> on the gateway Redis',
    'external',
  );

  // ------------------------------------------------------------ surfaces
  n(
    's0',
    SURFACE,
    2,
    'Progress page',
    'tokenized public URL, no login yet: Setting up your secure workspace, Verifying isolation',
    'platform',
  );
  n(
    's1',
    SURFACE,
    7,
    'Web + phone sign-in',
    'the same runtime catalog decides both; the mobile allowlists move off Helm env',
    'consumer',
  );
  n(
    's2',
    SURFACE,
    10,
    'Alert on the phone',
    "the vendor's AI event, read through the same query the tenant's own app runs",
    'consumer',
  );

  // ------------------------------------------------------- the 10-min mark
  d.freeArrow({
    points: [
      [MARK_X, 140],
      [MARK_X, 1540],
    ],
    kind: 'ok',
    dashed: true,
    endArrow: false,
  });

  // --------------------------------------------------------------- arrows
  d.arrow({ from: 'c1', to: 'c2', kind: 'human' });
  d.arrow({ from: 'c2', to: 'o1', kind: 'human', label: 'intent recorded' });
  d.arrow({
    from: 'o1',
    to: 'p1',
    kind: 'platform',
    fromSide: 's',
    toSide: 'n',
    via: [
      [colCx(1), corridorY(OPERATOR)],
      [colCx(2), corridorY(OPERATOR)],
    ],
    label: 'approved -> saga starts',
  });

  d.arrow({ from: 'p1', to: 'p2', kind: 'platform' });
  d.arrow({ from: 'p2', to: 'a1', kind: 'platform', label: 'ensure realm, roles' });
  d.arrow({
    from: 'a1',
    to: 'p3',
    kind: 'authority',
    fromSide: 'n',
    toSide: 's',
    via: [
      [colCx(3), corridorY(PLANE)],
      [colCx(4), corridorY(PLANE)],
    ],
    label: 'read back, verified',
  });
  d.arrow({ from: 'p3', to: 'a2', kind: 'platform', label: 'revision N' });
  d.arrow({
    from: 'a2',
    to: 'p4',
    kind: 'authority',
    fromSide: 'n',
    toSide: 's',
    via: [
      [colCx(4), corridorY(PLANE)],
      [colCx(5), corridorY(PLANE)],
    ],
    label: 'all consumers >= N',
  });
  d.arrow({ from: 'p4', to: 'p5', kind: 'platform' });
  d.arrow({ from: 'p4', to: 'o2', kind: 'human', dashed: true, label: 'operations timeline' });
  d.arrow({
    from: 'p1',
    to: 's0',
    kind: 'platform',
    dashed: true,
    label: 'customer-visible progress',
  });
  d.arrow({ from: 'p5', to: 'c3', kind: 'human', label: 'invitation, never a password' });
  d.arrow({
    from: 'c3',
    to: 's1',
    kind: 'consumer',
    fromSide: 'e',
    toSide: 'w',
    via: [
      [CH_RIGHT_OF_6, nodeCy(CUSTOMER)],
      [CH_RIGHT_OF_6, nodeCy(SURFACE)],
    ],
    label: 'sets own password, signs in',
  });

  d.arrow({ from: 'c4', to: 'p6', kind: 'platform', label: 'enable AI' });
  d.arrow({
    from: 'p6',
    to: 'v1',
    kind: 'external',
    fromSide: 'e',
    toSide: 'e',
    via: [
      [CH_RIGHT_OF_8, nodeCy(PLANE)],
      [CH_RIGHT_OF_8, nodeCy(VENDOR)],
    ],
  });
  d.arrow({
    from: 'v1',
    to: 'a3',
    kind: 'external',
    bidirectional: true,
    label: 'CSR / certificate',
  });
  d.arrow({ from: 'v1', to: 'v2', kind: 'external' });
  d.arrow({ from: 'v2', to: 'a4', kind: 'external', label: 'mTLS or Redis XADD' });
  d.arrow({ from: 'a4', to: 'a5', kind: 'ok' });
  d.arrow({ from: 'a4', to: 'o3', kind: 'gap', dashed: true, label: 'observed state' });
  d.arrow({ from: 'a5', to: 's2', kind: 'consumer', label: 'customer sees it' });
  d.arrow({ from: 'a5', to: 'p7', kind: 'platform', dashed: true, label: 'reads it back' });

  // ---------------------------------------------------------- bottom strip
  const STRIP_Y = 1560;

  d.legend({
    x: 50,
    y: STRIP_Y,
    items: [
      ['human', 'Human action - customer/operator'],
      ['platform', 'New build - control plane'],
      ['authority', 'Existing service, extended'],
      ['consumer', 'Existing product surface'],
      ['external', 'The AI vendor - outside us'],
      ['gap', 'Does not exist today / defect'],
      ['ok', 'Verified working today'],
    ],
  });

  d.note({
    x: 396,
    y: STRIP_Y,
    w: 512,
    kind: 'platform',
    text: 'INSIDE THE PROMISE: Tier S only - the tenant lands on a pre-provisioned shared cell and every step is a runtime API call, so there is zero Terraform, zero Helm and zero image build on the path. Budgets: intent + placement < 30 s, Keycloak realm/clients/roles 30-60 s, IAM roles < 15 s, catalog observed by every consumer <= 60 s, canary 1-3 min, invitation dispatch < 2 min. Typical 4-7 min; 10 min is the target P95, to be proven by ten consecutive staging drills (pack 09 WI-6) - not yet run.',
  });

  d.note({
    x: 934,
    y: STRIP_Y,
    w: 512,
    kind: 'external',
    text: "OUTSIDE THE PROMISE, and stated on the customer's own progress page: camera hardware onboarding, which is physical; the AI vendor's key ceremony, because the vendor generates its own key and CSR and we never hold it; Tier D dedicated cells, which drive Terraform and Helm and take hours on a scheduled path, not minutes; and email delivery once it leaves our relay. A full cell refuses placement and queues with an honest ETA rather than overselling itself into eviction.",
  });

  d.note({
    x: 1472,
    y: STRIP_Y,
    w: 512,
    kind: 'gap',
    text: 'PHASE 0 BLOCKERS - corrected 2026-08-14 (session 18), re-measured not remembered. STRUCK, each measured false today: staging DNS exists (ingest-staging.veyviz.com resolves; Certificate Manager holds certificates for both public names); Tailscale runs (operator plus two proxies, 23h uptime, no PENDING-OWNER placeholders); Terraform applies have run through the sanctioned script. CORRECTED: a sender identity EXISTS - five SMTP secrets, a real relay, a real from-address. What was broken is narrower and worse - the SMTP USERNAME was the sending address rather than the relay account login, so identity-server and alerts mail were refused 535 while reports sent fine. The invitation email could not be delivered for that reason, not for want of a sender. STILL TRUE and the only blocker of this class: five public doors are needed against a limit of four - ours to close by Merge A (delivery/07 section 4), scheduled P4b, never an owner item. NOT re-measured this session, so treat as unverified: the IAM role-permission write saga swallowing insert failures after deleting old rows.',
  });

  d.note({
    x: 2010,
    y: STRIP_Y,
    w: 512,
    kind: 'ok',
    text: 'ALREADY VERIFIED WORKING, reused as-is: tenant is fixed at authentication time from the Keycloak realm, and the internal RPC adapter refuses any call that carries no tenantId. Service clients, certificates and bootstrap tokens are tenant-keyed in device-identity; tokens are 32 random bytes, stored SHA-256, TTL clamped 1-60 min, single-consume and restored if issuance fails. The Redis bridge runs an 8-step cross-tenant validation chain, and ACLs grant only ~tenant:<id>:<stream> with +xadd +ping +hello.',
  });

  return d;
}
