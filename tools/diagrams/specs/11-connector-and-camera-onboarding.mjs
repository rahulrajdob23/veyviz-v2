import { Diagram } from '../excalidraw.mjs';

export const file = '11-connector-and-camera-onboarding.excalidraw';
export const title = 'Connector self-onboarding and camera intake - pack 11';

// Three horizontal bands: the identity chain, the customer building (intake),
// and the product truth (video arriving -> first-run checklist).
const BAND_X = 60;
const BAND_W = 1860;
const CHAIN_Y = 190;
const SITE_Y = 560;
const TRUTH_Y = 960;

export function build() {
  const d = new Diagram({
    title: 'Connector self-onboarding and camera intake - pack 11',
    subtitle:
      'The step packs 00-10 missed: video from the customer building to Veyviz with no engineer present. Every machine that connects traces to a verified, paying customer. Verified against the repo 2026-08-04; nothing customer-facing here is built.',
  });

  // ------------------------------------------------------------ band 1: chain
  d.band({ x: BAND_X, y: CHAIN_Y, w: BAND_W, h: 320, label: 'WI-1 - The identity chain: no anonymous machines, ever. Suspension runs it backwards (Pack 06).', kind: 'human' });

  const chain = [
    ['c1', 'Business details', 'legal name, contact, address, tax field (Pack 09) - genuineness', 'human'],
    ['c2', 'Email verified', 'before anything provisions (Pack 09 WI-1)', 'human'],
    ['c3', 'Payment / approval', 'Pack 09 WI-2; a trial is a free approval, same chain', 'human'],
    ['c4', 'Tenant ACTIVE', 'Pack 03 saga; runtime, no deploy', 'platform'],
    ['c5', 'Enrolment token', 'single-use, TTL, tenant-tied - EXISTING device-identity machinery', 'ok'],
    ['c6', 'Installer download', 'personalized, token baked in, download logged (who, when)', 'gap'],
    ['c7', 'Device certificate', 'box enrols, cert issued under the tenant CA - EXISTING flow', 'ok'],
  ];
  chain.forEach(([id, label, sub, kind], i) => {
    d.node({ id, x: 92 + i * 262, y: 268, w: 236, h: 128, label, sub, kind });
  });
  for (let i = 0; i < chain.length - 1; i += 1) {
    d.arrow({ from: chain[i][0], to: chain[i + 1][0], kind: 'neutral' });
  }
  d.note({
    x: 92,
    y: 424,
    w: 1140,
    kind: 'gap',
    text: 'No enrolment before money/approval: the setup screen and installer do not exist for a DRAFT or PENDING_APPROVAL tenant. Stop paying and the chain runs backwards - device certificates are refused at the front door via the Pack 07 WI-4 push invalidation.',
  });
  d.note({
    x: 1268,
    y: 424,
    w: 620,
    kind: 'ok',
    text: 'The enrolment machinery already exists and is tested: one-time bootstrap tokens (SHA-256, TTL-clamped, single-consume, restored on failed issuance) and per-device certificates, tenant-keyed at the schema level. What is missing is the customer experience around it.',
  });

  // ------------------------------------------------- band 2: customer building
  d.band({ x: BAND_X, y: SITE_Y, w: 1160, h: 360, label: 'WI-2 + WI-4 - In the customer building (their hardware, their network)', kind: 'external' });

  d.node({
    id: 'box',
    x: 100,
    y: 640,
    w: 280,
    h: 150,
    label: 'Connector box',
    sub: 'one command: install -> enrol -> cert -> report in. Trial tier = laptop, labelled "a machine that sleeps takes your cameras offline". Production = always-on box (theirs or ours)',
    kind: 'gap',
  });
  d.node({
    id: 'ipcam',
    x: 430,
    y: 640,
    w: 240,
    h: 128,
    label: 'IP cameras',
    sub: 'per-camera RTSP URL + per-camera credentials; ONVIF discovery where supported',
    kind: 'external',
  });
  d.node({
    id: 'nvr',
    x: 710,
    y: 640,
    w: 240,
    h: 128,
    label: 'NVR / DVR',
    sub: 'ONE credential for the recorder; per-channel RTSP paths differ BY MANUFACTURER; 8 channels fill 8 slots in one action',
    kind: 'external',
  });
  d.node({
    id: 'manual',
    x: 990,
    y: 640,
    w: 200,
    h: 128,
    label: 'Manual RTSP',
    sub: 'paste-the-URL fallback for anything odd',
    kind: 'external',
  });
  d.arrow({ from: 'ipcam', to: 'box', kind: 'external', label: 'discover' });
  d.arrow({ from: 'nvr:s', to: 'box:s', kind: 'external', via: [[830, 862], [240, 862]], label: 'enumerate channels' });
  d.arrow({ from: 'manual:n', to: 'box:n', kind: 'external', via: [[1090, 612], [240, 612]] });
  d.note({
    x: 430,
    y: 800,
    w: 760,
    kind: 'ok',
    text: 'Camera and NVR credentials NEVER leave the building: entered on the connector, stored only on the box. The cloud stores slots, labels and health - never camera passwords. Versioned URL-template table per manufacturer ships with the connector, updatable without reinstalling.',
  });

  // Public door between the building and the platform
  d.node({
    id: 'door',
    x: 1300,
    y: 640,
    w: 280,
    h: 150,
    label: 'Public mTLS machine door',
    sub: 'WI-3: built in the chart (public-LB mTLS ingress mode, fail-closed render guards) but NEVER proven live. Self-serve cannot depend on joining our private tailnet',
    kind: 'gap',
  });
  d.node({
    id: 'ingest',
    x: 1640,
    y: 640,
    w: 250,
    h: 150,
    label: 'Veyviz ingest',
    sub: 'api-gateway machine edge; feeds accepted only with the device certificate from the chain above',
    kind: 'authority',
  });
  // Routed over the top of the camera-source row: a straight west-east arrow at
  // the boxes' height would cut through all three source nodes.
  d.arrow({
    from: 'box',
    to: 'door',
    kind: 'gap',
    label: 'RTSP/MQTT with device cert',
    fromSide: 'n',
    toSide: 'n',
    via: [
      [240, 558],
      [1440, 558],
    ],
  });
  d.arrow({ from: 'door', to: 'ingest', kind: 'authority' });
  d.arrow({
    from: 'c7',
    to: 'box',
    kind: 'ok',
    dashed: true,
    fromSide: 's',
    toSide: 'n',
    via: [[1690, 545], [70, 545], [70, 610], [240, 610]],
    label: 'cert lands on the box',
  });

  // ------------------------------------------------------- band 3: product truth
  d.band({ x: BAND_X, y: TRUTH_Y, w: BAND_W, h: 400, label: 'WI-5 + WI-6 + WI-7 - What the customer sees (product surfaces)', kind: 'consumer' });

  d.node({
    id: 'truth',
    x: 100,
    y: 1040,
    w: 300,
    h: 160,
    label: 'Video arriving - per camera truth',
    sub: 'no device -> connected, no stream -> stream arriving -> stream healthy (frames in the last N seconds, judged at INGEST, not the box own claim). Same state feeds the Pack 02 operator inventory',
    kind: 'gap',
  });
  d.node({
    id: 'floormap',
    x: 450,
    y: 1040,
    w: 300,
    h: 160,
    label: 'Floor maps per site - WI-6',
    sub: 'owner-requested. Dashboard FloorMap renders floors + occupancy TODAY, but the image is the static /floorplans/default.svg - NO upload exists (verified). Add: upload per site, drag cameras onto it',
    kind: 'gap',
  });
  d.node({
    id: 'checklist',
    x: 800,
    y: 1040,
    w: 340,
    h: 220,
    label: 'First-run checklist - WI-7',
    sub: '1 install connector  2 connect cameras  3 video arriving  4 floor maps (optional)  5 calibrate + draw zones  6 AI per camera (Pack 07 grid - billing starts at go-live)  7 notification channels  8 invite your team',
    kind: 'gap',
  });
  d.node({
    id: 'assisted',
    x: 1190,
    y: 1040,
    w: 300,
    h: 160,
    label: 'Assisted path: "ask Veyviz to do it"',
    sub: 'raises a support-access request -> Pack 05 JIT grant: time-boxed, audited, banner shown. The assisted path uses the same door as everything else - never a backdoor',
    kind: 'human',
  });
  d.arrow({ from: 'ingest:s', to: 'truth:n', kind: 'authority', via: [[1765, 935], [250, 935]], label: 'ingest-side health' });
  d.arrow({ from: 'truth', to: 'checklist', kind: 'consumer', label: 'row 3', via: [[425, 1120], [425, 1250], [770, 1250]], fromSide: 'e', toSide: 'w' });
  d.arrow({ from: 'floormap:s', to: 'checklist:s', kind: 'consumer', via: [[600, 1290], [970, 1290]], label: 'row 4' });
  d.arrow({ from: 'checklist', to: 'assisted', kind: 'human', label: 'row 5, either path' });

  d.legend({
    x: 1540,
    y: 1040,
    items: [
      ['gap', 'Must be built (pack 11 work item)'],
      ['ok', 'Exists and verified - reuse as-is'],
      ['human', 'Human action / decision'],
      ['platform', 'Control plane (Packs 01-03)'],
      ['authority', 'Existing service, extended'],
      ['external', 'Customer premises - outside our control'],
      ['consumer', 'Product surface the customer sees'],
    ],
  });

  d.note({
    x: 1240,
    y: 900,
    w: 650,
    kind: 'gap',
    text: 'WHY THIS PACK EXISTS: every install so far was done by a Veyviz engineer by hand, and the July outage - days of dark cameras from one DNS setting on one box - is the standing evidence of how fragile that is. The installer must verify DNS and time sync before declaring success; every silent-exit path from that post-mortem becomes a loud message.',
  });

  return d;
}
