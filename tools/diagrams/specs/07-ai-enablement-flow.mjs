import { Diagram } from '../excalidraw.mjs';

export const file = '07-ai-enablement-flow.excalidraw';
export const title = 'One-click AI enablement - flow and staged readiness canary';

// ---- top section: the 7-step guided Enable-AI flow (WI-2), snaked in two rows ----
const ROW1_Y = 270;
const ROW2_Y = 460;
const ROW3_Y = 660;
const ROW_H = 115;
const OUT_H = 90;

// ---- bottom section: the 9-gate staged readiness ladder (WI-5) ----
const GATE_Y = 920;
const GATE_W = 250;
const GATE_H = 115;
const GATE_STEP = 270;
const GATE_X0 = 90;
const gx = (i) => GATE_X0 + i * GATE_STEP;

export function build() {
  const d = new Diagram({
    title: 'One-click AI enablement - flow and staged readiness canary',
    subtitle:
      'Pack 07. The security primitives (certs, tokens, purposes, webhook validation) are already tenant-scoped and reused as-is. The orchestrator that ties them into one status, and the staged proof that a customer can actually see the data, do not exist yet. Verified against the repo 2026-08-04.',
  });

  // ---------------------------------------------------------------- top band
  d.band({
    x: 80,
    y: 190,
    w: 1190,
    h: 580,
    label: 'WI-2 - Guided Enable-AI flow (orchestrator itself does not exist yet)',
    kind: 'platform',
  });

  d.node({
    id: 's1',
    x: 100,
    y: ROW1_Y,
    w: 250,
    h: ROW_H,
    label: 'Entitlement check',
    sub: 'capability pack + camera count vs the tenant entitlement snapshot (Pack 01)',
    kind: 'platform',
  });
  d.node({
    id: 's2',
    x: 390,
    y: ROW1_Y,
    w: 250,
    h: ROW_H,
    label: 'Camera validation',
    sub: 'reuse device-identity -> topology RPC; reject ambiguous agent/camera mappings',
    kind: 'platform',
  });
  d.node({
    id: 's3',
    x: 680,
    y: ROW1_Y,
    w: 250,
    h: ROW_H,
    label: 'Service client',
    sub: 'create with ONLY the purposes this capability pack needs; reuse existing creation path',
    kind: 'platform',
  });
  d.node({
    id: 's4',
    x: 970,
    y: ROW1_Y,
    w: 280,
    h: ROW_H,
    label: 'Bootstrap package',
    sub: 'gateway URL, tenant, client ID, token, CA bundle - vendor supplies key+CSR; single-use; no vendor private key ever returned',
    kind: 'platform',
  });

  d.node({
    id: 's5',
    x: 970,
    y: ROW2_Y,
    w: 280,
    h: ROW_H,
    label: 'Subscriptions',
    sub: 'watchlist/topology/forensics subscriptions from the pack definition, against destinations approved via WI-3',
    kind: 'platform',
  });
  d.node({
    id: 's6',
    x: 680,
    y: ROW2_Y,
    w: 250,
    h: ROW_H,
    label: 'Redis publisher (optional)',
    sub: 'delegates to Pack 08 lifecycle service; NOT default-on',
    kind: 'platform',
  });
  d.node({
    id: 's7',
    x: 390,
    y: ROW2_Y,
    w: 250,
    h: ROW_H,
    label: 'Canary -> readiness',
    sub: 'runs the staged gates below, returns READY / NEEDS_ACTION / FAILED',
    kind: 'platform',
  });

  const badges = [
    ['s1', 100, ROW1_Y],
    ['s2', 390, ROW1_Y],
    ['s3', 680, ROW1_Y],
    ['s4', 970, ROW1_Y],
    ['s5', 970, ROW2_Y],
    ['s6', 680, ROW2_Y],
    ['s7', 390, ROW2_Y],
  ];
  badges.forEach(([, x, y], i) => d.step({ x: x - 15, y: y - 15, n: i + 1, kind: 'platform' }));

  d.arrow({ from: 's1', to: 's2', kind: 'platform' });
  d.arrow({ from: 's2', to: 's3', kind: 'platform' });
  d.arrow({ from: 's3', to: 's4', kind: 'platform' });
  d.arrow({ from: 's4', to: 's5', kind: 'platform' });
  d.arrow({ from: 's5', to: 's6', kind: 'platform' });
  d.arrow({ from: 's6', to: 's7', kind: 'platform' });

  // ---- the three outcomes the flow may return ----
  d.node({
    id: 'outReady',
    x: 100,
    y: ROW3_Y,
    w: 250,
    h: OUT_H,
    label: 'READY',
    sub: 'all nine staged gates genuinely clear - capped at NEEDS_ACTION until WI-6',
    kind: 'ok',
  });
  d.node({
    id: 'outNeeds',
    x: 390,
    y: ROW3_Y,
    w: 250,
    h: OUT_H,
    label: 'NEEDS_ACTION',
    sub: 'e.g. destination awaiting approval, or entitlement exceeded',
    kind: 'human',
  });
  d.node({
    id: 'outFailed',
    x: 680,
    y: ROW3_Y,
    w: 250,
    h: OUT_H,
    label: 'FAILED',
    sub: 'hard failure - e.g. cert issuance refused, ambiguous camera mapping',
    kind: 'gap',
  });

  d.arrow({
    from: 's7',
    to: 'outReady',
    fromSide: 's',
    toSide: 'n',
    kind: 'ok',
    via: [
      [515, 615],
      [225, 615],
    ],
    label: 'all gates clear',
  });
  d.arrow({ from: 's7', to: 'outNeeds', kind: 'human', label: 'waits on a person' });
  d.arrow({
    from: 's7',
    to: 'outFailed',
    fromSide: 's',
    toSide: 'n',
    kind: 'gap',
    via: [
      [515, 615],
      [805, 615],
    ],
    label: 'hard failure',
  });

  // ------------------------------------------------------------- bottom band
  d.band({
    x: 70,
    y: 850,
    w: 2450,
    h: 390,
    label: 'WI-5 - Staged readiness canary (replaces: pod runs, cert exists)',
    kind: 'platform',
  });

  const gates = [
    ['g1', 'IDENTITY_ISSUED', 'device-identity issues the certificate', 'platform'],
    ['g2', 'CERT_SEEN_AT_EDGE', 'gateway mTLS cache reflects it (<=30s TTL)', 'platform'],
    ['g3', 'SYNTHETIC_EVENT_ACCEPTED', 'canary posts a real ingest event', 'platform'],
    ['g4', 'OWNER_PERSISTED', 'owner service persists the row', 'platform'],
    ['g5', 'READ_MODEL_PROJECTED', 'projection reaches the read side', 'platform'],
    ['g6', 'CUSTOMER_VISIBLE', "same query the tenant's own UI runs", 'platform'],
    ['g7', 'WRONG_TENANT_REFUSED', 'negative proof: foreign-tenant envelope rejected - real today', 'ok'],
    ['g8', 'WRONG_CAMERA_REFUSED', 'negative proof: a result for an UNASSIGNED camera refused + flagged at ingest (layer 4, built in this pack)', 'external'],
    ['g9', 'READY', 'orchestrator returns READY to the tenant admin', 'ok'],
  ];

  gates.forEach(([id, label, sub, kind], i) => {
    d.node({ id, x: gx(i), y: GATE_Y, w: GATE_W, h: GATE_H, label, sub, kind, mono: true });
  });
  for (let i = 0; i < gates.length - 1; i += 1) {
    d.arrow({ from: gates[i][0], to: gates[i + 1][0], kind: gates[i + 1][3] });
  }

  d.note({
    x: 90,
    y: 1075,
    w: 1180,
    kind: 'gap',
    text:
      'OLD DEFINITION OF READY, still used by tools/product-proof/check-service-client-hd-ai-stream.mjs run by hand: the pod runs, a certificate exists. That is not evidence a customer can see anything - it never proves the event reaches the tenant\'s own screen, and it never proves a wrong tenant or a wrong camera is refused. NEW: nine staged, persisted gates ending in negative proofs, run as a service-side job and written to the operation - not a liveness check.',
  });
  d.note({
    x: 1290,
    y: 1075,
    w: 1180,
    kind: 'gap',
    text:
      'PER-CAMERA MODEL, owner-corrected (pack 07 addendum): billing-first, not wall-first. WRONG_CAMERA_REFUSED tests the layer-4 ingest checkpoint - a result naming a camera outside the submitting service client assignment is refused and FLAGGED - buildable now and honest. The stream-pull wall ("AI physically cannot read camera 9") stays deferred behind a privacy trigger and is never sold before built. WRONG_TENANT_REFUSED is real today - the security primitives are tenant-scoped end to end.',
  });

  // ------------------------------------------------------------- right margin
  d.legend({
    x: 1460,
    y: 190,
    items: [
      ['platform', 'New build - AI-enablement orchestrator (WI-1..WI-5)'],
      ['ok', 'Verified working today / terminal READY state'],
      ['external', 'Negative-proof gate (adversarial refusal test)'],
      ['gap', 'Does not exist yet, or cannot honestly pass'],
      ['human', 'NEEDS_ACTION - waits on a person'],
    ],
  });

  d.note({
    x: 1460,
    y: 472,
    w: 460,
    kind: 'ok',
    text:
      'ALREADY TRUE TODAY, reused as-is: bootstrap tokens are 32 random bytes, stored SHA-256, TTL 1-60 min, single-consume and restored on issuance failure; purposes map to least-privilege permissions via SERVICE_CLIENT_CAPABILITY_PERMISSIONS; webhook subscriptions already reject localhost/raw-IP and require HTTPS; a tenant-admin UI already exists at settings/service-clients with an E2E test.',
  });
  d.note({
    x: 1460,
    y: 662,
    w: 460,
    kind: 'gap',
    text:
      'GENUINELY MISSING (from current-state): no aggregate ties service client + certificate + subscriptions + camera assignment + optional Redis publisher into ONE customer-visible status (WI-1); destination allowlists are global Helm env vars today, so approving a vendor callback URL is a deployment, not a click (WI-3); certificate revocation takes up to 10 minutes to reach the gateway mTLS status cache (WI-4); the layer-4 ingest assignment checkpoint and the per-pair quiet-camera alarm do not exist yet (pack 07 addendum).',
  });

  return d;
}
