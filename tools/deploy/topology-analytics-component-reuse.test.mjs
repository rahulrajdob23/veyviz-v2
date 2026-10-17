import assert from 'node:assert/strict';
import { releaseIntegrationControlFiles, RELEASE_APPLICATION_SOURCE } from './release-source-inventory.mjs';
import test from 'node:test';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import {
  OWNER_BASE,
  OWNER_PRODUCT_SOURCE,
  OWNER_PRODUCT_FILES,
  ANALYTICS_SOURCE,
  OWNER_FLAGS,
  OWNER_KEYS,
  HELD_REPORTS_KEYS,
  HELD_REPORTS_REF,
  HELD_OPERATION_BUDGET,
  assertHeldReportsOperationBudget,
  ownerControlFiles,
  assertHeldReportsDescriptor,
  assertOwnerDescriptor,
  proveOwnerSourceDelta,
  nativeOwnerRecord,
  assertOwnerResourceCopies,
  assertOwnerCurrentInventory,
  resolveOwnerComponentBuild,
} from './topology-analytics-component-reuse.mjs';
import {
  resources,
  resourceHash,
  selectedWorkloadsFor,
  assertSelectedResourceCopies,
  unsignedSelectedOrigin,
} from './assert-reviewed-runtime-custody.mjs';
import { gitReader } from './reports-component-reuse.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { EXTERNAL_IMAGES } from './generate-helm-image-values.mjs';
import {
  mergeSelectedFirstPartyBuildEvidence,
  mergeFirstPartyBuildEvidence,
} from './merge-first-party-build-evidence.mjs';

test('Held Reports raw native selection keeps actual source digest and origin without requiring merged evidence', () => {
  const source = '4'.repeat(40), config = 'sha256:' + '2'.repeat(64);
  const repository = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway';
  const digest = 'sha256:' + '3'.repeat(64);
  const build = { id: 'native-build', status: 'SUCCESS', projectId: 'veyviz-staging',
    source: { connectedRepository: { revision: source } },
    substitutions: { _SOURCE_REVISION: source, _RELEASE_CONFIG_DIGEST: config },
    results: { images: [{ name: repository + ':source', digest }] } };
  const record = { key: 'api-gateway', classification: 'first-party', imageRef: repository + '@' + digest,
    originBuildId: build.id, sourceRevision: source, releaseConfigDigest: config };
  assert.deepEqual(unsignedSelectedOrigin(record,build,source,config,true), {
    buildId: build.id, sourceRevision: source, releaseConfigDigest: config,
  });
  assert.throws(() => unsignedSelectedOrigin(record,build,source,config), /component-origin-missing/);
  for (const mutate of [
    b => { b.status = 'FAILURE'; },
    b => { b.projectId = 'foreign'; },
    b => { b.id = 'another-build'; },
    b => { b.source.connectedRepository.revision = '9'.repeat(40); },
    b => { b.substitutions._SOURCE_REVISION = '9'.repeat(40); },
    b => { b.substitutions._RELEASE_CONFIG_DIGEST = 'sha256:' + '9'.repeat(64); },
    b => { b.results.images[0].digest = 'sha256:' + '9'.repeat(64); },
    b => { b.results.images.push(structuredClone(b.results.images[0])); },
  ]) {
    const bad = structuredClone(build); mutate(bad);
    assert.throws(() => unsignedSelectedOrigin(record,bad,source,config,true));
  }
});

function selection() {
  const control = {
    imageSourceCommit: ANALYTICS_SOURCE,
    executorCommit: 'a'.repeat(40),
    allowedFiles: ownerControlFiles,
  };
  const stage = { kind: 'native-pre-effect-and-retained-tail-health-v1', rootReviewed: true };
  return {
    schema: 1,
    kind: 'topology-analytics-measurement-v2-runtime-follow-up',
    rootReviewed: true,
    unsignedIteration: { path: 'synthetic' },
    selectedKeys: OWNER_KEYS,
    sourceControl: control,
    runtimeStageAdmission: stage,
    topologyAnalyticsComponentReuse: {
      kind: 'topology-analytics-owner-component-reuse-v1',
      rootReviewed: true,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      baseSourceCommit: OWNER_BASE,
      executorCommit: control.executorCommit,
      sourceControl: control,
      runtimeStageAdmission: stage,
      measurementV2: OWNER_FLAGS,
    },
  };
}

test('Held Reports mode binds the actual sandbox diagnostic and exact native B275 image without claiming acceptance', () => {
  const pins = new Map(),
    original = {
      path: 'original',
      sha256: '68c31c316b9ade66c0131e8e3caeb2bb236e99ef4f0d170265b7ffc3f1e966a9',
    };
  const value = selection();
  value.kind = 'alerts-watchlist-gateway-held-reports-runtime-selection';
  value.selectedKeys = HELD_REPORTS_KEYS;
  delete value.topologyAnalyticsComponentReuse;
  value.bootstrapRetirement = { kind: 'reviewed-keycloak-bootstrap-seven-retirement' };
  value.sourceControl.executorCommit = OWNER_PRODUCT_SOURCE;
  const config = 'sha256:' + '2'.repeat(64),
    heldOrigin = {
      nativeBuild: { path: 'held-native' },
      buildId: 'held',
      releaseConfigDigest: config,
      digest: HELD_REPORTS_REF.split('@')[1],
    };
  value.reportsContainmentHold = {
    kind: 'native-reports-browser-containment-hold-v1',
    rootReviewed: true,
    sourceAnchor: OWNER_PRODUCT_SOURCE,
    sourceControl: value.sourceControl,
    sourceDeltaProof: { path: 'proof' },
    diagnosticReview: { path: 'review' },
    heldOrigin,
    operationBudget: { ...HELD_OPERATION_BUDGET, attempt: 'stg133-20261010-11111111-1111-1111-1111-111111111111', executorCommit: value.sourceControl.executorCommit, issuedAtUtc: new Date(Date.now() - 1000).toISOString(), hardDeadlineUtc: new Date(Date.now() + 3598000).toISOString() },
  };
  pins.set('synthetic', { attempt: value.reportsContainmentHold.operationBudget.attempt, executorCommit: value.sourceControl.executorCommit, reportsContainmentHold: value.reportsContainmentHold });
  pins.set('proof', proveOwnerSourceDelta(OWNER_PRODUCT_SOURCE, gitReader(process.cwd())));
  pins.set('review', {
    kind: 'root-reviewed-native-reports-browser-containment-diagnostic-v1',
    rootReviewed: true,
    completed: true,
    atUtc: new Date().toISOString(),
    nodeProfileQualified: false,
    r18Accepted: false,
    runtimeAcceptance: false,
    original,
    independentClosure: { path: 'closure' },
    failedSourceCommit: 'e5626dad2e816b6472c4824b217e11e905fed481',
    failedImageRef:
      'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:a00dea60d49ac397ebdf40e25772445a5d67e4a4db4bbacc0fb2a6917dfae40d',
    heldImageRef: HELD_REPORTS_REF,
  });
  pins.set('original', {
    kind: 'read-only-current-reports-crash-observation-v1',
    completed: true,
    leaseReleased: true,
    project: 'veyviz-staging',
    namespace: 'veyviz-staging',
    mutations: 0,
    remainingOwnedChildren: [],
    finishedUtc: new Date(Date.now() - 1000).toISOString(),
    commands: Array.from({ length: 3 }, () => ({ exitCode: 0, independentlyAbsent: true })),
    native: { previousLog: { path: 'log' }, podBefore: { path: 'pod' }, podAfter: { path: 'pod' } },
  });
  pins.set('pod', {
    metadata: { uid: 'd7b46f92-0cb2-4b3b-b88d-74da5027ebb8' },
    spec: {
      securityContext: { runAsUser: 10001, seccompProfile: { type: 'RuntimeDefault' } },
      containers: [
        {
          name: 'reports-service',
          image: pins.get('review').failedImageRef,
          securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
        },
      ],
    },
  });
  pins.set('closure', {
    kind: 'independent-auth-hook-readonly-child-closure',
    source: original,
    mutations: 0,
    originalChildrenAbsent: true,
    mutexIndependentlyUnheld: true,
    checkedAtUtc: new Date().toISOString(),
  });
  pins.set('held-native', {
    id: 'held',
    projectId: 'veyviz-staging',
    status: 'SUCCESS',
    source: { connectedRepository: { revision: 'b275164d7d41117ce8c6681eca31cb682ec16dee' } },
    substitutions: {
      _SOURCE_REVISION: 'b275164d7d41117ce8c6681eca31cb682ec16dee',
      _RELEASE_CONFIG_DIGEST: config,
    },
    results: {
      images: [{ name: HELD_REPORTS_REF.split('@')[0] + ':held', digest: heldOrigin.digest }],
    },
  });
  const read = (pin) =>
    pin.path === 'log' ? 'No usable sandbox!' : JSON.stringify(pins.get(pin.path));
  assertHeldReportsDescriptor(value, read, gitReader(process.cwd()));
  assert.deepEqual(selectedWorkloadsFor({ selectedImages: value }), [
    'alerts-service',
    'watchlist-service',
    'api-gateway-alerts',
    'api-gateway-core',
  ]);
  for (const edit of [
    (s) => s.selectedKeys.push('reports-service'),
    (s) => (s.gatewayComponentReuse = {}),
    (s) => delete s.bootstrapRetirement,
    (s) => (s.reportsContainmentHold.heldOrigin.digest = 'sha256:' + '9'.repeat(64)),
  ]) {
    const bad = structuredClone(value);
    edit(bad);
    assert.throws(() => assertHeldReportsDescriptor(bad, read, gitReader(process.cwd())));
  }
  for (const edit of [
    (r) => (r.r18Accepted = true),
    (r) => (r.nodeProfileQualified = true),
    (r) => (r.runtimeAcceptance = true),
    (r) => (r.original.sha256 = '0'.repeat(64)),
  ]) {
    const old = structuredClone(pins.get('review'));
    edit(pins.get('review'));
    assert.throws(() => assertHeldReportsDescriptor(value, read, gitReader(process.cwd())));
    pins.set('review', old);
  }
});

test('Held Reports full-body engine changes four owners and exact Alerts Job/NetworkPolicy while rejecting any Reports change', async (t) => {
  const os = await import('node:os'),
    path = await import('node:path'),
    yaml = await import('js-yaml');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-held-reports-'));
  t.after(() => {
    assert(
      path.basename(directory).startsWith('veyviz-held-reports-') &&
        !fs.lstatSync(directory).isSymbolicLink(),
    );
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const oldRef = 'registry/old@sha256:' + '1'.repeat(64),
    newRef = 'registry/new@sha256:' + '2'.repeat(64);
  const names = ['alerts-service', 'watchlist-service', 'api-gateway-alerts', 'api-gateway-core'];
  const deploy = (name, image) => ({
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name },
    spec: {
      template: {
        metadata: { annotations: { held: 'same' } },
        spec: {
          securityContext: { runAsUser: 10001, seccompProfile: { type: 'RuntimeDefault' } },
          containers: [
            {
              name,
              image,
              securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
            },
          ],
        },
      },
    },
  });
  const old = [
    ...names.map((name) => deploy(name, oldRef)),
    deploy('reports-service', HELD_REPORTS_REF),
    {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: { name: 'alerts-ingress-boundary' },
      spec: {
        ingress: [
          {
            from: [
              { podSelector: { matchLabels: { 'app.kubernetes.io/name': 'api-gateway-alerts' } } },
            ],
            ports: [{ port: 7001, protocol: 'TCP' }],
          },
        ],
      },
    },
  ];
  const block = (name, body) =>
    'cat >/tmp/migrations-' +
    name +
    ".json <<'JSON'\n" +
    JSON.stringify(body) +
    '\nJSON\nread migrations-' +
    name +
    '.json authority ' +
    name +
    '"\nunset AUTHORITY_URI\n';
  const script =
    block('alerts', { authority: 'alerts', migrations: [] }) +
    'mongo-index-migrations complete authorities=1';
  old.push({
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name: 'mongodb-index-migrations' },
    spec: {
      template: { spec: { containers: [{ name: 'migrations', image: oldRef, args: [script] }] } },
    },
  });
  const next = structuredClone(old);
  for (const body of next.slice(0, 4)) body.spec.template.spec.containers[0].image = newRef;
  for (const name of ['watchlist-service', 'lpr-service'])
    next[5].spec.ingress[0].from.push({
      podSelector: { matchLabels: { 'app.kubernetes.io/name': name } },
    });
  const authority = yaml
    .load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'))
    .mongodbIndexMigrations.authorities.find((row) => row.name === 'alerts-incidents');
  next[6].spec.template.spec.containers[0].args[0] = script.replace(
    'mongo-index-migrations complete authorities=1',
    block('alerts-incidents', { authority: authority.name, migrations: authority.migrations }) +
      'mongo-index-migrations complete authorities=2',
  );
  const text = (rows) => rows.map((row) => JSON.stringify(row)).join('\n---\n'),
    pin = (name, bytes) => {
      const file = path.join(directory, name);
      fs.writeFileSync(file, bytes);
      return { path: file, sha256: createHash('sha256').update(bytes).digest('hex') };
    };
  const before = text(old),
    manifest = pin('manifest', before),
    hooks = pin('hooks', '');
  const packet = {
    chart: { path: path.resolve('deploy/helm/veyviz-hub') },
    hub: { manifest, hooks },
    selectedImages: {
      reportsContainmentHold: {},
      baselineCopies: {
        manifest: 7,
        hooks: 0,
        total: 7,
        identities: 7,
        resourcesSHA256: resourceHash(before + '\n---\n'),
      },
    },
  };
  const images = Object.fromEntries(
    HELD_REPORTS_KEYS.map((key) => [
      key,
      { repository: 'registry/new', digest: 'sha256:' + '2'.repeat(64) },
    ]),
  );
  const options = {
    packet,
    beforeText: before,
    afterText: text(next),
    values: { images },
    qualifiedImages: [oldRef, newRef, HELD_REPORTS_REF],
  };
  assert.equal(assertSelectedResourceCopies(options).changed.length, 6);
  for (const edit of [
    (body) => (body.spec.template.spec.containers[0].image = newRef),
    (body) => (body.spec.template.spec.securityContext.seccompProfile.type = 'Unconfined'),
    (body) =>
      (body.spec.template.spec.containers[0].securityContext.allowPrivilegeEscalation = true),
  ]) {
    const bad = structuredClone(next);
    edit(bad[4]);
    assert.throws(() => assertSelectedResourceCopies({ ...options, afterText: text(bad) }));
  }
});

test('Separate owner admission selects only two owners and rejects mixed authority and flag broadening', () => {
  const good = selection();
  assertOwnerDescriptor(good);
  assert.deepEqual(selectedWorkloadsFor({ selectedImages: good }), OWNER_KEYS);
  for (const edit of [
    (s) => (s.gatewayComponentReuse = {}),
    (s) => (s.reportsContainmentHold = {}),
    (s) => (s.reportsComponentReuse = {}),
    (s) => (s.operationsBootstrapAddition = {}),
    (s) => (s.bootstrapRetirement = {}),
    (s) => s.selectedKeys.push('api-gateway'),
    (s) => (s.topologyAnalyticsComponentReuse.measurementV2.ingestEnabled = 'true'),
    (s) => (s.topologyAnalyticsComponentReuse.measurementV2.ruleEngineMode = 'shadow'),
    (s) => s.topologyAnalyticsComponentReuse.measurementV2.tenantAllowlist.push('second-tenant'),
    (s) => (s.topologyAnalyticsComponentReuse.expiresAt = new Date(Date.now() - 1).toISOString()),
    (s) => s.sourceControl.allowedFiles.push('cloudbuild.images.yaml'),
  ]) {
    const bad = structuredClone(good);
    edit(bad);
    assert.throws(() => assertOwnerDescriptor(bad));
  }
});

test('Published product source is exactly the four reviewed Topology changes', () => {
  const git = gitReader(process.cwd()),
    proof = proveOwnerSourceDelta(OWNER_PRODUCT_SOURCE, git);
  assert.deepEqual(
    proof.files.map((row) => row.path),
    OWNER_PRODUCT_FILES,
  );
  assert(proof.files.every((row) => row.beforeSha256 !== row.afterSha256));
  assert.throws(() => proveOwnerSourceDelta('b'.repeat(40), git));
  assert.throws(() =>
    proveOwnerSourceDelta(OWNER_PRODUCT_SOURCE, (args) =>
      args[0] === 'diff'
        ? Buffer.from(OWNER_PRODUCT_FILES.join('\n') + '\nservices/analytics/Dockerfile')
        : git(args),
    ),
  );
});

test('Topology native result is one genuine source/config/digest; Analytics keeps source400', () => {
  const native = {
    id: 'native',
    status: 'SUCCESS',
    projectId: 'veyviz-staging',
    source: { connectedRepository: { revision: OWNER_PRODUCT_SOURCE } },
    substitutions: {
      _SOURCE_REVISION: OWNER_PRODUCT_SOURCE,
      _RELEASE_CONFIG_DIGEST: 'sha256:' + '1'.repeat(64),
    },
    results: {
      images: [
        {
          name: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/topology-service:new',
          digest: 'sha256:' + '2'.repeat(64),
        },
      ],
    },
  };
  const descriptor = {
    nativeBuild: {},
    buildId: 'native',
    releaseConfigDigest: native.substitutions._RELEASE_CONFIG_DIGEST,
    digest: native.results.images[0].digest,
  };
  const read = () => JSON.stringify(native);
  nativeOwnerRecord('topology-service', descriptor, read, {
    oneImage: true,
    source: OWNER_PRODUCT_SOURCE,
  });
  for (const edit of [
    (n) => (n.status = 'WORKING'),
    (n) => (n.results.images[0].digest = 'sha256:' + '3'.repeat(64)),
    (n) => (n.source.connectedRepository.revision = ANALYTICS_SOURCE),
    (n) => (n.imageOrigins = {}),
    (n) =>
      n.results.images.push({
        ...n.results.images[0],
        name: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/analytics-service:bad',
      }),
  ]) {
    const bad = structuredClone(native);
    edit(bad);
    assert.throws(() =>
      nativeOwnerRecord('topology-service', descriptor, () => JSON.stringify(bad), {
        oneImage: true,
        source: OWNER_PRODUCT_SOURCE,
      }),
    );
  }
  const analytics = structuredClone(native);
  analytics.source.connectedRepository.revision = ANALYTICS_SOURCE;
  analytics.substitutions._SOURCE_REVISION = ANALYTICS_SOURCE;
  analytics.results.images[0].name =
    'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/analytics-service:held';
  nativeOwnerRecord('analytics-service', descriptor, () => JSON.stringify(analytics), {
    source: ANALYTICS_SOURCE,
  });
  assert.throws(() =>
    nativeOwnerRecord('analytics-service', descriptor, read, { source: ANALYTICS_SOURCE }),
  );
});

test('Owner current inventory preserves all actual held origins and deployed Gateway729, with fresh new Topology only', () => {
  function fixture() {
    const values = { images: {} },
      inventory = { revision: 143, images: {} },
      qualified = new Map(),
      pins = new Map();
    for (const key of [...EXPECTED_IMAGES, ...EXTERNAL_IMAGES]) {
      const entry = {
        repository: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key,
        digest: 'sha256:' + '1'.repeat(64),
        originBuildId: 'held',
        sourceRevision: ANALYTICS_SOURCE,
        releaseConfigDigest: 'sha256:' + '2'.repeat(64),
      };
      if (key === 'analytics-service')
        Object.assign(entry, { sourceRevision: 'b275164d7d41117ce8c6681eca31cb682ec16dee' });
      if (key === 'api-gateway')
        Object.assign(entry, {
          digest: 'sha256:edf5abd4534675ae72891daa83c5d48aada9ddc38bcbd779222efc4b3c67cc8a',
          originBuildId: '0579242b-7c50-489b-8d07-9a2b797c0331',
          sourceRevision: '729f4feba9872c028b37a7a8c06db496929731f5',
        });
      inventory.images[key] = entry;
      values.images[key] = { repository: entry.repository, digest: entry.digest };
      qualified.set(entry.repository + '@' + entry.digest, {
        key,
        imageRef: entry.repository + '@' + entry.digest,
        classification: 'first-party',
        originBuildId: entry.originBuildId,
        sourceRevision: entry.sourceRevision,
        releaseConfigDigest: entry.releaseConfigDigest,
        mirroredSource: 'NONE',
      });
    }
    const native = (key, source, digest, id) => ({
      id,
      status: 'SUCCESS',
      projectId: 'veyviz-staging',
      source: { connectedRepository: { revision: source } },
      substitutions: {
        _SOURCE_REVISION: source,
        _RELEASE_CONFIG_DIGEST: 'sha256:' + '2'.repeat(64),
      },
      results: { images: [{ name: inventory.images[key].repository + ':tag', digest }] },
    });
    const component = selection().topologyAnalyticsComponentReuse;
    component.topologySourceCommit = OWNER_PRODUCT_SOURCE;
    component.topologyOrigin = {
      nativeBuild: { path: 'topo' },
      buildId: 'topo',
      releaseConfigDigest: 'sha256:' + '2'.repeat(64),
      digest: 'sha256:' + '3'.repeat(64),
    };
    component.analyticsOrigin = {
      nativeBuild: { path: 'analytics' },
      buildId: 'analytics400',
      releaseConfigDigest: 'sha256:' + '2'.repeat(64),
      digest: 'sha256:' + '4'.repeat(64),
    };
    component.mergeSelection = { path: 'merge' };
    pins.set('merge', { liveInventory: { path: 'inventory' } });
    pins.set('inventory', inventory);
    pins.set('values', values);
    pins.set(
      'topo',
      native('topology-service', OWNER_PRODUCT_SOURCE, component.topologyOrigin.digest, 'topo'),
    );
    pins.set(
      'analytics',
      native(
        'analytics-service',
        ANALYTICS_SOURCE,
        component.analyticsOrigin.digest,
        'analytics400',
      ),
    );
    const packet = {
      hub: { revision: 143, values: { path: 'values' } },
      selectedImages: { topologyAnalyticsComponentReuse: component },
    };
    return {
      packet,
      qualified,
      pins,
      inventory,
      values,
      read: (p) => JSON.stringify(pins.get(p.path)),
    };
  }
  const good = fixture();
  assertOwnerCurrentInventory(good.packet, good.qualified, good.read);
  for (const edit of [
    (f) => (f.packet.hub.revision = 142),
    (f) => (f.inventory.images['web'].digest = 'sha256:' + '9'.repeat(64)),
    (f) => (f.inventory.images['web'].originBuildId = 'foreign'),
    (f) => (f.inventory.images['web'].sourceRevision = OWNER_PRODUCT_SOURCE),
    (f) =>
      (f.qualified.get(
        f.values.images['api-gateway'].repository + '@' + f.values.images['api-gateway'].digest,
      ).sourceRevision = ANALYTICS_SOURCE),
    (f) => (f.pins.get('topo').results.images[0].digest = 'sha256:' + '9'.repeat(64)),
    (f) => (f.pins.get('analytics').substitutions._SOURCE_REVISION = OWNER_PRODUCT_SOURCE),
  ]) {
    const bad = fixture();
    edit(bad);
    assert.throws(() => assertOwnerCurrentInventory(bad.packet, bad.qualified, bad.read));
  }
  assert.throws(
    () => assertOwnerCurrentInventory(good.packet, good.qualified, good.read),
    'No reuse of an already admitted new Topology digest',
  );
});

test('Native owner merge promotes Analytics400 from held B275 without rebuilding Analytics or replacing any other image', () => {
  const pins = new Map(),
    registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz',
    config = 'sha256:' + '2'.repeat(64);
  function pin(name, body) {
    const text = JSON.stringify(body);
    pins.set(name, text);
    return { path: name, sha256: createHash('sha256').update(text).digest('hex') };
  }
  const inventory = {
    revision: 143,
    images: Object.fromEntries(
      [...EXPECTED_IMAGES, ...EXTERNAL_IMAGES].map((key) => [
        key,
        {
          repository: registry + '/' + key,
          digest: 'sha256:' + '1'.repeat(64),
          originBuildId: 'held-b275',
          sourceRevision: 'b275164d7d41117ce8c6681eca31cb682ec16dee',
          releaseConfigDigest: config,
        },
      ]),
    ),
  };
  const topoNative = {
    id: 'new-topology',
    projectId: 'veyviz-staging',
    status: 'SUCCESS',
    source: { connectedRepository: { revision: OWNER_PRODUCT_SOURCE } },
    substitutions: { _SOURCE_REVISION: OWNER_PRODUCT_SOURCE, _RELEASE_CONFIG_DIGEST: config },
    results: {
      images: [{ name: registry + '/topology-service:new', digest: 'sha256:' + '3'.repeat(64) }],
    },
  };
  const analyticsNative = {
    id: 'actual-400',
    projectId: 'veyviz-staging',
    status: 'SUCCESS',
    source: { connectedRepository: { revision: ANALYTICS_SOURCE } },
    substitutions: { _SOURCE_REVISION: ANALYTICS_SOURCE, _RELEASE_CONFIG_DIGEST: config },
    results: {
      images: EXPECTED_IMAGES.map((key) => ({
        name: registry + '/' + key + ':actual400',
        digest: 'sha256:' + '4'.repeat(64),
      })),
    },
  };
  const topoPin = pin('topo', topoNative),
    analyticsPin = pin('analytics', analyticsNative),
    inventoryPin = pin('inventory', inventory);
  const snapshotPin = pin('snapshot', {
    capturedUtc: new Date().toISOString(),
    namespace: 'veyviz-staging',
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    helm: { revision: 143, status: 'deployed' },
    workloads: [
      {
        name: 'topology-service',
        kind: 'Deployment',
        containers: [
          {
            name: 'topology-service',
            image: registry + '/topology-service@sha256:' + '1'.repeat(64),
          },
        ],
      },
    ],
  });
  const mergeSelection = {
    schemaVersion: 1,
    rootReviewed: true,
    authorizedBy: 'root',
    project: 'veyviz-staging',
    selectedKeys: ['topology-service'],
    nativeBuild: topoPin,
    liveInventory: inventoryPin,
    liveSnapshot: snapshotPin,
  };
  const mergePin = pin('merge', mergeSelection),
    selectionValue = selection(),
    component = selectionValue.topologyAnalyticsComponentReuse;
  selectionValue.sourceControl.executorCommit = OWNER_PRODUCT_SOURCE;
  component.executorCommit = OWNER_PRODUCT_SOURCE;
  component.topologySourceCommit = OWNER_PRODUCT_SOURCE;
  component.sourceDeltaProof = pin(
    'source',
    proveOwnerSourceDelta(OWNER_PRODUCT_SOURCE, gitReader(process.cwd())),
  );
  component.topologyOrigin = {
    nativeBuild: topoPin,
    buildId: topoNative.id,
    releaseConfigDigest: config,
    digest: topoNative.results.images[0].digest,
  };
  component.analyticsOrigin = {
    nativeBuild: analyticsPin,
    buildId: analyticsNative.id,
    releaseConfigDigest: config,
    digest: 'sha256:' + '4'.repeat(64),
  };
  component.mergeSelection = mergePin;
  const floor = mergeSelectedFirstPartyBuildEvidence({
    selection: mergeSelection,
    nativeBytes: Buffer.from(pins.get('topo')),
    inventoryBytes: Buffer.from(pins.get('inventory')),
    snapshotBytes: Buffer.from(pins.get('snapshot')),
  });
  assert(floor.valid);
  const expected = mergeFirstPartyBuildEvidence({
    registry,
    narrowBuilds: [
      topoNative,
      {
        ...analyticsNative,
        results: {
          images: analyticsNative.results.images.filter((row) =>
            row.name.startsWith(registry + '/analytics-service:'),
          ),
        },
      },
    ],
    reuse: EXPECTED_IMAGES.filter((key) => !OWNER_KEYS.includes(key)).map((key) => ({
      image: key,
      ...inventory.images[key],
      from: inventory.images[key].sourceRevision,
    })),
  });
  assert(expected.valid, expected.issues.join(';'));
  assert.equal(
    mergeFirstPartyBuildEvidence({ registry, base: floor.evidence, narrowBuilds: [topoNative] })
      .valid,
    false,
    'Merged evidence is not a native build base',
  );
  expected.evidence.reviewedOwnerSelection = {
    topologyMergeSelection: mergePin,
    topologyNativeBuild: topoPin,
    analyticsNativeBuild: analyticsPin,
  };
  selectionValue.firstPartyBuild = pin('merged', expected.evidence);
  const actual = resolveOwnerComponentBuild(
    selectionValue,
    (p) => pins.get(p.path),
    gitReader(process.cwd()),
  ).build;
  for (const key of EXPECTED_IMAGES)
    assert.equal(
      actual.imageOrigins[key].buildId,
      key === 'analytics-service'
        ? 'actual-400'
        : key === 'topology-service'
          ? 'new-topology'
          : 'held-b275',
    );
  const bad = structuredClone(actual);
  bad.imageOrigins['api-gateway'].buildId = 'actual-400';
  pins.set('merged', JSON.stringify(bad));
  assert.throws(() =>
    resolveOwnerComponentBuild(selectionValue, (p) => pins.get(p.path), gitReader(process.cwd())),
  );
});

function copies() {
  const held = 'registry/held@sha256:' + '1'.repeat(64),
    newer = 'registry/topo@sha256:' + '2'.repeat(64),
    checksum = createHash('sha256').update(JSON.stringify(OWNER_FLAGS)).digest('hex');
  const old = OWNER_KEYS.flatMap((name) => [
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: name + '-config' },
      data: {
        MEASUREMENT_V2_INGEST_ENABLED: 'false',
        MEASUREMENT_V2_TENANT_ALLOWLIST: '',
        ...(name === 'analytics-service' ? { MEASUREMENT_V2_RULE_ENGINE_MODE: 'off' } : {}),
        HELD: 'unchanged',
      },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name },
      spec: {
        template: {
          metadata: { annotations: { HELD: 'unchanged' } },
          spec: {
            containers: [{ name, image: held, readinessProbe: { httpGet: { path: '/health' } } }],
          },
        },
      },
    },
  ]);
  old.push({
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name: 'held-hook' },
    spec: { template: { spec: { containers: [{ name: 'hook', image: held }] } } },
  });
  old.push({
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: { name: 'held' },
    spec: { podSelector: {}, ingress: [] },
  });
  const next = structuredClone(old);
  for (const body of next) {
    if (body.kind === 'ConfigMap') {
      Object.assign(body.data, {
        MEASUREMENT_V2_INGEST_ENABLED: 'true',
        MEASUREMENT_V2_RULE_ENGINE_MODE: 'active',
        MEASUREMENT_V2_TENANT_ALLOWLIST: 'gated-community',
      });
      if (body.metadata.name === 'topology-service-config') body.data.ANALYTICS_SERVICE_TLS_ENABLED = 'false';
    }
    if (body.kind === 'Deployment') {
      if (body.metadata.name === 'topology-service')
        body.spec.template.spec.containers[0].image = newer;
      body.spec.template.metadata.annotations['checksum.veyviz.com/measurement-v2'] =
        body.metadata.name === 'topology-service'
          ? createHash('sha256').update(JSON.stringify({ analyticsServiceTlsEnabled: 'false', ...OWNER_FLAGS })).digest('hex')
          : checksum;
    }
  }
  const text = (rows) => rows.map((row) => JSON.stringify(row)).join('\n---\n');
  return {
    old,
    next,
    text,
    options: {
      packet: { selectedImages: selection() },
      beforeText: text(old),
      afterText: text(next),
      values: {
        images: {
          'topology-service': { repository: 'registry/topo', digest: 'sha256:' + '2'.repeat(64) },
          'analytics-service': { repository: 'registry/held', digest: 'sha256:' + '1'.repeat(64) },
        },
      },
      qualifiedImages: [held, newer],
      resources,
    },
  };
}

test('Complete copy comparison permits exactly two flag maps and two owner deployments', () => {
  const { options } = copies();
  const result = assertOwnerResourceCopies(options);
  assert.equal(result.changed.length, 4);
  assert.deepEqual(result.retiredKeys, []);
  const { old, next, text } = copies();
  assertOwnerResourceCopies({
    ...options,
    beforeText: text([...old, old[4]]),
    afterText: text([...next, next[4]]),
  });
});

test('Whole body controls reject probe, third owner, Job, NetworkPolicy, duplicate and missing origin changes', () => {
  for (const edit of [
    (rows) => (rows[1].spec.template.spec.containers[0].readinessProbe.httpGet.path = '/waived'),
    (rows) => (rows[4].spec.template.spec.containers[0].image = 'registry/foreign'),
    (rows) => rows[5].spec.ingress.push({}),
    (rows) => (rows[0].data.HELD = 'drift'),
    (rows) => (rows[0].data.ANALYTICS_SERVICE_TLS_ENABLED = 'true'),
    (rows) => (rows[2].data.ANALYTICS_SERVICE_TLS_ENABLED = 'false'),
    (rows) => rows.push(rows[0]),
    (rows) => rows.pop(),
    (rows) => rows.push({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'third' } }),
  ]) {
    const { next, text, options } = copies();
    edit(next);
    assert.throws(() => assertOwnerResourceCopies({ ...options, afterText: text(next) }));
  }
  const { options } = copies();
  assert.throws(() => assertOwnerResourceCopies({ ...options, qualifiedImages: [] }));
});

test('Complete copy comparison admits only the exact Analytics endpoint correction with its matching checksum', () => {
  const { next, text, options } = copies();
  const config = next.find(body => body.kind === 'ConfigMap' && body.metadata.name === 'topology-service-config');
  Object.assign(config.data, { ANALYTICS_SERVICE_HOST: 'analytics-service', ANALYTICS_SERVICE_PORT: '7001' });
  const deployment = next.find(body => body.kind === 'Deployment' && body.metadata.name === 'topology-service');
  deployment.spec.template.metadata.annotations['checksum.veyviz.com/measurement-v2'] = createHash('sha256').update(JSON.stringify({ analyticsServiceHost: 'analytics-service', analyticsServicePort: '7001', analyticsServiceTlsEnabled: 'false', ...OWNER_FLAGS })).digest('hex');
  assert.equal(assertOwnerResourceCopies({ ...options, afterText: text(next) }).changed.length, 4);
  for (const edit of [
    rows => { rows[0].data.ANALYTICS_SERVICE_HOST = 'unrelated'; },
    rows => { rows[0].data.ANALYTICS_SERVICE_PORT = '7002'; },
    rows => { rows[0].data.ANALYTICS_SERVICE_PORT = 7001; },
    rows => { rows[0].data.ANALYTICS_SERVICE_PORT = 'tcp://analytics-service:7001'; },
    rows => { delete rows[0].data.ANALYTICS_SERVICE_HOST; },
    rows => { delete rows[0].data.ANALYTICS_SERVICE_PORT; },
    rows => { rows[1].spec.template.metadata.annotations['checksum.veyviz.com/measurement-v2'] = 'stale'; },
    rows => { rows[2].data.ANALYTICS_SERVICE_PORT = '7001'; },
    rows => { rows[4].spec.template.spec.containers[0].image = 'unrelated'; },
  ]) {
    const mutated = structuredClone(next);
    edit(mutated);
    assert.throws(() => assertOwnerResourceCopies({ ...options, afterText: text(mutated) }));
  }
});

test('PowerShell mirrors exact owner authority, source ancestry and default Gateway fences', () => {
  const ps = fs.readFileSync('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1', 'utf8');
  assert(ps.includes('$comparisonSource = if ($shared) { $Custody.selectedImages.reviewedSourceIntegration.sourceAnchor } elseif ($identity) { $identity.Value.executorBase } elseif ($owners) { $owners.Value.topologySourceCommit }'));
  assert(ps.includes("'--verify-source',$repoRoot,$owners.Value.topologySourceCommit"));
  assert(ps.includes('$gateway -or $component'));
  assert(ps.includes('\'["topology-service","analytics-service"]\''));
  assert(
    ps.includes(
      "if($owners -or $reportsHold){$excluded+=@('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml','deploy/helm/veyviz-hub/values.yaml','cloudbuild.manifest-preflight.yaml')}",
    ),
  );
  assert(ps.includes("if($addition){$allowed+=@('deploy/helm/veyviz-hub/templates/_helpers.tpl'"));
});

test('Canonical stage selection reads pinned custody after admission rather than the checker summary', async (t) => {
  const os = await import('node:os'),
    path = await import('node:path'),
    { spawnSync } = await import('node:child_process');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-custody-summary-'));
  t.after(() => {
    assert(
      path.basename(directory).startsWith('veyviz-custody-summary-') &&
        !fs.lstatSync(directory).isSymbolicLink(),
    );
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const controller = path.resolve('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1');
  const script = path.join(directory, 'control.ps1');
  const quote = (value) => value.replaceAll("'", "''");
  fs.writeFileSync(
    script,
    `$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${quote(controller)}',[ref]$tokens,[ref]$errors);if($errors.Count){throw 'Controller parse failed'}
foreach($name in @('Assert-ReviewedRuntimeCustody','Read-PinnedRuntimeStageAdmission')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);if($fn.Count-ne1){throw 'Exact maintained function absent'};Set-Item "Function:$name" $fn[0].Body.GetScriptBlock()}
$repoRoot='${quote(directory)}';$RunId='source-only';$RuntimeValuesPath='${quote(path.join(directory, 'source-only-values'))}';$PreserveAdminRuntime=$true
$ReviewedRuntimeCustodyPath='${quote(path.join(directory, 'custody.json'))}'
$body='{"selectedImages":{"runtimeStageAdmission":{"kind":"native-pre-effect-and-retained-tail-health-v1","rootReviewed":true}}}'
[IO.File]::WriteAllText($ReviewedRuntimeCustodyPath,$body,[Text.UTF8Encoding]::new($false))
$ReviewedRuntimeCustodySha256=(Get-FileHash -LiteralPath $ReviewedRuntimeCustodyPath -Algorithm SHA256).Hash.ToLowerInvariant()
function Invoke-NativeProcess {param($FilePath,$Arguments);[pscustomobject]@{ExitCode=0;Output=@('{"chartPath":"C:/chart","turnReconcileNonce":"held","mongoRolloutNonce":"held"}')}}
$summary=Assert-ReviewedRuntimeCustody;if($summary.PSObject.Properties['selectedImages']){throw 'Checker summary contract widened'}
$originalFailure=$false;try{$null=$summary.selectedImages.runtimeStageAdmission}catch{$originalFailure=$true};if(!$originalFailure){throw 'Missing-selectedImages defect was not reproduced'}
$stage=Read-PinnedRuntimeStageAdmission;if($stage.kind-cne'native-pre-effect-and-retained-tail-health-v1'-or!$stage.rootReviewed){throw 'Pinned custody stage lost'}
[IO.File]::WriteAllText($ReviewedRuntimeCustodyPath,'{}',[Text.UTF8Encoding]::new($false));$rejected=$false;try{$null=Read-PinnedRuntimeStageAdmission}catch{$rejected=$true};if(!$rejected){throw 'Changed custody bytes admitted'}
$ReviewedRuntimeCustodySha256=(Get-FileHash -LiteralPath $ReviewedRuntimeCustodyPath -Algorithm SHA256).Hash.ToLowerInvariant();if($null-ne(Read-PinnedRuntimeStageAdmission)){throw 'Legacy custody invented a stage admission'}
Write-Output 'summary-defect-reproduced;pinned-stage-selected;changed-bytes-rejected;legacy-stage-absent'
`,
  );
  const actual = spawnSync('pwsh', ['-NoProfile', '-File', script], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 65536,
  });
  assert.equal(actual.status, 0, actual.stderr);
  assert.match(
    actual.stdout,
    /summary-defect-reproduced;pinned-stage-selected;changed-bytes-rejected;legacy-stage-absent/,
  );
  const ps = fs.readFileSync(controller, 'utf8').replaceAll('\r\n', '\n');
  assert(
    ps.includes(
      '$reviewedRuntime = Assert-ReviewedRuntimeCustody\n          $reviewedRuntimeStageAdmission = Read-PinnedRuntimeStageAdmission',
    ),
  );
  assert(!ps.includes('$reviewedRuntime.selectedImages.runtimeStageAdmission'));
});

test('Held Reports first-effect budget admits exact10m upgrade rollback and readback only with actual sufficient time', () => {
  const now = Date.UTC(2030, 0, 1);
  const budget = { ...HELD_OPERATION_BUDGET, attempt: 'stg133-20261010-11111111-1111-1111-1111-111111111111', executorCommit: 'a'.repeat(40), issuedAtUtc: new Date(now - 1000).toISOString(), hardDeadlineUtc: new Date(now + 1890000).toISOString() };
  const value = {
    sourceControl: { executorCommit: budget.executorCommit }, reportsContainmentHold: { operationBudget: budget },
  };
  const iteration = { attempt: budget.attempt, executorCommit: budget.executorCommit, reportsContainmentHold: value.reportsContainmentHold };
  assertHeldReportsOperationBudget(value, { atFirstEffect: true, iteration, now });
  assert.throws(() => assertHeldReportsOperationBudget(value, { atFirstEffect: true, iteration, now: now + 1000 }));
  for (const field of [
    'helmTimeoutSeconds',
    'rollbackTimeoutSeconds',
    'readbackBudgetSeconds',
    'closureReserveSeconds',
  ]) {
    const bad = structuredClone(value);
    bad.reportsContainmentHold.operationBudget[field]++;
    assert.throws(() => assertHeldReportsOperationBudget(bad, { iteration, now }));
  }
  assert.equal(assertHeldReportsOperationBudget({}), null);
  const ps = fs.readFileSync('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1', 'utf8');
  assert(ps.includes('$hubRuntimeTimeout = Assert-HeldReportsRuntimeOperationBudget'));
  assert(ps.includes("'--wait', '--wait-for-jobs', '--timeout', $hubRuntimeTimeout"));
});


test('owner source integration never combines identity ordinary or Reports effect authority', () => {
  for (const key of ['identityComponentReuse', 'ordinaryComponentReuse', 'reportsComponentReuse', 'reportsContainmentHold']) {
    assert.throws(() => assertOwnerDescriptor({ ...selection(), [key]: {} }), /Separate exact unsigned/);
  }
});

test('owner actual shared source branch retains native build refusal', () => {
  const value = selection(), bytes = Buffer.from('reviewed');
  value.sourceControl.allowedFiles = releaseIntegrationControlFiles;
  value.sourceControl.fileHashes = Object.fromEntries(releaseIntegrationControlFiles.map(file => [file, createHash('sha256').update(bytes).digest('hex')]));
  value.reviewedSourceIntegration = { kind: 'audited-release-maintenance-source-v1', rootReviewed: true,
    expiresAt: new Date(Date.now() + 60000).toISOString(), sourceAnchor: RELEASE_APPLICATION_SOURCE,
    executorCommit: value.sourceControl.executorCommit, sourceControl: value.sourceControl };
  Object.assign(value.topologyAnalyticsComponentReuse, { reviewedSourceIntegration: value.reviewedSourceIntegration,
    topologySourceCommit: OWNER_PRODUCT_SOURCE, sourceDeltaProof: { path: 'proof' }, topologyOrigin: { nativeBuild: { path: 'native' } } });
  const git = args => args[0] === 'rev-parse' ? Buffer.from(value.sourceControl.executorCommit) : args[0] === 'show' ?
    (args[1].startsWith(OWNER_BASE + ':') ? Buffer.from('before') : bytes) : args[0] === 'diff' ?
    Buffer.from((args[3].startsWith(OWNER_BASE) ? OWNER_PRODUCT_FILES : releaseIntegrationControlFiles).join('\n')) : Buffer.from('');
  const proof = proveOwnerSourceDelta(OWNER_PRODUCT_SOURCE, git);
  const read = pin => JSON.stringify(pin.path === 'proof' ? proof : {});
  assert.throws(() => resolveOwnerComponentBuild(value, read, git), /Owner actual native source/);
  assert.throws(() => resolveOwnerComponentBuild(value, read, args => args[0] === 'status' ? Buffer.from(' M dirty') : git(args)), /must be clean/);
});
