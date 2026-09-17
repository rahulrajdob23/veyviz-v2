import { Diagram } from '../excalidraw.mjs';

export const file = '02-tenant-provisioning-saga-flow.excalidraw';
export const title = 'Tenant provisioning saga - Tier S process flow';

// Grid for the 8-step happy path (two rows of 4, serpentine).
const STEP_W = 300;
const STEP_H = 150;
const ROW1_Y = 250;
const ROW2_Y = 460;
const COLS = [60, 400, 740, 1080];

// Grid for the 6-box failure lane.
const FAIL_W = 210;
const FAIL_H = 190;
const FAIL_Y = 790;
const FAIL_X = [40, 270, 500, 730, 960, 1190];

export function build() {
  const d = new Diagram({
    title: 'Tenant provisioning saga - Tier S process flow',
    subtitle:
      'The 8-step create saga for a shared-cell tenant (Pack 03). Colour = which authority executes the step. Verified against docs/platform/multi-tenant-provisioning/pack-03 and pack-09, 2026-08-04.',
  });

  d.band({
    x: 20,
    y: 170,
    w: 1400,
    h: 490,
    label: 'Happy path - Tier S tenant creation saga (Pack 03 WI-1..WI-5)',
    kind: 'platform',
  });
  d.text({
    x: 900,
    y: 184,
    text: 'steps run in order; badge colour = executing authority',
    size: 13,
    kind: 'muted',
    w: 480,
  });

  d.band({
    x: 20,
    y: 700,
    w: 1400,
    h: 360,
    label: 'Failure matrix (Pack 03) - each path fails loudly, never silently succeeds',
    kind: 'gap',
  });

  const step = (col, row, id, n, label, sub, kind) => {
    const x = COLS[col];
    const y = row === 1 ? ROW1_Y : ROW2_Y;
    d.node({ id, x, y, w: STEP_W, h: STEP_H, label, sub, kind });
    d.step({ x: x - 18, y: y - 18, n, kind, r: 30 });
  };

  step(
    0,
    1,
    'n1',
    1,
    '1. Validate intent',
    'authority: tenant aggregate (new)\nevidence: validated intent revision\nbudget: <30s (steps 1+3)',
    'platform',
  );
  step(
    1,
    1,
    'n2',
    2,
    '2. Approval',
    'authority: operator (Pack 05 perm)\nevidence: approval record\nbudget: human - no fixed SLA',
    'human',
  );
  step(
    2,
    1,
    'n3',
    3,
    '3. Placement + reservation',
    'authority: cell picker (new)\nevidence: reservation row written\nbudget: <30s (steps 1+3)',
    'platform',
  );
  step(
    3,
    1,
    'n4',
    4,
    '4. Identity (Keycloak)',
    'authority: Keycloak provisioner -\nDOES NOT EXIST YET (WI-2 gap)\nevidence: realm+clients read-back,\nno users, no passwords\nbudget: 30-60s',
    'gap',
  );

  step(
    0,
    2,
    'n5',
    5,
    '5. IAM bootstrap',
    'authority: IAM bootstrapDemoAccess\npath, reused (existing, WI-3)\nevidence: roles read-back,\nzero bindings until invite accepted\nbudget: <15s',
    'authority',
  );
  step(
    1,
    2,
    'n6',
    6,
    '6. Catalog projection',
    'authority: tenancy.catalog.get RPC\n+ 30s cache (new, WI-4)\nevidence: every consumer\nacks revision N\nbudget: <=60s (cache TTL)',
    'platform',
  );
  step(
    2,
    2,
    'n7',
    7,
    '7. Verification canary',
    'authority: canary wraps\ntools/product-proof/* (new, WI-5)\nevidence: signed report - positive\nper module + wrong-tenant 403/404\nbudget: 1-3min',
    'platform',
  );
  step(
    3,
    2,
    'n8',
    8,
    '8. Activation + invitation',
    'authority: readiness derivation +\nPack 04 invitation dispatch (new)\nevidence: invitation pending,\nreadiness reasons clean\nbudget: <2min (provider-dependent)',
    'platform',
  );

  // Happy-path flow, state machine labels straight from pack-03.
  d.arrow({ from: 'n1', to: 'n2', fromSide: 'e', toSide: 'w', kind: 'platform', label: 'VALIDATING -> PENDING_APPROVAL' });
  d.arrow({ from: 'n2', to: 'n3', fromSide: 'e', toSide: 'w', kind: 'platform', label: '-> PLACEMENT_RESERVED' });
  d.arrow({ from: 'n3', to: 'n4', fromSide: 'e', toSide: 'w', kind: 'platform', label: '-> IDENTITY_PROVISIONING' });
  d.arrow({
    from: 'n4',
    to: 'n5',
    fromSide: 's',
    toSide: 'n',
    kind: 'platform',
    via: [
      [1230, 430],
      [210, 430],
    ],
    label: 'same state (steps 4+5)',
  });
  d.arrow({ from: 'n5', to: 'n6', fromSide: 'e', toSide: 'w', kind: 'platform', label: '-> PRODUCT_CONFIGURING' });
  d.arrow({ from: 'n6', to: 'n7', fromSide: 'e', toSide: 'w', kind: 'platform', label: '-> VERIFYING' });
  d.arrow({ from: 'n7', to: 'n8', fromSide: 'e', toSide: 'w', kind: 'platform', label: '-> ACTIVE' });

  // Failure lane boxes (Pack 03 failure matrix).
  const fail = (i, id, label, sub, kind) => {
    d.node({ id, x: FAIL_X[i], y: FAIL_Y, w: FAIL_W, h: FAIL_H, label, sub, kind });
  };

  fail(
    0,
    'f1',
    'IAM bootstrap fails',
    'step 5 fails, step 4 ok\n-> retry step 5 only\nrealm stays invisible\n(no catalog entry,\nno invitation)',
    'platform',
  );
  fail(
    1,
    'f2',
    'Catalog projection stalls',
    'not all consumers\nack revision N\n-> stays\nPRODUCT_CONFIGURING\nnames the lagging\nconsumer; no activation',
    'platform',
  );
  fail(
    2,
    'f3',
    'Verification fails',
    'canary probe fails\n-> VERIFYING_FAILED\nnames the exact\nprobe; retryable',
    'platform',
  );
  fail(
    3,
    'f4',
    'Duplicate create',
    'same idempotency\nkey submitted twice\n-> same operation\nrecord returned,\nno second saga runs',
    'platform',
  );
  fail(
    4,
    'f5',
    'Concurrent plan change',
    'plan changes\nmid-create\n-> serialized on\ndesiredConfigurationRevision\nsecond writer retries',
    'platform',
  );
  fail(
    5,
    'f6',
    'Compensation (operator-only)',
    'abandoned\nPROVISIONING_FAILED\ntenant swept ONLY by\nexplicit operator action\n-> realm deleted,\nreservations released.\nNEVER automatic.',
    'human',
  );

  // Which step triggers which failure box, routed through the empty channels
  // between grid columns and between the two bands.
  d.arrow({
    from: 'n1',
    to: 'f4',
    fromSide: 'e',
    toSide: 'n',
    kind: 'neutral',
    dashed: true,
    via: [
      [380, 325],
      [380, 680],
      [835, 680],
    ],
    label: 'if idempotency key repeats',
  });
  d.arrow({
    from: 'n3',
    to: 'f5',
    fromSide: 'e',
    toSide: 'n',
    kind: 'neutral',
    dashed: true,
    via: [
      [1060, 325],
      [1060, 680],
      [1065, 680],
    ],
    label: 'if plan changes mid-create',
  });
  d.arrow({
    from: 'n5',
    to: 'f1',
    fromSide: 's',
    toSide: 'n',
    kind: 'neutral',
    dashed: true,
    via: [
      [210, 680],
      [145, 680],
    ],
    label: 'if IAM bootstrap fails',
  });
  d.arrow({
    from: 'n6',
    to: 'f2',
    fromSide: 's',
    toSide: 'n',
    kind: 'neutral',
    dashed: true,
    via: [
      [550, 680],
      [375, 680],
    ],
    label: 'if a consumer never acks',
  });
  d.arrow({
    from: 'n7',
    to: 'f3',
    fromSide: 's',
    toSide: 'n',
    kind: 'neutral',
    dashed: true,
    via: [
      [890, 680],
      [605, 680],
    ],
    label: 'if canary probe fails',
  });

  // Any operation that ends up stalled/failed can only be cleared by an
  // explicit operator sweep - never automatically.
  d.arrow({
    from: 'f1',
    to: 'f6',
    fromSide: 's',
    toSide: 'w',
    kind: 'human',
    dashed: true,
    via: [
      [145, 1000],
      [1190, 1000],
    ],
    label: 'operator sweep only, never automatic',
  });
  d.arrow({
    from: 'f2',
    to: 'f6',
    fromSide: 's',
    toSide: 'w',
    kind: 'human',
    dashed: true,
    via: [
      [375, 1010],
      [1190, 1010],
    ],
  });
  d.arrow({
    from: 'f3',
    to: 'f6',
    fromSide: 's',
    toSide: 'w',
    kind: 'human',
    dashed: true,
    via: [
      [605, 1020],
      [1190, 1020],
    ],
  });

  d.legend({
    x: 1460,
    y: 250,
    items: [
      ['platform', 'New build - saga engine / step'],
      ['gap', 'Does not exist today'],
      ['authority', 'Existing service, reused'],
      ['human', 'Human action / operator-only'],
      ['ok', 'Verified working / reused today'],
    ],
  });

  d.note({
    x: 1460,
    y: 460,
    w: 460,
    text: 'NOT BUILT: the saga engine (steps 1,2,3,6,7,8) and the Keycloak runtime provisioner (step 4, WI-2) do not exist yet. Tenant creation today is the 21-step manual runbook ending in a Cloud Build + Helm deploy (00-current-state Sec A). Depends on Pack 01 (operation records) and Phase-0 C7/C8 (IAM write path) landing first.',
    kind: 'gap',
  });

  d.note({
    x: 1460,
    y: 640,
    w: 460,
    text: 'VERIFIED REUSABLE TODAY: the Helm-hook bootstrap script ensureRealm/ensureClient/ensureRealmRole logic (keycloak-prod-bootstrap.yaml:408-688) is already idempotent, and the runtime endpoint /internal/iam/demo-access-bootstrap (iam.service.ts:789-825) is a working path that step 5 reuses directly.',
    kind: 'ok',
  });

  d.note({
    x: 1460,
    y: 820,
    w: 460,
    text: 'TIER D (dedicated cell) inserts an INFRASTRUCTURE_PROVISIONING step between placement (step 3) and identity (step 4), driving the existing Terraform/Helm orchestrator (invoke-veyviz-product-greenfield-deploy.ps1). Hours, not minutes. Design only in Pack 03 WI-6; built when owner decision D7 says dedicated cells are sold.',
    kind: 'neutral',
  });

  d.note({
    x: 1460,
    y: 980,
    w: 460,
    text: 'TOTAL BUDGET (Pack 09 SLA table): ~4-7 min typical, 10 min is the P95 promise. Excludes camera hardware onboarding, the AI vendor key ceremony (Pack 07), and email delivery delays outside our control.',
    kind: 'neutral',
  });

  return d;
}
