import { releaseIntegrationControlFiles, assertReviewedReleaseSource } from './release-source-inventory.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitReader } from './reports-component-reuse.mjs';
import { createHash } from 'node:crypto';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import {
  mergeSelectedFirstPartyBuildEvidence,
  mergeFirstPartyBuildEvidence,
} from './merge-first-party-build-evidence.mjs';

export const OWNER_BASE = '278b96e31141a6c5759eaff6f552caabbc108908';
export const OWNER_PRODUCT_SOURCE = 'e70a955d2310717ccb7dff130848b12bb2ea9299';
export const ANALYTICS_SOURCE = '400a92a6420b3aa30bbd863b5aca9210836048e7';
export const OWNER_KEYS = ['topology-service', 'analytics-service'];
export const HELD_REPORTS_KEYS = ['alerts-service', 'watchlist-service', 'api-gateway'];
export const HELD_REPORTS_REF =
  'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:558619199abd73736c1f680e17d059f55b8c791ebe985bc2768caf42920c88b7';
export const HELD_OPERATION_BUDGET = {
  kind: 'held-reports-initial-runtime-operation-budget-v2',
  rootReviewed: true,
  helmTimeoutSeconds: 600,
  rollbackTimeoutSeconds: 600,
  readbackBudgetSeconds: 600,
  closureReserveSeconds: 90,
  maximumLeaseSeconds: 3600,
};
export function assertHeldReportsOperationBudget(selection, { atFirstEffect = false, iteration, now = Date.now() } = {}) {
  if (!selection.reportsContainmentHold) return null;
  const budget = selection.reportsContainmentHold.operationBudget;
  assert(budget && typeof budget === 'object', 'Held Reports explicit operation lease required');
  const { attempt, executorCommit, issuedAtUtc, hardDeadlineUtc, ...policy } = budget;
  equal(
    policy,
    HELD_OPERATION_BUDGET,
    'Held Reports exact source-bound operation budget changed',
  );
  assert(
    iteration && /^stg133-20261010-[a-f0-9-]{36}$/.test(attempt ?? '') &&
      attempt === iteration.attempt && /^[a-f0-9]{40}$/.test(executorCommit ?? '') &&
      executorCommit === iteration.executorCommit &&
      executorCommit === selection.sourceControl?.executorCommit,
    'Held Reports operation lease attempt or executor changed',
  );
  equal(budget, iteration.reportsContainmentHold?.operationBudget, 'Held Reports iteration operation lease changed');
  const issued = Date.parse(issuedAtUtc), deadline = Date.parse(hardDeadlineUtc);
  assert(
    Number.isFinite(issued) && Number.isFinite(deadline) &&
      new Date(issued).toISOString() === issuedAtUtc &&
      new Date(deadline).toISOString() === hardDeadlineUtc &&
      issued <= now && deadline > now && deadline > issued &&
      deadline - issued <= HELD_OPERATION_BUDGET.maximumLeaseSeconds * 1000,
    'Held Reports finite operation lease invalid expired future or overlong',
  );
  if (atFirstEffect)
    assert(
      deadline - now >= 1890000,
      'Held Reports requires actual remaining upgrade rollback readback and closure budget',
    );
  return budget;
}
export const OWNER_FLAGS = {
  ingestEnabled: true,
  ruleEngineMode: 'active',
  tenantAllowlist: ['gated-community'],
};
export const OWNER_PRODUCT_FILES = [
  'services/topology/src/domains/topology/topology.service.spec.ts',
  'services/topology/src/domains/topology/topology.service.ts',
  'services/topology/src/services/iam-authorization.client.spec.ts',
  'services/topology/src/services/iam-authorization.client.ts',
];
export const ownerControlFiles = [
  'cloudbuild.staging-runtime.yaml',
  'cloudbuild.staging-runtime-controls.yaml',
  'tools/deploy/cloud-runtime.ps1',
  'tools/deploy/cloud-runtime/install-toolchain.sh',
  'tools/deploy/cloud-runtime/cloud-runtime-portability.test.ps1',
  'tools/deploy/cloud-runtime/cloud-source-provenance.test.ps1',
  'tools/deploy/cloud-runtime/linux-custody.mjs',
  'tools/deploy/cloud-runtime/cloud-native-validation.mjs',
  'tools/deploy/cloud-runtime/initialized-auth-cloud01.cjs',
  'tools/deploy/cloud-runtime/capture-cloud-native.mjs',
  'tools/deploy/cloud-runtime/capture-metadata.mjs',
  'tools/deploy/cloud-runtime/auth-owner.mjs',
  'tools/deploy/cloud-runtime/issue-cloud-runtime.mjs',
  'tools/deploy/cloud-runtime/prepare-cloud-runtime.mjs',
  'tools/deploy/cloud-runtime/review-cloud-runtime.mjs',
  'tools/deploy/cloud-runtime/render-cloud-runtime.mjs',
  'tools/deploy/cloud-runtime/finalize-cloud-runtime.mjs',
  'tools/deploy/cloud-runtime/cloud-native-custody.test.mjs',
  'tools/deploy/cloud-runtime/cloud-original-run.test.mjs',
  'tools/deploy/cloud-runtime/seal-runtime-originals.mjs',
  'tools/deploy/cloud-runtime/seal-runtime-originals.test.mjs',
  'tools/deploy/cloud-runtime/package-cloud-inputs.mjs',
  'tools/deploy/cloud-runtime/package-cloud-inputs.test.mjs',
  'tools/deploy/cloud-runtime/resolve-historical-pin.mjs',
  'tools/deploy/cloud-runtime/resolve-historical-pin.test.mjs',
  'tools/deploy/assert-reviewed-runtime-custody.mjs',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs',
  'tools/deploy/topology-analytics-component-reuse.mjs',
  'tools/deploy/topology-analytics-component-reuse.test.mjs',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/values.yaml',
  'tools/deploy/render-helm-runtime-bundle.mjs',
  'tools/deploy/helm-runtime-bundle-parity.test.mjs',
  'cloudbuild.manifest-preflight.yaml',
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
const equal = (a, b, message) =>
  assert(JSON.stringify(canonical(a)) === JSON.stringify(canonical(b)), message);
const imageRef = (image) => image.repository + '@' + image.digest;

export function assertHeldReportsDescriptor(selection, readPin, git) {
  const hold = selection.reportsContainmentHold;
  assert(
    selection.kind === 'alerts-watchlist-gateway-held-reports-runtime-selection' &&
      selection.unsignedIteration &&
      selection.rootReviewed === true &&
      hold?.kind === 'native-reports-browser-containment-hold-v1' &&
      hold.rootReviewed === true &&
      !selection.gatewayComponentReuse &&
      !selection.identityComponentReuse && !selection.ordinaryComponentReuse &&
      !selection.topologyAnalyticsComponentReuse &&
      !selection.reportsComponentReuse &&
      !selection.operationsBootstrapAddition &&
      selection.bootstrapRetirement?.kind === 'reviewed-keycloak-bootstrap-seven-retirement' &&
      selection.runtimeStageAdmission?.kind === 'native-pre-effect-and-retained-tail-health-v1' &&
      selection.runtimeStageAdmission.rootReviewed === true,
    'Separate initial held-Reports admission required',
  );
  assertHeldReportsOperationBudget(selection, { iteration: JSON.parse(readPin(selection.unsignedIteration)) });
  equal(
    selection.selectedKeys,
    HELD_REPORTS_KEYS,
    'Held Reports selects exactly Alerts Watchlist and Gateway',
  );
  equal(
    selection.sourceControl.allowedFiles,
    selection.reviewedSourceIntegration ? releaseIntegrationControlFiles : ownerControlFiles,
    'Held Reports exact control allowlist changed',
  );
  equal(hold.sourceControl, selection.sourceControl, 'Held Reports source binding changed');
  assert(
    hold.sourceAnchor === OWNER_PRODUCT_SOURCE &&
      selection.sourceControl.imageSourceCommit === ANALYTICS_SOURCE,
    'Held Reports exact reviewed control ancestry required',
  );
  equal(
    JSON.parse(readPin(hold.sourceDeltaProof)),
    proveOwnerSourceDelta(hold.sourceAnchor, git),
    'Held Reports control ancestry delta changed',
  );
  if (selection.reviewedSourceIntegration) {
    equal(hold.reviewedSourceIntegration, selection.reviewedSourceIntegration, 'Owner reviewed maintenance source changed');
    assertReviewedReleaseSource(selection, git);
  } else {
  git(['merge-base', '--is-ancestor', hold.sourceAnchor, selection.sourceControl.executorCommit]);
  const delta = git([
    'diff',
    '--no-renames',
    '--name-only',
    hold.sourceAnchor + '..' + selection.sourceControl.executorCommit,
    '--',
  ])
    .toString()
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  assert(
    delta.every((file) => ownerControlFiles.includes(file)),
    'Held Reports executor exceeds exact control source',
  );
  }
  const diagnostic = JSON.parse(readPin(hold.diagnosticReview));
  assert(
    diagnostic.kind === 'root-reviewed-native-reports-browser-containment-diagnostic-v1' &&
      diagnostic.rootReviewed === true &&
      diagnostic.completed === true &&
      diagnostic.nodeProfileQualified === false &&
      diagnostic.r18Accepted === false &&
      diagnostic.runtimeAcceptance === false &&
      Date.parse(diagnostic.atUtc) <= Date.now() &&
      diagnostic.failedImageRef ===
        'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:a00dea60d49ac397ebdf40e25772445a5d67e4a4db4bbacc0fb2a6917dfae40d' &&
      diagnostic.failedSourceCommit === 'e5626dad2e816b6472c4824b217e11e905fed481' &&
      diagnostic.heldImageRef === HELD_REPORTS_REF &&
      diagnostic.original?.sha256 ===
        '68c31c316b9ade66c0131e8e3caeb2bb236e99ef4f0d170265b7ffc3f1e966a9',
    'Actual browser containment failure remains an unaccepted Reports blocker',
  );
  const actual = JSON.parse(readPin(diagnostic.original));
  assert(
    actual.kind === 'read-only-current-reports-crash-observation-v1' &&
      actual.completed === true &&
      actual.leaseReleased === true &&
      actual.project === 'veyviz-staging' &&
      actual.namespace === 'veyviz-staging' &&
      actual.mutations === 0 &&
      actual.remainingOwnedChildren?.length === 0 &&
      actual.commands?.length === 3 &&
      actual.commands.every((row) => row.exitCode === 0 && row.independentlyAbsent === true) &&
      actual.native?.previousLog &&
      Buffer.from(readPin(actual.native.previousLog)).toString().includes('No usable sandbox!'),
    'Actual original Reports sandbox failure log required',
  );
  const pod = JSON.parse(readPin(actual.native.podBefore));
  equal(
    pod,
    JSON.parse(readPin(actual.native.podAfter)),
    'Actual failed Reports Pod changed during diagnosis',
  );
  const container = pod.spec?.containers?.find((row) => row.name === 'reports-service');
  assert(
    pod.metadata?.uid === 'd7b46f92-0cb2-4b3b-b88d-74da5027ebb8' &&
      container?.image === diagnostic.failedImageRef &&
      pod.spec.securityContext?.runAsUser === 10001 &&
      pod.spec.securityContext?.seccompProfile?.type === 'RuntimeDefault' &&
      container.securityContext?.allowPrivilegeEscalation === false,
    'Reports actual sandbox security context cannot be weakened',
  );
  equal(
    container.securityContext.capabilities?.drop,
    ['ALL'],
    'Reports actual capability containment changed',
  );
  const closure = JSON.parse(readPin(diagnostic.independentClosure));
  equal(
    closure.source,
    diagnostic.original,
    'Reports diagnostic independent closure binding changed',
  );
  assert(
    closure.kind === 'independent-auth-hook-readonly-child-closure' &&
      closure.originalChildrenAbsent === true &&
      closure.mutexIndependentlyUnheld === true &&
      closure.mutations === 0 &&
      Date.parse(closure.checkedAtUtc) >= Date.parse(actual.finishedUtc),
    'Reports diagnostic native children must actually be closed',
  );
  const held = nativeOwnerRecord('reports-service', hold.heldOrigin, readPin, {
    source: 'b275164d7d41117ce8c6681eca31cb682ec16dee',
  });
  assert(
    held.imageRef === HELD_REPORTS_REF,
    'Exact historical held Reports native digest required',
  );
  return { hold, held };
}

export function assertHeldReportsBaseline(packet, qualified, readPin, git) {
  const { held } = assertHeldReportsDescriptor(packet.selectedImages, readPin, git);
  const live = JSON.parse(readPin(packet.hub.values)),
    actual = qualified.get(imageRef(live.images['reports-service']));
  assert(
    imageRef(live.images['reports-service']) === HELD_REPORTS_REF &&
      actual?.key === 'reports-service' &&
      actual.originBuildId === held.originBuildId,
    'Held Reports current native baseline changed',
  );
  return held;
}

export function proveOwnerSourceDelta(source, git) {
  assert(source === OWNER_PRODUCT_SOURCE, 'New reviewed Topology source required');
  git(['merge-base', '--is-ancestor', OWNER_BASE, source]);
  const files = git(['diff', '--no-renames', '--name-only', OWNER_BASE + '..' + source, '--'])
    .toString()
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .sort();
  equal(
    files,
    OWNER_PRODUCT_FILES,
    'Topology product source must change exactly the reviewed four files',
  );
  return {
    kind: 'topology-four-file-owner-source-delta-v1',
    baseCommit: OWNER_BASE,
    sourceCommit: source,
    files: files.map((file) => ({
      path: file,
      beforeSha256: sha(git(['show', OWNER_BASE + ':' + file])),
      afterSha256: sha(git(['show', source + ':' + file])),
    })),
    sdkRequests: 0,
    runtimeAccepted: false,
  };
}

export function nativeOwnerRecord(key, descriptor, readPin, { oneImage = false, source } = {}) {
  const native = JSON.parse(readPin(descriptor.nativeBuild));
  assert(
    native.status === 'SUCCESS' &&
      native.projectId === 'veyviz-staging' &&
      !native.evidenceType &&
      !native.imageOrigins &&
      !native.sourceControlOnly &&
      native.id === descriptor.buildId &&
      native.source?.connectedRepository?.revision === source &&
      native.substitutions?._SOURCE_REVISION === source &&
      native.substitutions?._RELEASE_CONFIG_DIGEST === descriptor.releaseConfigDigest &&
      /^sha256:[a-f0-9]{64}$/.test(descriptor.releaseConfigDigest) &&
      /^sha256:[a-f0-9]{64}$/.test(descriptor.digest),
    'Owner actual native source/config/build required',
  );
  const repository = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key;
  const images = native.results?.images?.filter((row) => row.name.split(':')[0] === repository);
  assert(
    images?.length === 1 &&
      images[0].digest === descriptor.digest &&
      (!oneImage || native.results.images.length === 1),
    'Owner native image result/digest required',
  );
  return {
    key,
    imageRef: repository + '@' + descriptor.digest,
    classification: 'first-party',
    originBuildId: native.id,
    sourceRevision: source,
    releaseConfigDigest: descriptor.releaseConfigDigest,
    mirroredSource: 'NONE',
  };
}

export function assertOwnerDescriptor(selection) {
  const component = selection.topologyAnalyticsComponentReuse;
  assert(
    selection.kind === 'topology-analytics-measurement-v2-runtime-follow-up' &&
      component?.kind === 'topology-analytics-owner-component-reuse-v1' &&
      selection.rootReviewed === true &&
      component.rootReviewed === true &&
      Date.parse(component.expiresAt) > Date.now() &&
      !selection.gatewayComponentReuse &&
      !selection.identityComponentReuse && !selection.ordinaryComponentReuse &&
      !selection.reportsComponentReuse &&
      !selection.reportsContainmentHold &&
      !selection.operationsBootstrapAddition &&
      !selection.bootstrapRetirement &&
      selection.unsignedIteration &&
      component.baseSourceCommit === OWNER_BASE &&
      selection.runtimeStageAdmission?.kind === 'native-pre-effect-and-retained-tail-health-v1' &&
      selection.runtimeStageAdmission.rootReviewed === true,
    'Separate exact unsigned Topology/Analytics owner admission required',
  );
  equal(
    selection.selectedKeys,
    OWNER_KEYS,
    'Only Topology and Analytics owner selection is admitted',
  );
  equal(
    component.measurementV2,
    OWNER_FLAGS,
    'Only literal true/active/exact Gated measurement flags admitted',
  );
  equal(component.sourceControl, selection.sourceControl, 'Owner component source control changed');
  equal(
    component.runtimeStageAdmission,
    selection.runtimeStageAdmission,
    'Owner stage admission changed',
  );
  equal(
    selection.sourceControl.allowedFiles,
    selection.reviewedSourceIntegration ? releaseIntegrationControlFiles : ownerControlFiles,
    'Owner exact control source allowlist changed',
  );
  assert(
    component.executorCommit === selection.sourceControl.executorCommit &&
      selection.sourceControl.imageSourceCommit === ANALYTICS_SOURCE,
    'Owner original/current executor source binding changed',
  );
  return component;
}

export function resolveOwnerComponentBuild(selection, readPin, git) {
  const component = assertOwnerDescriptor(selection);
  equal(
    JSON.parse(readPin(component.sourceDeltaProof)),
    proveOwnerSourceDelta(component.topologySourceCommit, git),
    'Topology reviewed source delta changed',
  );
  if (selection.reviewedSourceIntegration) {
    equal(component.reviewedSourceIntegration, selection.reviewedSourceIntegration, 'Owner reviewed maintenance source changed');
    assertReviewedReleaseSource(selection, git);
  } else {
  git(['merge-base', '--is-ancestor', component.topologySourceCommit, component.executorCommit]);
  const delta = git([
    'diff',
    '--no-renames',
    '--name-only',
    component.topologySourceCommit + '..' + component.executorCommit,
    '--',
  ])
    .toString()
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  assert(
    delta.every((file) => ownerControlFiles.includes(file)),
    'Owner executor source exceeds exact controls/flag patch',
  );
  }
  const topo = nativeOwnerRecord('topology-service', component.topologyOrigin, readPin, {
    oneImage: true,
    source: component.topologySourceCommit,
  });
  const analytics = nativeOwnerRecord('analytics-service', component.analyticsOrigin, readPin, {
    source: ANALYTICS_SOURCE,
  });
  const mergeSelection = JSON.parse(readPin(component.mergeSelection));
  equal(
    mergeSelection.selectedKeys,
    ['topology-service'],
    'Build only the affected Topology image',
  );
  equal(
    mergeSelection.nativeBuild,
    component.topologyOrigin.nativeBuild,
    'Topology merged native build pin changed',
  );
  const inventoryBytes = Buffer.from(readPin(mergeSelection.liveInventory)),
    inventory = JSON.parse(inventoryBytes);
  const result = mergeSelectedFirstPartyBuildEvidence({
    selection: mergeSelection,
    nativeBytes: Buffer.from(readPin(component.topologyOrigin.nativeBuild)),
    inventoryBytes,
    snapshotBytes: Buffer.from(readPin(mergeSelection.liveSnapshot)),
  });
  assert(result.valid, 'Owner maintained one-image merge refused');
  const nativeAnalytics = JSON.parse(readPin(component.analyticsOrigin.nativeBuild));
  const analyticsImage = nativeAnalytics.results.images.find(
    (row) => row.name.split(':')[0] === analytics.imageRef.split('@')[0],
  );
  const selected = mergeFirstPartyBuildEvidence({
    registry: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz',
    narrowBuilds: [
      JSON.parse(readPin(component.topologyOrigin.nativeBuild)),
      { ...nativeAnalytics, results: { ...nativeAnalytics.results, images: [analyticsImage] } },
    ],
    reuse: EXPECTED_IMAGES.filter((key) => !OWNER_KEYS.includes(key)).map((key) => ({
      image: key,
      ...inventory.images[key],
      from: inventory.images[key].sourceRevision,
    })),
  });
  assert(selected.valid, 'Owner native400 Analytics-only reuse merge refused');
  selected.evidence.reviewedOwnerSelection = {
    topologyMergeSelection: component.mergeSelection,
    topologyNativeBuild: component.topologyOrigin.nativeBuild,
    analyticsNativeBuild: component.analyticsOrigin.nativeBuild,
  };
  equal(
    JSON.parse(readPin(selection.firstPartyBuild)),
    selected.evidence,
    'Owner merged first-party evidence changed',
  );
  return { build: selected.evidence, topo, analytics, inventory, mergeSelection };
}

export function assertOwnerCurrentInventory(packet, qualified, readPin) {
  const component = packet.selectedImages.topologyAnalyticsComponentReuse;
  const live = JSON.parse(readPin(packet.hub.values)),
    merge = JSON.parse(readPin(component.mergeSelection));
  const inventory = JSON.parse(readPin(merge.liveInventory));
  assert(
    packet.hub.revision >= 143 &&
      inventory.revision === packet.hub.revision &&
      Object.keys(inventory.images).length === 38,
    'Owner follow-up requires the complete post-Gateway live38 baseline',
  );
  for (const [key, image] of Object.entries(live.images)) {
    const held = inventory.images[key],
      origin = qualified.get(imageRef(image));
    assert(
      held &&
        origin?.key === key &&
        imageRef(held) === imageRef(image) &&
        origin.originBuildId === held.originBuildId &&
        (origin.classification !== 'first-party' ||
          (origin.sourceRevision === held.sourceRevision &&
            origin.releaseConfigDigest === held.releaseConfigDigest)),
      'Owner held current digest/native provenance changed',
    );
  }
  const gateway = qualified.get(imageRef(live.images['api-gateway']));
  assert(
    gateway?.sourceRevision === '729f4feba9872c028b37a7a8c06db496929731f5' &&
      gateway.originBuildId === '0579242b-7c50-489b-8d07-9a2b797c0331' &&
      gateway.imageRef.endsWith(
        '@sha256:edf5abd4534675ae72891daa83c5d48aada9ddc38bcbd779222efc4b3c67cc8a',
      ),
    'Held deployed Gateway source729/native origin required',
  );
  const topo = nativeOwnerRecord('topology-service', component.topologyOrigin, readPin, {
    oneImage: true,
    source: component.topologySourceCommit,
  });
  const analytics = nativeOwnerRecord('analytics-service', component.analyticsOrigin, readPin, {
    source: ANALYTICS_SOURCE,
  });
  const priorAnalytics = qualified.get(analytics.imageRef);
  if (priorAnalytics)
    equal(
      priorAnalytics,
      analytics,
      'Selected Analytics400 native origin conflicts with retained historical proof',
    );
  qualified.set(analytics.imageRef, analytics);
  assert(
    !qualified.has(topo.imageRef),
    'Topology follow-up requires a genuinely new effective digest',
  );
  qualified.set(topo.imageRef, topo);
  return { topo, analytics };
}

export function assertOwnerResourceCopies({
  packet,
  beforeText,
  afterText,
  values,
  qualifiedImages,
  resources,
}) {
  const component = assertOwnerDescriptor(packet.selectedImages);
  const old = resources(beforeText),
    next = resources(afterText);
  assert(old.length === next.length, 'Owner complete resource copy count changed');
  // Retain the historical TLS-only transition and the exact service-link correction.
  const explicitAnalyticsEndpoint = next.some(([, body]) =>
    body.kind === 'ConfigMap' && body.metadata.name === 'topology-service-config' &&
    ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_SERVICE_PORT'].some(key => Object.hasOwn(body.data, key)),
  );
  const analyticsEndpointChecksum = explicitAnalyticsEndpoint
    ? { analyticsServiceHost: 'analytics-service', analyticsServicePort: '7001' }
    : {};
  assert(
    old.filter(
      ([, body]) =>
        body.kind === 'ConfigMap' &&
        ['topology-service-config', 'analytics-service-config'].includes(body.metadata.name),
    ).length === 2 &&
      old.filter(
        ([, body]) => body.kind === 'Deployment' && OWNER_KEYS.includes(body.metadata.name),
      ).length === 2,
    'Exactly two owner maps and two owner Deployments required',
  );
  const checksum = sha(JSON.stringify(canonical(OWNER_FLAGS))),
    expected = old.map(([key, body]) => {
      const candidate = structuredClone(body);
      if (
        body.kind === 'ConfigMap' &&
        ['topology-service-config', 'analytics-service-config'].includes(body.metadata.name)
      ) {
        assert(
          body.data.MEASUREMENT_V2_INGEST_ENABLED === 'false' &&
            body.data.MEASUREMENT_V2_TENANT_ALLOWLIST === '' &&
            (body.data.MEASUREMENT_V2_RULE_ENGINE_MODE === undefined ||
              body.data.MEASUREMENT_V2_RULE_ENGINE_MODE === 'off'),
          'Owner baseline measurement flags must be off',
        );
        Object.assign(candidate.data, {
          MEASUREMENT_V2_INGEST_ENABLED: 'true',
          MEASUREMENT_V2_RULE_ENGINE_MODE: 'active',
          MEASUREMENT_V2_TENANT_ALLOWLIST: 'gated-community',
        });
        if (body.metadata.name === 'topology-service-config') {
          assert(!Object.hasOwn(body.data, 'ANALYTICS_SERVICE_TLS_ENABLED'), 'Owner baseline Analytics transport override must be absent');
          candidate.data.ANALYTICS_SERVICE_TLS_ENABLED = 'false';
          if (explicitAnalyticsEndpoint) {
            assert(['ANALYTICS_SERVICE_HOST', 'ANALYTICS_SERVICE_PORT'].every(key => !Object.hasOwn(body.data, key)), 'Owner baseline Analytics endpoint override must be absent');
            Object.assign(candidate.data, { ANALYTICS_SERVICE_HOST: 'analytics-service', ANALYTICS_SERVICE_PORT: '7001' });
          }
        }
      }
      if (body.kind === 'Deployment' && OWNER_KEYS.includes(body.metadata.name)) {
        const containers = candidate.spec.template.spec.containers.filter(
          (row) => row.name === body.metadata.name,
        );
        assert(
          containers.length === 1 &&
            candidate.spec.template.metadata.annotations &&
            !Object.hasOwn(
              candidate.spec.template.metadata.annotations,
              'checksum.veyviz.com/measurement-v2',
            ),
          'Owner exact held Deployment required',
        );
        containers[0].image = imageRef(values.images[body.metadata.name]);
        candidate.spec.template.metadata.annotations['checksum.veyviz.com/measurement-v2'] =
          body.metadata.name === 'topology-service'
            ? sha(JSON.stringify(canonical({ ...OWNER_FLAGS, ...analyticsEndpointChecksum, analyticsServiceTlsEnabled: 'false' })))
            : checksum;
      }
      return [key, canonical(candidate)];
    });
  const sort = (rows) =>
    [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  equal(
    sort(next),
    sort(expected),
    'Owner complete multiset changed outside exact two flags/two deployments',
  );
  const changed = [
    ...new Set(
      old
        .filter(
          (row, index) =>
            JSON.stringify([row[0], canonical(row[1])]) !== JSON.stringify(expected[index]),
        )
        .map(([, body]) => body.kind + '/' + body.metadata.name),
    ),
  ].sort();
  equal(
    changed,
    [
      'ConfigMap/analytics-service-config',
      'ConfigMap/topology-service-config',
      'Deployment/analytics-service',
      'Deployment/topology-service',
    ],
    'Owner exact four resource effects required',
  );
  for (const [, body] of next) {
    const spec = body.spec?.template?.spec ?? body.spec?.jobTemplate?.spec?.template?.spec;
    for (const container of [
      ...(spec?.containers ?? []),
      ...(spec?.initContainers ?? []),
      ...(spec?.ephemeralContainers ?? []),
    ])
      assert(
        qualifiedImages.includes(container.image),
        'Owner retained workload/hook/init native origin missing',
      );
  }
  return { copiesBefore: old.length, copiesAfter: next.length, changed, retiredKeys: [] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, repo, source, proofPath, proofHash] = process.argv.slice(2);
  assert(mode === '--verify-source', 'Owner source verifier arguments changed');
  const bytes = fs.readFileSync(proofPath);
  assert(sha(bytes) === proofHash, 'Owner source proof pin changed');
  equal(
    JSON.parse(bytes),
    proveOwnerSourceDelta(source, gitReader(repo)),
    'Owner committed source proof changed',
  );
  console.log(
    JSON.stringify({ ownerSourceControlVerified: true, sdkCalls: 0, imageQualified: false }),
  );
}
