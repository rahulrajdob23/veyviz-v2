import { Diagram } from '../excalidraw.mjs';

export const file = '06-ai-enablement-architecture.excalidraw';
export const title = 'One-click AI enablement - architecture';

// Five columns, 340px each, 40px gutters between them. Gutter centres are pure
// dead space (no node ever occupies them) so cross-column arrows can travel
// their full height at a fixed x with no risk of crossing an unrelated box.
const COL = { entry: 80, plane: 460, ok: 840, gap: 1220, ext: 1600 };
const COL_W = 340;
const GUT = { planeOk: 820, okGap: 1200, gapExt: 1580 };
const BAND_Y = 170;
const BAND_H = 800;
const RAIL_Y = 225; // clear channel above every row-0 node (which start at y=240)

export function build() {
  const d = new Diagram({
    title: 'One-click AI enablement - architecture',
    subtitle:
      'Pack 07. AiIntegration (new, services/tenancy) holds references only - device-identity and integration-subscriptions stay the executing authorities. Verified against the repo 2026-08-04.',
  });

  d.band({ x: COL.entry, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Entry point', kind: 'human' });
  d.band({ x: COL.plane, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Platform control plane (new)', kind: 'platform' });
  d.band({ x: COL.ok, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Executing authorities - already solid', kind: 'ok' });
  d.band({ x: COL.gap, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Executing authorities - missing today', kind: 'gap' });
  d.band({ x: COL.ext, y: BAND_Y, w: COL_W, h: BAND_H, label: 'Cross-repo + data paths given to a vendor', kind: 'external' });

  // ---- Entry point ------------------------------------------------------
  const entryX = COL.entry + (COL_W - 280) / 2;
  d.node({
    id: 'entry',
    x: entryX,
    y: 240,
    w: 280,
    h: 110,
    label: 'Tenant admin / operator',
    sub: 'clicks Enable AI in settings/service-clients (extended); operator portal gets a read-only view (Pack 02)',
    kind: 'human',
  });
  d.note({
    x: entryX,
    y: 374,
    w: 280,
    kind: 'human',
    text: 'Selects cameras + a capability pack. Entitlement and camera count are checked against the Pack 01 snapshot before anything is created (WI-2 step 1).',
  });
  d.note({
    x: entryX,
    y: 510,
    w: 280,
    kind: 'platform',
    text:
      'PER-CAMERA MODEL (owner-corrected, billing-first): 1 the camera x service grid is billing truth, billed per camera from go-live; 2 the AI camera registry serves each service client ONLY its assigned cameras - the work list IS the assignment; 3 unassigned cameras publish no AI-grade stream at all; 4 ingest refuses + flags results for unassigned cameras (NEW); 5 quiet-camera alarm per pair. Hard stream-pull walls: deferred behind a privacy trigger.',
  });

  // ---- Platform control plane --------------------------------------------
  const planeX = COL.plane + (COL_W - 300) / 2;
  d.node({
    id: 'aggregate',
    x: planeX,
    y: 240,
    w: 300,
    h: 150,
    label: 'AiIntegration aggregate',
    sub: 'services/tenancy - holds REFERENCES only: serviceClientId, certificateSerial, subscriptionIds, redisPublisherId?, cameraIds/siteIds, capabilityPack, entitlementRevision, staged readiness',
    kind: 'platform',
  });
  d.note({
    x: planeX,
    y: 414,
    w: 300,
    kind: 'platform',
    text: 'WI-2 guided flow, each step an idempotent operation: 1 entitlement check, 2 camera validation, 3 service client (least-priv purposes), 4 bootstrap package (one-time download + CA bundle), 5 subscriptions vs approved destinations, 6 optional Redis publisher (Pack 08), 7 canary -> staged readiness (WI-5).',
  });

  // ---- Executing authorities - already solid -----------------------------
  const okX = COL.ok + 20;
  d.node({
    id: 'diPurposes',
    x: okX,
    y: 240,
    w: 300,
    h: 175,
    label: 'device-identity: purposes -> permissions',
    sub: 'alerts_ingest -> alerts.ingest.write\nwatchlist_sync -> watchlist.sync.read\nforensics_callbacks -> forensics.callbacks.write',
    kind: 'ok',
    mono: true,
  });
  d.step({ x: okX - 15, y: 225, n: 3, kind: 'platform' });
  d.node({
    id: 'diBootstrap',
    x: okX,
    y: 439,
    w: 300,
    h: 150,
    label: 'device-identity: bootstrap tokens',
    sub: '32 random bytes, stored as SHA-256; TTL clamped 1-60 min (default 15); single-consume (used_at is null); restored if cert issuance fails',
    kind: 'ok',
  });
  d.step({ x: okX - 15, y: 424, n: 4, kind: 'platform' });
  d.node({
    id: 'diRotation',
    x: okX,
    y: 613,
    w: 300,
    h: 140,
    label: 'device-identity: certificate rotation',
    sub: 'replacement signed FIRST, old cert revoked after - both in ONE db transaction; active cert never observably revoked without its replacement',
    kind: 'ok',
  });
  d.node({
    id: 'integSubs',
    x: okX,
    y: 777,
    w: 300,
    h: 140,
    label: 'integration subscriptions',
    sub: 'watchlist / topology / forensics webhooks: HTTPS enforced, localhost + raw-IP refused; ONE enabled forensics processor per tenant - code check AND partial unique index',
    kind: 'ok',
  });
  d.step({ x: okX - 15, y: 762, n: 5, kind: 'platform' });

  // ---- Executing authorities - missing today -----------------------------
  const gapX = COL.gap + 20;
  d.node({
    id: 'approvedDest',
    x: gapX,
    y: 240,
    w: 300,
    h: 175,
    label: 'Approved-destination registry - MISSING',
    sub: 'TODAY: allowlists are GLOBAL env config rendered from Helm (runtimePlaceholders.integration-sync-allowed-webhook-base-urls + 3 variants). One vendor callback = a deployment (WI-3).',
    kind: 'gap',
  });
  d.node({
    id: 'fastRevoke',
    x: gapX,
    y: 439,
    w: 300,
    h: 175,
    label: 'Fast revocation path - MISSING',
    sub: 'gateway mtls-certificate-status cache: TTL 30s, grace 600s -> a revoked cert/client can stay admitted for up to 10 min. "Disable AI now" does not mean now (WI-4, target <=60s).',
    kind: 'gap',
  });
  d.node({
    id: 'assignCheckpoint',
    x: gapX,
    y: 638,
    w: 300,
    h: 195,
    label: 'Ingest assignment checkpoint - MISSING',
    sub: 'layer 4: a result naming a camera OUTSIDE the submitting client assignment is refused with a stable code AND flagged - feeds observed state + operator portal. Extends the existing agent/camera ingest validation.',
    kind: 'gap',
  });

  // ---- Cross-repo + data paths --------------------------------------------
  const extX = COL.ext + 20;
  d.node({
    id: 'aiAdapter',
    x: extX,
    y: 240,
    w: 300,
    h: 175,
    label: 'AI runtime adapter - cross-repo',
    sub: 'external AI repo, behind a versioned contract: deployIntegration / pauseIntegration / undeployIntegration / reportObserved(id, revision). Its connector-selection P0s are release-manifest gates (Pack 10), not built here.',
    kind: 'external',
  });
  d.node({
    id: 'mtlsIngest',
    x: extX,
    y: 439,
    w: 300,
    h: 150,
    label: 'Data path 1: machine-ingress mTLS',
    sub: 'the vendor cert issued above authenticates HTTPS ingest at the api-gateway mTLS edge (deploy/k8s external-ingest)',
    kind: 'authority',
  });
  d.node({
    id: 'redisPointer',
    x: extX,
    y: 613,
    w: 300,
    h: 130,
    label: 'Data path 2: Redis publisher',
    sub: 'optional (WI-2 step 6) - delegates entirely to Pack 08 redis-publisher-lifecycle; see diagram 08 for the hardening detail',
    kind: 'consumer',
  });
  d.step({ x: extX - 15, y: 598, n: 6, kind: 'consumer' });

  // ---- Arrows: entry -> aggregate -----------------------------------------
  d.arrow({ from: 'entry', to: 'aggregate', kind: 'platform', label: 'creates/enables AiIntegration operation' });

  // ---- Arrows: aggregate -> its own field references ----------------------
  d.arrow({
    from: 'aggregate',
    to: 'diPurposes',
    kind: 'platform',
    dashed: true,
    label: 'WI-2 step 3: service client (least-priv purposes)',
  });
  d.arrow({
    from: 'aggregate',
    to: 'diBootstrap',
    kind: 'platform',
    dashed: true,
    fromSide: 'e',
    toSide: 'w',
    via: [
      [GUT.planeOk, 315],
      [GUT.planeOk, 514],
    ],
  });
  d.arrow({
    from: 'aggregate',
    to: 'diRotation',
    kind: 'platform',
    dashed: true,
    fromSide: 'e',
    toSide: 'w',
    via: [
      [GUT.planeOk, 315],
      [GUT.planeOk, 683],
    ],
  });
  d.arrow({
    from: 'aggregate',
    to: 'integSubs',
    kind: 'platform',
    dashed: true,
    fromSide: 'e',
    toSide: 'w',
    via: [
      [GUT.planeOk, 315],
      [GUT.planeOk, 847],
    ],
  });

  // ---- Arrows: aggregate -> cross-repo adapter / Redis (top rail, clears every row-0 node) ----
  d.arrow({
    from: 'aggregate',
    to: 'aiAdapter',
    kind: 'platform',
    dashed: true,
    fromSide: 'n',
    toSide: 'w',
    via: [
      [planeX + 150, RAIL_Y],
      [GUT.gapExt, RAIL_Y],
      [GUT.gapExt, 327],
    ],
    label: 'mode: managed only (deployIntegration/pauseIntegration/undeployIntegration)',
  });
  d.arrow({
    from: 'aggregate',
    to: 'redisPointer',
    kind: 'consumer',
    dashed: true,
    fromSide: 'n',
    toSide: 'w',
    via: [
      [planeX + 130, RAIL_Y],
      [GUT.gapExt, RAIL_Y],
      [GUT.gapExt, 678],
    ],
    label: 'WI-2 step 6: optional Redis publisher (Pack 08) -> see diagram 08',
  });

  // ---- Arrows: solid authorities <-> the two gap boxes (both live in the 24px gap between the gap-column boxes) ----
  d.arrow({
    from: 'integSubs',
    to: 'approvedDest',
    kind: 'authority',
    fromSide: 'e',
    toSide: 'w',
    via: [
      [GUT.okGap, 847],
      [GUT.okGap, 327],
    ],
  });
  d.arrow({
    from: 'aggregate',
    to: 'assignCheckpoint',
    kind: 'gap',
    dashed: true,
    fromSide: 's',
    toSide: 'w',
    via: [
      [planeX + 150, 990],
      [GUT.okGap - 24, 990],
      [GUT.okGap - 24, 726],
    ],
    label: 'grid -> refuse + flag out-of-assignment results',
  });
  d.arrow({
    from: 'diRotation',
    to: 'fastRevoke',
    kind: 'gap',
    dashed: true,
    fromSide: 'e',
    toSide: 'w',
    via: [
      [GUT.okGap, 683],
      [GUT.okGap, 526],
    ],
  });

  // ---- Arrows: bootstrap token -> the mTLS ingest edge it authenticates ----
  d.arrow({
    from: 'diBootstrap',
    to: 'mtlsIngest',
    kind: 'authority',
    fromSide: 'e',
    toSide: 'w',
    via: [
      [GUT.okGap, 424],
      [GUT.gapExt, 424],
    ],
    label: 'vendor CSR + bootstrap token -> mTLS client cert used at the edge',
  });

  d.legend({
    x: 1980,
    y: 170,
    items: [
      ['platform', 'New build - AiIntegration aggregate + flow'],
      ['ok', 'Verified working today'],
      ['gap', 'Missing / does not exist today'],
      ['authority', 'Existing service, executing authority'],
      ['consumer', 'Delegates to another pack (Pack 08)'],
      ['external', 'Outside this repo - cross-repo contract'],
      ['human', 'Human / tenant action'],
    ],
  });

  d.text({
    x: 1980,
    y: 434 + 24,
    w: 400,
    size: 13,
    kind: 'muted',
    text: 'Numbered circles = WI-2 flow step. Dashed platform/consumer arrows = the aggregate holds a REFERENCE only, set at that step - the boxed authority still does the work.',
  });

  d.note({
    x: 1980,
    y: 550,
    w: 400,
    kind: 'gap',
    text: 'MISSING TODAY: no aggregate ties client + cert + subscriptions + cameras + publisher into ONE status. Destination allowlists are global Helm env config, so registering a vendor URL is a deployment. Revocation can take up to 10 minutes. The layer-4 ingest assignment checkpoint and the quiet-camera alarm do not exist. Hard stream-pull walls are deferred behind a privacy trigger and never sold before built.',
  });

  d.note({
    x: 1980,
    y: 745,
    w: 400,
    kind: 'ok',
    text: 'ALREADY SOLID: service clients and certificates are tenant-scoped at the schema level (PK tenant_id, client_id). Bootstrap tokens are single-consume SHA-256 hashes, TTL 1-60 min, restored on failed issuance. Rotation signs the replacement BEFORE revoking, one DB transaction. Webhook subscriptions already enforce HTTPS, refuse localhost/raw-IP, and cap one enabled forensics processor per tenant in code AND a partial unique index. Layers 2 and 3 of the per-camera model ride on machinery that exists: the AI camera registry (services/topology) already serves external AI its work list, and the per-camera AI-stream switch already exists.',
  });

  d.note({
    x: 1980,
    y: 1075,
    w: 400,
    kind: 'external',
    text: 'CROSS-REPO BOUNDARY: the managed AI runtime (connector selection, network policy, credential handling) lives in the external AI repository. Its P0 fixes are release-manifest acceptance conditions in Pack 10, not work items in this repo.',
  });

  return d;
}
