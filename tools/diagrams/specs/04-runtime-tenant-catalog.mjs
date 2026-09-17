import { Diagram } from '../excalidraw.mjs';

export const file = '04-runtime-tenant-catalog.excalidraw';
export const title = 'Runtime tenant catalog - before and after';

// Left (TODAY) and right (TARGET) bands are laid out as mirror images: each of
// the 5 C1 surfaces on the left has a row at the same y as its replacement
// consumer on the right, so the eye can compare row-by-row. Both bands use a
// side "channel" (left margin of the band, outside the node column) to route
// the fan-out/fan-in arrows without ever crossing an unrelated node.

const LEFT = { bandX: 80, nodeX: 140, channelX: 105, w: 700, nodeW: 560 };
const RIGHT = { bandX: 860, nodeX: 920, channelX: 885, w: 700, nodeW: 560 };
const BAND_Y = 170;
const BAND_H = 1090;

// Shared row plan: [y, h] for the 6 aligned rows both sides fan out to.
const ROWS = {
  top1: [250, 80], // helmvalues / projection
  top2: [360, 100], // pipeline / rpc
  r1: [490, 90],
  r2: [610, 90],
  r3: [730, 90],
  r4: [850, 90],
  r5: [970, 100],
  bottom: [1100, 110], // validator / validator2
};
const midY = (row) => ROWS[row][0] + ROWS[row][1] / 2;

export function build() {
  const d = new Diagram({
    title: 'Runtime tenant catalog - before and after',
    subtitle:
      'C1/C2: today the tenant list is 5 separately rendered env JSONs plus 3 allowlists, only kept consistent by a Helm-time validator. D2 (pack-03 WI-4): one versioned catalog document served over internal RPC with a <=30s cache, acked by every consumer. Verified against the repo 2026-08-04.',
  });

  d.band({ x: LEFT.bandX, y: BAND_Y, w: LEFT.w, h: BAND_H, label: 'TODAY - deploy time (C1)', kind: 'data' });
  d.band({ x: RIGHT.bandX, y: BAND_Y, w: RIGHT.w, h: BAND_H, label: 'TARGET - runtime (pack-03 WI-4, decision D2)', kind: 'platform' });

  // ---- LEFT: today's 5 env JSONs + 3 allowlists, deploy-time only ----------

  const ln = (row, id, label, sub, kind, mono = true) =>
    d.node({ id, x: LEFT.nodeX, y: ROWS[row][0], w: LEFT.nodeW, h: ROWS[row][1], label, sub, kind, mono });

  ln('top1', 'helmvalues', 'tenantCatalog.tenants', 'Helm values - the one place a human edits the tenant list today (C1)', 'data');
  ln(
    'top2',
    'pipeline',
    'Only way to change any of it',
    'Cloud Build -> Terraform -> Helm upgrade -> pod restart, for every surface below',
    'human',
    false,
  );
  ln('r1', 'discjson', 'TENANT_DISCOVERY_CONFIG_JSON', '-> web login discovery + api-gateway tenant labels', 'data');
  ln('r2', 'workjson', 'TENANT_WORKSPACE_CATALOG_JSON', '-> analytics + topology + web workspace names', 'data');
  ln(
    'r3',
    'repjson',
    'REPORT_TENANT_CATALOG_JSON',
    "-> reports scheduler's ONLY tenant source (reports.service.ts:228-297)",
    'data',
  );
  ln('r4', 'opsjson', 'OPERATIONS_LEDGER_TENANT_CONFIG_JSON', '-> operations-ledger per-tenant module config', 'data');
  ln(
    'r5',
    'allowlists',
    '3 sign-in allowlists',
    'KEYCLOAK_ALLOWED_TENANTS, MOBILE_API_V1_ALLOWED_TENANTS, MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS',
    'data',
  );
  ln(
    'bottom',
    'validator',
    'validate-helm-runtime-chart.mjs',
    'lines 544-683 - enforces all 5 surfaces + 3 allowlists agree with each other, at Helm render time (C2)',
    'ok',
  );

  d.arrow({ from: 'helmvalues', to: 'pipeline', fromSide: 's', toSide: 'n', kind: 'data' });
  for (const [row, id] of [
    ['r1', 'discjson'],
    ['r2', 'workjson'],
    ['r3', 'repjson'],
    ['r4', 'opsjson'],
    ['r5', 'allowlists'],
  ]) {
    d.arrow({
      from: 'pipeline',
      to: id,
      fromSide: 'w',
      toSide: 'w',
      kind: 'data',
      via: [
        [LEFT.channelX, midY('top2')],
        [LEFT.channelX, midY(row)],
      ],
    });
  }
  d.arrow({ from: 'allowlists', to: 'validator', fromSide: 's', toSide: 'n', kind: 'ok' });

  // ---- RIGHT: one projection, one RPC, same 5 consumers, acked -------------

  const rn = (row, id, label, sub, kind, mono = false) =>
    d.node({ id, x: RIGHT.nodeX, y: ROWS[row][0], w: RIGHT.nodeW, h: ROWS[row][1], label, sub, kind, mono });

  rn(
    'top1',
    'projection',
    'Catalog projection',
    'one function -> ONE versioned document: revision + the same 5 C1 surfaces, from the Pack 01 tenant aggregate + entitlement snapshot',
    'platform',
  );
  rn(
    'top2',
    'rpcnode',
    'tenancy.catalog.get',
    'internal RPC, libs/shared client, <=30s cache per consumer. Env JSON = bootstrap fallback only, never after boot',
    'platform',
    true,
  );
  rn('r1', 'gwconsumer', 'api-gateway', 'tenant labels + mobile v1 + native-login allowlists (switch order 1)', 'consumer');
  rn('r2', 'webconsumer', 'web BFF', 'login discovery, replaces KEYCLOAK_ALLOWED_TENANTS (switch order 2)', 'consumer');
  rn(
    'r3',
    'repconsumer',
    'reports scheduler',
    'reports.service.ts:228-297 - the C11 isolation rule moves in the same change (switch order 3)',
    'consumer',
  );
  rn(
    'r4',
    'analyticsconsumer',
    'analytics',
    'operational-telemetry.service.ts:381 workspace names (switch order 4)',
    'consumer',
  );
  rn(
    'r5',
    'topoconsumer',
    'topology + operations-ledger',
    'workspace names + per-tenant module config (switch order 5)',
    'consumer',
  );
  rn(
    'bottom',
    'validator2',
    'validate-helm-runtime-chart.mjs',
    'RETARGETED: checks the env JSON is a well-formed FALLBACK, not authoritative - lands in the same change as WI-4 (C2)',
    'gap',
    true,
  );

  d.arrow({ from: 'projection', to: 'rpcnode', fromSide: 's', toSide: 'n', kind: 'platform' });
  const consumerRows = [
    ['r1', 'gwconsumer'],
    ['r2', 'webconsumer'],
    ['r3', 'repconsumer'],
    ['r4', 'analyticsconsumer'],
    ['r5', 'topoconsumer'],
  ];
  consumerRows.forEach(([row, id], i) => {
    d.arrow({
      from: 'rpcnode',
      to: id,
      fromSide: 'w',
      toSide: 'w',
      kind: 'consumer',
      bidirectional: true,
      via: [
        [RIGHT.channelX, midY('top2')],
        [RIGHT.channelX, midY(row)],
      ],
      label: i === 0 ? 'get -> ack observed revision (saga step 6 exit evidence)' : undefined,
    });
  });
  d.arrow({
    from: 'topoconsumer',
    to: 'validator2',
    fromSide: 's',
    toSide: 'n',
    kind: 'gap',
    dashed: true,
    label: 'must retarget in the same change',
  });

  // ---- The one thing this diagram is actually about ------------------------
  d.arrow({
    from: 'pipeline',
    to: 'rpcnode',
    fromSide: 'e',
    toSide: 'w',
    kind: 'gap',
    dashed: true,
    label: 'REPLACED BY (pack-03 WI-4)',
  });

  // ---- Legend + notes --------------------------------------------------------

  d.legend({
    x: 1600,
    y: 250,
    items: [
      ['platform', 'New build - catalog projection'],
      ['human', 'Human/pipeline action - a deploy'],
      ['data', 'Deploy-time config surface'],
      ['consumer', 'Existing service, reads the catalog'],
      ['authority', 'Existing service, authority for related config'],
      ['gap', 'Does not exist today / must be retargeted'],
      ['ok', 'Verified working today'],
    ],
  });

  d.note({
    x: 1600,
    y: 554,
    w: 380,
    kind: 'gap',
    text:
      'NOT TRUE TODAY: there is no runtime tenant catalog anywhere. Every one of the 5 surfaces on the left is regenerated only by a full Helm upgrade - changing what one tenant sees means redeploying every consumer of every surface (C1).',
  });

  d.note({
    x: 1600,
    y: 714,
    w: 380,
    kind: 'ok',
    text:
      "VERIFIED WORKING TODAY: validate-helm-runtime-chart.mjs (lines 544-683) already cross-checks all 5 surfaces + 3 allowlists for consistency at Helm render time. Real and tested - it must be RETARGETED to check the fallback, never simply deleted, when the runtime catalog lands (C2).",
  });

  d.note({
    x: 1600,
    y: 894,
    w: 380,
    kind: 'gap',
    text:
      'THE RULE: a failed refresh serves the LAST GOOD revision and logs it. It must never fall back to the env JSON value - a stale deploy would silently shadow a live tenant.',
  });

  d.note({
    x: 1600,
    y: 1018,
    w: 380,
    kind: 'authority',
    text:
      "WHY NOT runtime-config-controller? It already exists (C17) and pushes config to 3 targets today: acl, processor, transcoder. But its apply path patches workload ANNOTATIONS and WAITS FOR A ROLLOUT - it restarts pods. Fine for 'a camera manifest changed'; wrong for 'a tenant was just created' in under 10 minutes. Owner decision D2 requires RPC + a short-TTL cache instead.",
  });

  d.note({
    x: 1600,
    y: 1233,
    w: 380,
    kind: 'platform',
    text:
      "CONSUMERS ACK BACK. Each of the 5 consumers reports the catalog revision it has actually observed (a tiny RPC or a status field the saga polls). That ack is the exit evidence for provisioning saga step 6, 'Catalog projection', target <=60s end to end.",
  });

  return d;
}
