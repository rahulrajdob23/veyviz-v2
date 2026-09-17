import { Diagram } from '../excalidraw.mjs';

export const file = '03-tenant-lifecycle-states.excalidraw';
export const title = 'Tenant lifecycle - state machine';

// Shared column grid so all three bands line up: col0..col5.
const COL_X = [100, 360, 620, 880, 1140, 1400];
const NODE_W = 200;
const NODE_H = 100;
const BAND_X = 80;
const BAND_W = 1560;

export function build() {
  const d = new Diagram({
    title: 'Tenant lifecycle - state machine',
    subtitle:
      'Full enum from pack-01 WI-2, plus the suspend and two-phase delete flows from pack-06. Every state is drawn gap-red on purpose: ' +
      '00-current-state.md C9 - nothing checks tenant lifecycle anywhere in the repo today; OidcGuard derives the tenant from the realm and proceeds.',
  });

  // ---------------------------------------------------------------- bands
  d.band({ x: BAND_X, y: 170, w: BAND_W, h: 350, label: 'Creation path (DRAFT -> ACTIVE)', kind: 'neutral' });
  d.band({ x: BAND_X, y: 560, w: BAND_W, h: 200, label: 'Suspend / reactivate cycle (Pack 06 WI-1..WI-3)', kind: 'human' });
  d.band({ x: BAND_X, y: 800, w: BAND_W, h: 200, label: 'Two-phase delete with retention hold (Pack 06 WI-4)', kind: 'gap' });

  // ---------------------------------------------------------- creation row
  d.node({
    id: 'draft', x: COL_X[0], y: 240, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'DRAFT',
    sub: 'signup (Pack 09) or operator create (Pack 01 WI-4)',
  });
  d.node({
    id: 'validating', x: COL_X[1], y: 240, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'VALIDATING',
    sub: 'plan + capacity checks before anything provisions',
  });
  d.node({
    id: 'pendingApproval', x: COL_X[2], y: 240, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'PENDING_APPROVAL',
    sub: 'second person approves (Pack 05 RBAC)',
  });
  d.node({
    id: 'provisioning', x: COL_X[3], y: 240, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'PROVISIONING',
    sub: 'operation engine (Pack 01 WI-3) drives saga steps (Pack 03 WI-1)',
  });
  d.node({
    id: 'verifying', x: COL_X[4], y: 240, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'VERIFYING',
    sub: 'positive canary, wrong-tenant proof (Pack 03 WI-5)',
  });
  d.node({
    id: 'active', x: COL_X[5], y: 240, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'ACTIVE',
    sub: 'catalog projection live; consumers observe the new revision',
  });

  // failure + compensation, under PROVISIONING
  d.node({
    id: 'provisioningFailed', x: COL_X[3], y: 390, w: 220, h: NODE_H, kind: 'gap',
    label: 'PROVISIONING_FAILED',
    sub: 'failureCode + failureDetailSafe recorded on the operation',
  });
  d.node({
    id: 'compensated', x: COL_X[4], y: 390, w: 220, h: NODE_H, kind: 'human',
    label: 'COMPENSATED (rolled back)',
    sub: 'operator-swept; operation closed, tenant not left half-built',
  });

  d.arrow({ from: 'draft', to: 'validating', kind: 'neutral', label: 'submit' });
  d.arrow({ from: 'validating', to: 'pendingApproval', kind: 'neutral', label: 'valid' });
  d.arrow({ from: 'pendingApproval', to: 'provisioning', kind: 'human', label: 'approved' });
  d.arrow({ from: 'provisioning', to: 'verifying', kind: 'neutral', label: 'saga done' });
  d.arrow({ from: 'verifying', to: 'active', kind: 'neutral', label: 'canary green' });

  d.arrow({ from: 'provisioning:s', to: 'provisioningFailed:n', kind: 'gap', label: 'step fails' });
  // pack-03-provisioning-saga.md's only documented exit from PROVISIONING_FAILED is
  // compensation ("swept ... only via an explicit operator action, never
  // automatically"); no pack document a transition back into PROVISIONING, so no
  // "retry" arrow is drawn here - do not re-add one without a citation.
  d.arrow({ from: 'provisioningFailed:e', to: 'compensated:w', kind: 'human', dashed: true, label: 'compensate' });

  // ------------------------------------------------------------ suspend row
  d.node({
    id: 'suspending', x: COL_X[0], y: 630, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'SUSPENDING',
    sub: 'state set -> Keycloak realm disable -> iam.user-sessions.logout-all',
  });
  d.node({
    id: 'suspended', x: COL_X[1], y: 630, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'SUSPENDED',
    sub: 'gateway checks lifecycleState -> 403 tenant_suspended (WI-1, not built)',
  });
  d.node({
    id: 'reactivating', x: COL_X[2], y: 630, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'REACTIVATING',
    sub: 'reverse order: realm enabled -> publishers re-enabled -> device flag cleared',
  });

  d.arrow({ from: 'active:s', to: 'suspending:n', kind: 'human', label: 'suspend', via: [[1500, 535], [200, 535]] });
  d.arrow({ from: 'suspending', to: 'suspended', kind: 'gap', label: '<=60s / <=120s' });
  d.arrow({ from: 'suspended', to: 'reactivating', kind: 'human', label: 'reactivate' });
  d.arrow({ from: 'reactivating:n', to: 'active:s', kind: 'gap', label: 'canary green', via: [[720, 548], [1500, 548]] });

  d.note({
    x: 900, y: 630, w: 680,
    text:
      'SLA stated in pack 06 WI-2: humans blocked <=60s, machine ingest refused <=120s from the state change. Both numbers ' +
      'depend on the push invalidation in Pack 07 WI-4 (device-identity cache) + Pack 08 WI-4 (Redis ACL). Without them: ' +
      'mTLS cache is a 10 min worst case, Redis ACL sweep is an unverified 60s timer with no event trigger.',
    kind: 'gap',
  });

  // -------------------------------------------------------------- delete row
  d.node({
    id: 'delReq', x: COL_X[0], y: 870, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'DELETION_REQUESTED',
    sub: 'entry point of the two-phase delete flow (Pack 06 WI-4)',
  });
  d.node({
    id: 'frozen', x: COL_X[1], y: 870, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'FROZEN',
    sub: 'suspend semantics apply immediately - same target SLA above',
  });
  d.node({
    id: 'retentionHold', x: COL_X[2], y: 870, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'RETENTION_HOLD',
    sub: 'retention / legal-hold window - owner decision D5',
  });
  d.node({
    id: 'purgeApproved', x: COL_X[3], y: 870, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'PURGE_APPROVED',
    sub: 'second person, platform.tenants.delete permission',
  });
  d.node({
    id: 'purging', x: COL_X[4], y: 870, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'PURGING',
    sub: 'per-owner "<service>.tenant.purge" - idempotent, reports counts',
  });
  d.node({
    id: 'deleted', x: COL_X[5], y: 870, w: NODE_W, h: NODE_H, kind: 'gap',
    label: 'DELETED',
    sub: 'tombstone + policy-audit hash chain + operation records remain',
  });

  d.arrow({
    from: 'active:e', to: 'delReq:n', kind: 'human', label: 'delete requested',
    via: [[1650, 290], [1650, 780], [200, 780]],
  });
  d.arrow({ from: 'delReq', to: 'frozen', kind: 'gap', label: '<=60s / <=120s' });
  d.arrow({ from: 'frozen', to: 'retentionHold', kind: 'neutral', label: 'hold starts' });
  d.arrow({ from: 'retentionHold', to: 'purgeApproved', kind: 'human', label: 'approved' });
  d.arrow({ from: 'purgeApproved', to: 'purging', kind: 'gap', label: 'purge starts' });
  d.arrow({ from: 'purging', to: 'deleted', kind: 'gap', label: 'purge done' });

  // ------------------------------------------------------------ side panel
  d.legend({
    x: 1680,
    y: 170,
    items: [
      ['gap', 'Lifecycle state or transition - zero enforcement in code today (C9)'],
      ['human', 'Operator / second-person action'],
      ['authority', 'Existing service Pack 06 wires in'],
      ['platform', 'Control-plane piece (Pack 01/03)'],
      ['data', 'Per-tenant datastore reached by purge'],
      ['ok', 'Already exists, or a made design decision'],
    ],
  });

  d.note({
    x: 1680, y: 470, w: 460,
    text:
      'SURVIVES a purge (Pack 06 WI-4, the explicit compliance answer, not an oversight): the tenancy tombstone ' +
      '(id, slug, lifecycle history), policy-audit\'s hash chain, and the tenant_operations timeline.',
    kind: 'ok',
  });

  d.note({
    x: 1680, y: 584, w: 460,
    text:
      'PURGED per tenant, none implemented today: 13+ per-service Mongo authorities (libs/data-authority), the Keycloak ' +
      'realm, device-identity certificates (revoked for real, not just refused), Redis publisher ACL users, secrets, ' +
      'and DNS/external routes (Tier D only).',
    kind: 'data',
  });

  d.note({
    x: 1680, y: 716, w: 460,
    text:
      'C9 (00-current-state.md): nothing checks tenant lifecycle anywhere today. OidcGuard derives the tenant from the ' +
      'Keycloak realm and proceeds - there is no SUSPENDED/DELETED check anywhere. Every box on this canvas is a planned ' +
      'enum value (pack-01 WI-2); none has an enforcement point in code, hence every state is red.',
    kind: 'gap',
  });

  d.note({
    x: 1680, y: 865, w: 460,
    text:
      'Enforcement PRIMITIVES that already exist, unwired to lifecycle: Keycloak realm disable (admin API); ' +
      'iam.user-sessions.logout / logout-all + tenant-scoped session_revocations; device-identity certificate ' +
      'revocation; redis publisher revoke. Pack 06 wires these in - it does not invent them.',
    kind: 'ok',
  });

  d.note({
    x: 1680, y: 997, w: 460,
    text:
      'Naming gap between packs: pack-01 WI-2\'s enum lists DELETION_REQUESTED, RETENTION_HOLD, PURGING, DELETED - not ' +
      'FROZEN or PURGE_APPROVED. Pack-06 WI-4\'s delete sequence adds both. Drawn here per pack-06; reconcile the enum ' +
      'before building WI-4. MIGRATING (also in the pack-01 enum) is out of scope for this diagram.',
    kind: 'gap',
  });

  return d;
}
