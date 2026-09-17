import { Diagram } from '../excalidraw.mjs';

export const file = '05-operator-portal-and-jit-access.excalidraw';
export const title = 'Operator portal, platform RBAC and JIT support access';

// --- Architecture grid (top half) -----------------------------------------
const COL_X = [40, 410, 780, 1140];
const COL_W = 300;
const A_NODE_W = 260;
const A_NODE_H = 118;
const A_ROW = [250, 410];
const nodeX = (col) => COL_X[col] + 20;

// --- Async status-reporting band --------------------------------------------
const B2_Y = 590;
const B2_H = 205;
const B2_NODE_W = 240;
const B2_NODE_H = 112;
const B2_ROW_Y = 660;
const B2_X = [60, 340, 620, 900, 1180];

// --- Sequence grid (bottom half) -------------------------------------------
const SEQ_Y = 850;
const SEQ_H = 560;
const S_NODE_W = 240;
const S_NODE_H = 160;
const S_ROW = [950, 1170];
const S_X = [80, 350, 620, 890, 1160];

export function build() {
  const d = new Diagram({
    title: 'Operator portal, platform RBAC and JIT support access',
    subtitle:
      'Pack 02 (health read model + read-only portal) and Pack 05 (platform roles, JIT grants, audited tenant entry). Nearly everything drawn here is gap-coloured because it does not exist yet. Verified against the repo 2026-08-04.',
  });

  // ------------------------------------------------------------------------
  // (a) ARCHITECTURE
  // ------------------------------------------------------------------------
  d.band({ x: COL_X[0], y: 170, w: COL_W, h: 380, label: 'Operator entry', kind: 'human' });
  d.band({
    x: COL_X[1],
    y: 170,
    w: COL_W,
    h: 380,
    label: 'Web platform area (apps/web)',
    kind: 'gap',
  });
  d.band({ x: COL_X[2], y: 170, w: COL_W, h: 380, label: 'API Gateway', kind: 'authority' });
  d.band({
    x: COL_X[3],
    y: 170,
    w: COL_W,
    h: 380,
    label: 'Tenancy health read model',
    kind: 'gap',
  });

  const n = (col, row, id, label, sub, kind) =>
    d.node({ id, x: nodeX(col), y: A_ROW[row], w: A_NODE_W, h: A_NODE_H, label, sub, kind });

  n(
    0,
    0,
    'operator',
    'Veyviz staff (operator)',
    'signs in via the platform portal.\nfresh auth required later for\nJIT step-up (WI-2).',
    'human',
  );
  n(
    0,
    1,
    'kcop',
    'Operator realm (Keycloak)',
    "tenant.id: veyviz-product -\nthe cell's primary realm,\ndistinct from every\ncustomer realm.",
    'ok',
  );

  n(
    1,
    0,
    'portalui',
    'Platform portal UI',
    'apps/web/app/[locale]/platform\nNOT BUILT - Pack 02 WI-3.\ncustomer-realm session -> 404,\nconsole existence hidden.',
    'gap',
  );
  n(
    1,
    1,
    'bff',
    'Platform BFF routes',
    'apps/web/app/web-api/platform/**\nNOT BUILT. browser never calls\nservices directly - repo invariant.',
    'gap',
  );

  n(
    2,
    0,
    'gateway',
    'API Gateway',
    "/api/platform/** resolves perms\nagainst tenantId: 'platform'\nfor operator-realm principals.",
    'authority',
  );
  n(
    2,
    1,
    'iamplat',
    "IAM 'platform' tenant",
    'reserved governance tenant,\nalready gates the global\npermission catalog\n(iam.service.ts:767-787).',
    'ok',
  );

  n(
    3,
    0,
    'derive',
    'deriveTenantReadiness()',
    'pure fn -> label + reasons.\nReady / Needs attention /\nProvisioning / AI paused /\nSuspended. never hand-edited.',
    'gap',
  );
  n(
    3,
    1,
    'readmodel',
    'Tenancy health read model',
    'TenantComponentStatus{tenantId,\ncomponent, state,\nobservedRevision, reportedAt} -\nnewest-wins. NOT BUILT.',
    'gap',
  );

  d.arrow({ from: 'operator', to: 'portalui', kind: 'human', label: 'opens platform portal' });
  d.arrow({ from: 'operator', to: 'kcop', kind: 'human', label: 'sign-in / re-auth' });
  d.arrow({ from: 'portalui', to: 'bff', kind: 'gap', label: 'calls' });
  d.arrow({
    from: 'bff',
    to: 'gateway',
    fromSide: 'e',
    toSide: 'w',
    kind: 'gap',
    via: [
      [745, 469],
      [745, 309],
    ],
    label: '/api/platform/**',
  });
  d.arrow({ from: 'gateway', to: 'iamplat', kind: 'authority', label: 'resolve perms' });
  d.arrow({
    from: 'gateway',
    to: 'readmodel',
    fromSide: 'e',
    toSide: 'w',
    kind: 'gap',
    bidirectional: true,
    via: [
      [1110, 309],
      [1110, 469],
    ],
    label: 'status query <-> label + reasons',
  });
  d.arrow({ from: 'readmodel', to: 'derive', kind: 'gap', label: 'computes on read' });

  d.band({
    x: 40,
    y: B2_Y,
    w: 1400,
    h: B2_H,
    label:
      'Authorities report component status ASYNCHRONOUSLY - never a sync fan-out per tenant on page load (Pack 02 WI-1)',
    kind: 'authority',
  });

  const src = (i, id, label, sub, kind) =>
    d.node({ id, x: B2_X[i], y: B2_ROW_Y, w: B2_NODE_W, h: B2_NODE_H, label, sub, kind });

  src(
    0,
    'saga',
    'Saga steps (Pack 03)',
    'writes its own step status\nas it runs - free.',
    'platform',
  );
  src(
    1,
    'devid',
    'device-identity',
    'service-client / certificate\nsummary per tenant - NEW\ninternal command, regen catalog.',
    'gap',
  );
  src(
    2,
    'rpl',
    'redis-publisher-lifecycle',
    'per-publisher observed\nstate (Pack 08 WI-3 fields) -\nnew build, owned by Pack 08.',
    'platform',
  );
  src(
    3,
    'canary',
    'Verification canaries',
    'Packs 03/07/08 - last run,\nstage reached, pass/fail.',
    'platform',
  );
  src(
    4,
    'kcrealm',
    'Keycloak realm status',
    "exists/enabled, first-admin\nstate - from Pack 04's\ninvitation aggregate, NOT\nbuilt yet either.",
    'platform',
  );

  const sources = ['saga', 'devid', 'rpl', 'canary', 'kcrealm'];
  sources.forEach((id, i) => {
    const cx = B2_X[i] + B2_NODE_W / 2;
    d.arrow({
      from: id,
      to: 'readmodel',
      fromSide: 'n',
      toSide: 's',
      kind: 'gap',
      dashed: true,
      via: [
        [cx, 570],
        [1290, 570],
      ],
      label: i === 0 ? 'reportedAt, newest-wins' : undefined,
    });
  });

  // ------------------------------------------------------------------------
  // (b) SEQUENCE - an audited tenant entry
  // ------------------------------------------------------------------------
  d.band({
    x: 40,
    y: SEQ_Y,
    w: 1400,
    h: SEQ_H,
    label:
      'An audited tenant entry (Pack 05 WI-2 / WI-3 / WI-4) - the whole sequence is NOT BUILT today',
    kind: 'gap',
  });

  const step = (col, row, id, n8, label, sub) => {
    const x = S_X[col];
    const y = S_ROW[row];
    d.node({ id, x, y, w: S_NODE_W, h: S_NODE_H, label, sub, kind: 'gap' });
    d.step({ x: x - 18, y: y - 18, n: n8, kind: 'gap', r: 30 });
  };

  step(
    0,
    0,
    'st1',
    1,
    'Select tenant',
    'operator picks a tenant from\nthe Pack 02 read-only\ninventory console.',
  );
  step(
    1,
    0,
    'st2',
    2,
    'Reason + ticket ref',
    'mandatory before proceeding -\nWI-4 tenant-entry dialog.',
  );
  step(
    2,
    0,
    'st3',
    3,
    'Policy check',
    "against the tenant's own\nsupportAccessPolicy field\n(owner decision D6 sets\ndefaults).",
  );
  step(
    3,
    0,
    'st4',
    4,
    'Active grant check',
    'SupportAccessGrant model -\nscope: read-only | admin |\nnamed permission set,\noptional site/camera narrowing.',
  );
  step(
    4,
    0,
    'st5',
    5,
    'Step-up re-auth',
    'fresh Keycloak authentication /\nmax-age check on the\noperator token.',
  );

  step(
    0,
    1,
    'st6',
    6,
    '2nd-person approval',
    'optional - required for admin\nscope, self-approve allowed\nfor read-only (D6).',
  );
  step(
    1,
    1,
    'st7',
    7,
    'Assertion minted',
    'carries operatorSub, actingTenantId, grantId, permissions, scopeNarrowing, exp, jti. TTL minutes, renewed silently while the grant lives.',
  );
  step(
    2,
    1,
    'st8',
    8,
    'Permanent banner shown',
    "operator name, tenant,\nexpiry countdown, 'leave now'\n- strings en + ar.",
  );
  step(
    3,
    1,
    'st9',
    9,
    'Automatic expiry',
    'grant expiry -> next request\nrefused, banner reflects it\nwithin <= 30s.',
  );
  step(
    4,
    1,
    'st10',
    10,
    'Revoke kills the session',
    'gateway-side jti denylist,\nTTL = assertion TTL -\naccess ends mid-session,\nnot at next login.',
  );

  d.arrow({ from: 'st1', to: 'st2', kind: 'gap' });
  d.arrow({ from: 'st2', to: 'st3', kind: 'gap' });
  d.arrow({ from: 'st3', to: 'st4', kind: 'gap' });
  d.arrow({ from: 'st4', to: 'st5', kind: 'gap' });
  d.arrow({
    from: 'st5',
    to: 'st6',
    fromSide: 's',
    toSide: 'n',
    kind: 'gap',
    via: [
      [S_X[4] + S_NODE_W / 2, 1140],
      [S_X[0] + S_NODE_W / 2, 1140],
    ],
  });
  d.arrow({ from: 'st6', to: 'st7', kind: 'gap' });
  d.arrow({ from: 'st7', to: 'st8', kind: 'gap' });
  d.arrow({ from: 'st8', to: 'st9', kind: 'gap', label: 'time elapses' });
  d.arrow({
    from: 'st8',
    to: 'st10',
    fromSide: 's',
    toSide: 's',
    kind: 'gap',
    dashed: true,
    via: [
      [S_X[2] + S_NODE_W / 2, 1390],
      [S_X[4] + S_NODE_W / 2, 1390],
    ],
    label: 'or: approver revokes early',
  });

  d.text({
    x: S_X[2],
    y: 1345,
    w: 760,
    size: 13,
    kind: 'muted',
    text: 'Steps 9 and 10 are alternate endings from step 8, not strictly sequential - a grant ends by TIME or by EXPLICIT REVOKE, whichever happens first.',
  });

  // ------------------------------------------------------------------------
  // Legend + notes (right margin)
  // ------------------------------------------------------------------------
  d.legend({
    x: 1460,
    y: 170,
    items: [
      ['gap', 'Does not exist today'],
      ['ok', 'Verified working / reused today'],
      ['authority', 'Existing service, extended'],
      ['human', 'Human action'],
      ['platform', 'New build, already elsewhere in this program'],
    ],
  });

  d.note({
    x: 1460,
    y: 400,
    w: 460,
    text: 'NOT TRUE TODAY: no cross-tenant screen exists anywhere in apps/web (a repo-wide search for tenant-switcher / tenant-list / operator-console patterns matches only 3 E2E test files, no app source). No cross-tenant principal exists at all - every IAM binding carries exactly one tenantId, and every service health contract hardcodes crossTenantVisibilityClaimed:false. The documented practice is copying the same human into every customer realm (docs/architecture/phase-12o-admin-superadmin-rbac-readiness.md:22-59) - N realms, N users, N bindings. WI-5 retires that practice; this whole diagram is what replaces it, and none of it is built.',
    kind: 'gap',
  });

  d.note({
    x: 1460,
    y: 700,
    w: 460,
    text: "ALREADY TRUE, REUSED NOT REBUILT: the reserved 'platform' IAM tenant already gates the global permission catalog (iam.service.ts:767-787). policy-audit's per-tenant hash chain exists and IAM already records role mutations through it (iam.service.ts:1173-1179). Session control primitives exist today: iam.user-sessions.logout / logout-all and tenant-scoped session_revocations. Owner services stay tenant-scoped forever - crossTenantVisibilityClaimed:false does not change; the read model aggregates status metadata only, never business data.",
    kind: 'ok',
  });

  d.note({
    x: 1460,
    y: 940,
    w: 460,
    text: "WI-1 PLATFORM PERMISSIONS (catalog keys, not seeded anywhere - CANONICAL_PERMISSION_CATALOG is global, so any tenant can bind these inside its own realm and PermissionsGuard resolves bindings in the AUTHENTICATED realm. Holding the key is therefore NOT what keeps a customer realm out; PlatformRealmGuard comparing the caller realm to PLATFORM_OPERATOR_REALM is): platform.tenants.view/create/approve/suspend/delete, platform.entitlements.manage, platform.placement.manage, platform.support_access.request/approve, platform.break_glass.execute, platform.ai.manage, platform.redis_publishers.manage, platform.audit.view, platform.operations.retry. Roles (bindings must live in the OPERATOR REALM named by PLATFORM_OPERATOR_REALM, because that is the realm PermissionsGuard resolves in; bound into IAM tenant 'platform' they resolve to nothing and every operator is 403): platform-viewer, tenant-provisioner, support-engineer, security-admin, ai-operator, entitlement-admin, incident-commander, break-glass-approver.",
    kind: 'gap',
  });

  d.note({
    x: 1460,
    y: 1240,
    w: 460,
    text: 'AUDIT SCHEMA CHANGE (additive, not built): every policy-audit entry written under an acting-tenant assertion must carry BOTH actorPrincipal (the operator real identity) AND effectiveTenant (the customer tenant acted on), plus grantId. Coordinate with the existing hash chain - additive only, never a rewrite of past entries.',
    kind: 'gap',
  });

  return d;
}
