import { Diagram } from '../excalidraw.mjs';

export const file = '08-redis-publisher-pipeline.excalidraw';
export const title = 'Redis publisher pipeline - current defects and hardened target';

// Both lanes share the same 6-column x-grid so the TODAY and TARGET rows line
// up vertically - the reader can scan straight down a column to see what a
// component becomes.
const COLW = 210;
const PITCH = 235;
const COL0 = 90;
const COL = (i) => COL0 + i * PITCH; // 90, 325, 560, 795, 1030, 1265

const BAND_X = 60;
const BAND_W = 1500;

export function build() {
  const d = new Diagram({
    title: 'Redis publisher pipeline - current defects and hardened target',
    subtitle:
      'External AI vendor -> gateway -> bridge -> internal Redis -> owner services -> product. Verified against services/redis-publisher-* and libs/shared 2026-08-04 (pack-08-redis-publisher-hardening.md).',
  });

  // ------------------------------------------------------------------ TODAY
  const TODAY_Y = 170;
  const TODAY_H = 720;
  d.band({
    x: BAND_X,
    y: TODAY_Y,
    w: BAND_W,
    h: TODAY_H,
    label: 'TODAY - current pipeline (verified defects)',
    kind: 'gap',
  });

  const rowAY = TODAY_Y + 80; // 250
  const rowAH = 112;

  d.node({ id: 'vendor', x: COL(0), y: rowAY, w: COLW, h: rowAH, label: 'External AI vendor', sub: 'posts events; sets publisher_username field', kind: 'external' });
  d.node({ id: 'gateway', x: COL(1), y: rowAY, w: COLW, h: rowAH, label: 'Redis publisher gateway', sub: 'StatefulSet, 1 replica, AOF, 4Gi PVC', kind: 'data' });
  d.node({ id: 'bridge', x: COL(2), y: rowAY, w: COLW, h: rowAH, label: 'Redis publisher bridge', sub: 'validates, strips id, forwards', kind: 'authority' });
  d.node({ id: 'ired', x: COL(3), y: rowAY, w: COLW, h: rowAH, label: 'Internal / analytics Redis', sub: 'XREAD from $ (no groups)', kind: 'data' });
  d.node({ id: 'owner', x: COL(4), y: rowAY, w: COLW, h: rowAH, label: 'Owner services', sub: 'analytics, operations-ledger', kind: 'authority' });
  d.node({ id: 'product', x: COL(5), y: rowAY, w: COLW, h: rowAH, label: 'Product surfaces', sub: 'dashboards, alerts, reports', kind: 'consumer' });

  d.arrow({ from: 'vendor', to: 'gateway', kind: 'external' });
  d.arrow({ from: 'gateway', to: 'bridge', kind: 'data' });
  d.arrow({ from: 'bridge', to: 'ired', kind: 'gap', dashed: true, label: 'XREAD, no group (G3)' });
  d.arrow({ from: 'ired', to: 'owner', kind: 'data' });
  d.arrow({ from: 'owner', to: 'product', kind: 'consumer' });

  // Row C: lifecycle service + gap callouts, in the channel below row A.
  const rowCY = rowAY + rowAH + 30; // 392
  const lifecycleH = 122;
  d.node({
    id: 'lifecycle',
    x: COL(0),
    y: rowCY,
    w: COLW,
    h: lifecycleH,
    label: 'Redis publisher lifecycle',
    sub: 'publisher registry, ACL sync, canary',
    kind: 'authority',
  });
  d.arrow({
    from: 'lifecycle',
    to: 'gateway',
    kind: 'gap',
    dashed: true,
    fromSide: 'n',
    toSide: 's',
    via: [
      [COL(0) + COLW / 2 - 30, rowAY + rowAH + 15],
      [COL(1) + COLW / 2, rowAY + rowAH + 15],
    ],
    label: 'ACL sweep, 60s (G8)',
  });

  d.note({
    x: COL(0),
    y: rowCY + lifecycleH + 24,
    w: 380,
    kind: 'gap',
    text:
      'G5: canary is PING only; customerVisibleWrite is pinned false as a literal (access.service.ts:280-295; redis-publisher.ts:127).\nG6: "applied" ACL status is derived from a Helm boolean, not observation (extracted-owner-services.yaml:407-409).\nG8: ACL reconciliation is a 60s periodic sweep with no lease and no event-driven trigger on revoke; disables any redis_* user outside the desired set (redis-publisher-acl-sync.ts:79-100).',
  });

  d.note({
    x: COL(2),
    y: rowCY,
    w: COL(3) + COLW - COL(2),
    kind: 'gap',
    text:
      'G1: publisher identity is read from the client-supplied publisher_username message field, then stripped before forward (redis-publisher-worker.ts:72-90,204-210).\nG2: cursors are in-memory only, start at 0-0 for every stream, advanced BEFORE processing - a restart replays history, a crash after the advance loses that message (worker.ts:135,145,161-164,203-211).\nG3: XREAD everywhere on this path - the bridge reads with XREAD, analytics reads the forwarded stream with XREAD from $. No consumer groups anywhere (worker.ts:188-196; analytics.service.ts:477-481).\nG4: no dedup at the bridge; only a fallback correlation id downstream (worker.ts:229-248).\nG10: the dead-letter stream stores the whole rejected payload as fields_json, capped only by MAXLEN ~20000 (worker.ts:250-282).',
  });

  d.note({
    x: COL(4),
    y: rowCY,
    w: COL(5) + COLW - COL(4),
    kind: 'gap',
    text:
      'G12: img:stream has no confirmed consumer in any service source - docs/tools only (repo-wide grep). The bridge forwards it; nothing downstream is proven to read it.',
  });

  // Row B: what already works, spans the full row A width - deliberately
  // placed below the gap callouts so its arrow-free box never sits in a
  // channel another arrow needs to cross.
  const rowBY = rowCY + lifecycleH + 24 + 190 + 30;
  d.note({
    x: COL(0),
    y: rowBY,
    w: COL(5) + COLW - COL(0),
    kind: 'ok',
    text:
      'ALREADY GOOD - keep as-is, verified 2026-08-04.\nTLS-only gateway with AOF persistence (redis-publisher-gateway.yaml:127-136).\nBridge 8-step validation chain: registered publisher -> active -> tenant:<id>:<stream> key shape -> key tenant == publisher tenant -> stream allowed -> payload parses -> payload tenant present -> payload tenant == key tenant (redis-publisher-bridge.ts:140-213).\nLeast-privilege ACLs: ~tenant:<id>:<stream> key pattern, only +xadd +ping +hello (redis-publisher-access.service.ts:568-576).',
  });

  // ----------------------------------------------------------------- TARGET
  const TARGET_Y = TODAY_Y + TODAY_H + 40;
  const TARGET_H = 900;
  d.band({
    x: BAND_X,
    y: TARGET_Y,
    w: BAND_W,
    h: TARGET_H,
    label: 'TARGET - hardened pipeline (pack 08 work items)',
    kind: 'ok',
  });

  const rowA2Y = TARGET_Y + 80;
  d.node({ id: 'vendor2', x: COL(0), y: rowA2Y, w: COLW, h: rowAH, label: 'External AI vendor', sub: 'writes under tenant:<t>:publisher:<p>:<s>', kind: 'external' });
  d.node({ id: 'gateway2', x: COL(1), y: rowA2Y, w: COLW, h: rowAH, label: 'Redis publisher gateway', sub: 'key schema binds publisher id (WI-1)', kind: 'platform' });
  d.node({ id: 'bridge2', x: COL(2), y: rowA2Y, w: COLW, h: rowAH, label: 'Redis publisher bridge', sub: 'XREADGROUP, XACK, XAUTOCLAIM', kind: 'platform' });
  d.node({ id: 'ired2', x: COL(3), y: rowA2Y, w: COLW, h: rowAH, label: 'Internal / analytics Redis', sub: 'idempotency key enforced per consumer', kind: 'platform' });
  d.node({ id: 'owner2', x: COL(4), y: rowA2Y, w: COLW, h: rowAH, label: 'Owner services', sub: 'dedup at ingestion, not just correlation', kind: 'platform' });
  d.node({ id: 'product2', x: COL(5), y: rowA2Y, w: COLW, h: rowAH, label: 'Product surfaces', sub: 'dashboards, alerts, reports', kind: 'consumer' });

  d.arrow({ from: 'vendor2', to: 'gateway2', kind: 'external', label: 'Redis ACL refuses cross-publisher key (WI-1)' });
  d.arrow({ from: 'gateway2', to: 'bridge2', kind: 'ok' });
  d.arrow({ from: 'bridge2', to: 'ired2', kind: 'ok', label: 'XACK after downstream write (WI-2)' });
  d.arrow({ from: 'ired2', to: 'owner2', kind: 'ok', label: 'sourceStream:sourceMessageId' });
  d.arrow({ from: 'owner2', to: 'product2', kind: 'ok' });

  const rowC2Y = rowA2Y + rowAH + 30;
  d.node({
    id: 'lifecycle2',
    x: COL(0),
    y: rowC2Y,
    w: COLW,
    h: lifecycleH,
    label: 'Redis publisher lifecycle',
    sub: 'leased reconciler, observed state (WI-3/4)',
    kind: 'platform',
  });
  d.arrow({
    from: 'lifecycle2',
    to: 'gateway2',
    kind: 'ok',
    fromSide: 'n',
    toSide: 's',
    via: [
      [COL(0) + COLW / 2 - 30, rowA2Y + rowAH + 15],
      [COL(1) + COLW / 2, rowA2Y + rowAH + 15],
    ],
    label: 'event-driven push, <=60s worst case (WI-4)',
  });

  d.note({
    x: COL(0),
    y: rowC2Y + lifecycleH + 24,
    w: 380,
    kind: 'platform',
    text:
      'WI-3: per-publisher observed state - desiredAclRevision, appliedAclRevision, credentialVersion, lastAuthenticatedAt, lastAcceptedEventAt, lastRejectedEventAt, deadLetterCount, lastCanaryStage.\nWI-4: leased reconciler (Redis SET NX PX so a second bridge replica is a no-op, not a fight); revision-stamped registry; event-driven push on revoke/rotate on top of the existing 60s sweep as a safety net.\nWI-5 canary stages: REGISTERED -> ACL_APPLIED -> TRANSPORT_AUTHENTICATED -> SYNTHETIC_EVENT_ACCEPTED -> BRIDGE_FORWARDED -> OWNER_PERSISTED -> READ_MODEL_PROJECTED -> CUSTOMER_VISIBLE -> WRONG_TENANT_REFUSED -> READY. Runs from a stored credential reference, never a caller-supplied redisUrl (fixes G5, G11).',
  });

  d.note({
    x: COL(2),
    y: rowC2Y,
    w: COL(3) + COLW - COL(2),
    kind: 'platform',
    text:
      'WI-1: key schema tenant:<tenantId>:publisher:<publisherId>:<stream> - Redis ACL itself refuses a write under another publisher, so publisher_username in the payload becomes ignored input (logged once if present and mismatched, then dropped).\nWI-2: XGROUP/XREADGROUP with XACK only after the downstream write succeeds; XAUTOCLAIM recovers abandoned pending entries; new streams start at $, not 0-0 - backfill becomes an explicit operator action.\nAcceptance proof: kill the bridge mid-batch under load; on restart, zero lost events and zero duplicate customer-visible outcomes.',
  });

  d.note({
    x: COL(4),
    y: rowC2Y,
    w: COL(5) + COLW - COL(4),
    kind: 'platform',
    text:
      'WI-6: DLQ stores rejection metadata plus a payload hash plus a redacted excerpt, not the full fields_json; per-publisher quota so one vendor cannot fill the gateway PVC; the 8 chain reasons become a frozen enum; replay is gated on a platform permission with an audit record.\nimg:stream (G12): find its real consumer or stop accepting it behind a flag - do not keep forwarding into a void.',
  });

  const rowB2Y = rowC2Y + lifecycleH + 24 + 349 + 30;
  d.note({
    x: COL(0),
    y: rowB2Y,
    w: COL(5) + COLW - COL(0),
    kind: 'human',
    text:
      'OPEN OWNER DECISION D4 (WI-7, not yet made): (1) managed Redis/Valkey for the gateway - least engineering, monthly cost, encryption and failover included; or (2) self-run replicated Redis (leader + replica + sentinel/cluster) - no managed fee, real operational burden.\nToday\'s Helm chart cannot express replication at all: raising the gateway StatefulSet replica count above 1 creates N independent Redis servers, not replicas (G9). Pin both gateway and bridge to 1 replica, documented, until WI-2 (consumer groups) and WI-4 (lease) land - only then does the bridge become safely scalable.',
  });

  // ----------------------------------------------------------------- legend
  const MARGIN_X = 1620;
  d.legend({
    x: MARGIN_X,
    y: 170,
    items: [
      ['platform', 'New build - pack 08 work item'],
      ['authority', 'Existing service, unchanged shape'],
      ['data', 'Datastore / stream transport'],
      ['external', 'Outside our trust boundary'],
      ['consumer', 'Reads events, no publish path'],
      ['gap', 'Verified defect, does not work today'],
      ['ok', 'Verified working today - keep as-is'],
      ['human', 'Open owner decision'],
    ],
  });

  d.note({
    x: MARGIN_X,
    y: 480,
    w: 430,
    kind: 'gap',
    text:
      'TODAY, in one sentence: publisher identity is trusted from a field the client wrote, cursors live in bridge process memory and start replay at 0-0, nothing groups consumers, and the canary proves only that Redis answers PING. A bridge restart can duplicate AND lose messages in the same incident.',
  });

  d.note({
    x: MARGIN_X,
    y: 660,
    w: 430,
    kind: 'ok',
    text:
      'Do not rebuild the parts that already work: the bridge 8-step cross-tenant validation chain, the least-privilege per-publisher ACL grants, and the TLS-only AOF-backed gateway. Pack 08 hardens identity binding, durability and truthful readiness around that foundation - it does not replace it.',
  });

  d.note({
    x: MARGIN_X,
    y: 840,
    w: 430,
    kind: 'platform',
    text:
      'Pack 08 depends on nothing else and can start in Phase 1. Pack 07 wires it into the Enable-AI flow; Pack 02 surfaces per-publisher observed state in the operator portal. New bridge <-> lifecycle RPC commands require pnpm run contracts:catalog in the same change.',
  });

  return d;
}
