import { assertReportsSeccompResourceCopies } from './reports-seccomp-resource-admission.mjs';
import {assertRetainedBaselineDescriptor, assertRetainedBaselinePacket, qualifyRetainedOrigin} from './retained-baseline-origins.mjs';
import {DASHBOARD_ACTIVATION_KIND, DASHBOARD_WORKLOADS, assertDashboardActivationDescriptor, assertDashboardActivationPacket,
  assertDashboardOperationBudget, dashboardRuntimeValues, assertDashboardResourceCopies} from './dashboard-runtime-activation.mjs';
import {CURRENT_APPLICATION_KIND, CURRENT_APPLICATION_KEYS, CURRENT_APPLICATION_WORKLOADS, assertCurrentApplicationDescriptor,
  currentApplicationNativeOrigins, assertCurrentApplicationOrigin, assertCurrentApplicationBudget,
  assertCurrentApplicationResourceCopies, assertCurrentApplicationPods} from './current-application-image-reuse.mjs';
import { withReportsProfileControls, setReportsProfileValues, assertReportsProfileLive } from './reports-seccomp-custody.mjs';
import assert from 'node:assert/strict';
import { ORDINARY_KEYS, ORDINARY_SLOTS, ORDINARY_KIND, assertOrdinaryDescriptor, assertOrdinaryOrigin, assertOrdinaryResourceCopies, assertOrdinaryPods, assertOrdinaryHookImageAdmission, assertOrdinaryOperationBudget } from './ordinary-component-reuse.mjs';
import { releaseIntegrationControlFiles, assertReviewedReleaseSource } from './release-source-inventory.mjs';
import { cloudReaderSHA256, assertCloudAuthTransport } from './cloud-runtime/cloud-native-validation.mjs';
import { readHistoricalPin } from './cloud-runtime/resolve-historical-pin.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  parseSample,
  evaluateSamples,
  DEFAULT_OBSERVATION_SECONDS,
} from './assert-release-workloads-live.mjs';
import {
  componentControlFiles,
  resolveReportsComponentBuild,
  resolvedComponentOrigin,
  gitReader,
} from './reports-component-reuse.mjs';
import {
  OWNER_KEYS,
  OWNER_FLAGS,
  HELD_REPORTS_KEYS,
  assertHeldReportsOperationBudget,
  ownerControlFiles,
  assertHeldReportsDescriptor,
  assertHeldReportsBaseline,
  resolveOwnerComponentBuild,
  assertOwnerCurrentInventory,
  assertOwnerResourceCopies,
} from './topology-analytics-component-reuse.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { mergeFirstPartyBuildEvidence } from './merge-first-party-build-evidence.mjs';
import { buildImageSigningManifest } from './generate-image-signing-manifest.mjs';
import {
  IDENTITY_KEYS, IDENTITY_SOURCE, identityControlFiles, identityControlFilesFor, identityNativeOrigins,
  resolveIdentityComponentBuild, assertIdentityOperationBudget,
} from './identity-component-reuse.mjs';
import {
  gatewayControlFilesFor,
  resolveGatewayComponentBuild,
} from './gateway-component-reuse.mjs';

export function assertRetainedTailscaleHealth(packet, currentSample) {
  const stage = packet.selectedImages?.runtimeStageAdmission;
  assert(
    stage?.kind === 'native-pre-effect-and-retained-tail-health-v1' && stage.rootReviewed === true,
    'Explicit native stage admission required',
  );
  const iteration = parsePinJSON(packet.selectedImages.unsignedIteration);
  requireEqual(iteration.runtimeStageAdmission, stage, 'Iteration stage admission changed');
  const report = parsePinJSON(stage.retainedTailHealth.receipt);
  readPin(stage.retainedTailHealth.reader);
  const readerPath = path.join(
    path.resolve(packet.chart.path, '../../..'),
    'tools/deploy/assert-release-workloads-live.mjs',
  );
  assert(
    fs.realpathSync(stage.retainedTailHealth.reader.path) === fs.realpathSync(readerPath),
    'Maintained native health reader required',
  );
  assert(
    report.schemaVersion === 1 &&
      report.ok === true &&
      report.violations?.length === 0 &&
      report.namespace === 'tailscale' &&
      report.release === 'tailscale-operator' &&
      report.observationSeconds >= DEFAULT_OBSERVATION_SECONDS &&
      Date.parse(report.observedAt) <= Date.now() &&
      Date.parse(report.observedAt) > Date.now() - 30 * 60 * 1000 &&
      Date.parse(report.observedAt) - Date.parse(report.startedAt) >=
        DEFAULT_OBSERVATION_SECONDS * 1000 &&
      report.nativeEndpoints?.first &&
      report.nativeEndpoints?.second,
    'Recent full-window native endpoint health receipt required',
  );
  const { first, second } = report.nativeEndpoints;
  assert(
    evaluateSamples(first, second).ok && evaluateSamples(second, currentSample).ok,
    'Retained or current Tail health failed',
  );
  const identity = (sample) => ({
    pods: sample.pods
      .map((row) => ({
        name: row.name,
        uid: row.uid,
        owner: row.owner,
        phase: row.phase,
        deletionTimestamp: row.deletionTimestamp,
        containers: row.containers,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    controllers: [...sample.controllers].sort((a, b) =>
      (a.kind + '/' + a.name).localeCompare(b.kind + '/' + b.name),
    ),
  });
  for (const sample of [first, second, currentSample])
    assert(
      sample.pods.length > 0 &&
        sample.pods.every(
          (row) =>
            row.uid &&
            !row.deletionTimestamp &&
            row.containers.length > 0 &&
            row.containers.every(
              (container) =>
                container.image &&
                container.imageID &&
                Number.isSafeInteger(container.restartCount),
            ),
        ) &&
        sample.controllers.every(
          (row) =>
            row.uid &&
            Number.isSafeInteger(row.generation) &&
            row.generation === row.observedGeneration,
        ),
      'Native Tail UID/image/restart/generation endpoints required',
    );
  requireEqual(
    identity(first),
    identity(second),
    'Tail identity/image/restarts changed during retained window',
  );
  requireEqual(
    identity(second),
    identity(currentSample),
    'Tail identity/image/restarts changed after retained window',
  );
  return {
    completed: true,
    observationSeconds: report.observationSeconds,
    retainedReceipt: stage.retainedTailHealth.receipt,
  };
}

const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const admissionReadPins = new Map();
const requireEqual = (actual, expected, message) => {
  // Assertions otherwise print both operands, which may contain Helm secrets.
  assert(JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected)), message);
};
// Windows JSON readers can remove fractional trailing zeroes. Preserve every
// significant birth-time digit; Date.parse would discard submillisecond identity.
const birthTime = (value) => value.replace(/(\.\d+?)0+Z$/, '$1Z').replace(/\.0Z$/, 'Z');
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
const readPin = (pin) => {
  assert(pin?.path && /^[a-f0-9]{64}$/.test(pin.sha256), 'Runtime custody input pin missing');
  const bytes = readHistoricalPin(pin);
  assert(hash(bytes) === pin.sha256, 'Runtime custody input pin changed');
  admissionReadPins.set(path.resolve(pin.path), { path: pin.path, sha256: pin.sha256 });
  return bytes.toString('utf8');
};
const parsePinJSON = (pin) => {
  const text = readPin(pin);
  try {
    return JSON.parse(text);
  } catch {
    assert.fail('Pinned custody JSON invalid; private original retained');
  }
};

export function writePrivateRuntimeDiagnostic(
  error,
  target = process.env.ROOT_RUNTIME_DIAGNOSTIC_PATH,
) {
  if (!target) return false;
  assertProtectedRuntimeFile(target);
  const absolute = path.resolve(target);
  fs.writeFileSync(
    absolute,
    JSON.stringify({
      kind: 'private-runtime-custody-refusal',
      atUtc: new Date().toISOString(),
      name: error?.name,
      message: error?.message,
      stack: error?.stack,
    }) + '\n',
    { flag: 'wx' },
  );
  return true;
}

function assertProtectedRuntimeFile(target) {
  const absolute = path.resolve(target),
    directory = path.dirname(absolute);
  assert(
    process.platform === 'win32' &&
      /^C:\\secure\\/i.test(absolute) &&
      !fs.lstatSync(directory).isSymbolicLink() &&
      fs.realpathSync(directory).toLowerCase() === directory.toLowerCase(),
    'Private diagnostic directory refused',
  );
  if (fs.existsSync(absolute))
    assert(
      fs.lstatSync(absolute).isFile() && !fs.lstatSync(absolute).isSymbolicLink(),
      'Protected receipt file identity refused',
    );
  const result = execFileSync(
    'pwsh',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop';$d=[IO.Path]::GetDirectoryName($env:ROOT_RUNTIME_DIAGNOSTIC_PATH);$a=Get-Acl -LiteralPath $d;$allowed=@([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18','S-1-5-32-544');foreach($r in $a.Access){if($r.AccessControlType-eq 'Allow' -and $r.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value-notin $allowed){exit 2}};Write-Output 'private-qualified'",
    ],
    {
      env: { ...process.env, ROOT_RUNTIME_DIAGNOSTIC_PATH: absolute },
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  assert(result.trim() === 'private-qualified', 'Private diagnostic ACL refused');
}

const selectedKeys = ['alerts-service', 'watchlist-service'];
import {HOME_KEYS,HOME_KIND,homeNativeOrigins,resolveHomeComponentBuild} from './home-component-reuse.mjs';
const selectedKeysFor = (packet) =>
  packet.selectedImages?.currentApplicationImageReuse
    ? CURRENT_APPLICATION_KEYS
    : packet.selectedImages?.dashboardRuntimeActivation
    ? []
    : packet.selectedImages?.homeComponentReuse
    ? HOME_KEYS
    : packet.selectedImages?.identityComponentReuse
    ? IDENTITY_KEYS
    : packet.selectedImages?.ordinaryComponentReuse
    ? ORDINARY_KEYS
    : packet.selectedImages?.reportsSeccompProvisioning
    ? ['reports-service']
    : packet.selectedImages?.topologyAnalyticsComponentReuse
    ? OWNER_KEYS
    : packet.selectedImages?.gatewayComponentReuse
      ? ['api-gateway']
      : packet.selectedImages?.reportsContainmentHold
        ? HELD_REPORTS_KEYS
        : packet.selectedImages?.unsignedIteration
          ? [...selectedKeys, 'reports-service', 'api-gateway']
          : selectedKeys;
export const selectedWorkloadsFor = (packet) =>
  packet.selectedImages?.currentApplicationImageReuse
    ? CURRENT_APPLICATION_WORKLOADS
    : packet.selectedImages?.dashboardRuntimeActivation
    ? DASHBOARD_WORKLOADS
    : packet.selectedImages?.ordinaryComponentReuse
    ? [...new Set(ORDINARY_SLOTS.filter(slot=>slot.kind!=='Job').map(slot=>slot.name))]
    : selectedKeysFor(packet).flatMap((key) =>
    key === 'api-gateway' ? ['api-gateway-alerts', 'api-gateway-core'] : [key],
  );
const workloadImageKey = (name) =>
  ['api-gateway-alerts', 'api-gateway-core'].includes(name) ? 'api-gateway' : name;
const selectionSource = '400a92a6420b3aa30bbd863b5aca9210836048e7';
const initializedRealms = ['bhive-workspace', 'kgf-studio', 'pukalakkatt-builders', 'sparemate'];
const initializedReaderSHA256 = 'ea101f088919e9e2a691e771f6f9cfb7827c5e5dcf380d5454651890ffcf0c00';
const loopbackReaderSHA256 = 'ce7bed32769a7d059bc841e2130d3b93db49a9cd88f37dd4980f90fb66664089';
const loopbackLauncherSHA256 = '2b5f1899711ba381a2dce2754703448c6be55f3accecf0f974c51be5044b2a50';
const initializedModuleSHA256 = 'a6a58865d4c31129a173bdfcc493ec8d0c8d6f0769d986f4981e3853ac6e051e';
const freshTime = (value) =>
  Number.isFinite(Date.parse(value)) &&
  Date.parse(value) <= Date.now() &&
  Date.parse(value) > Date.now() - 15 * 60 * 1000;

export function assertLoopbackAuthTransport(custody, result, admission) {
  const transport = admission.transport;
  assert(
    transport?.kind === 'owned-keycloak-service-loopback-transport-v1' &&
      transport.project === 'veyviz-staging' &&
      transport.context === 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1' &&
      transport.namespace === 'veyviz-staging' &&
      /^https:\/\/[a-z0-9.-]+\.ts\.net$/.test(transport.logicalOrigin) &&
      admission.baseURL === transport.logicalOrigin + '/keycloak' &&
      transport.actualOrigin === 'http://127.0.0.1:18080' &&
      transport.privateTlsRouteQualified === false &&
      result.privateTlsRouteQualified === false,
    'Exact truthful loopback transport binding required',
  );
  requireEqual(result.transport, transport, 'Owner result transport binding changed');
  assert(
    custody.owningLauncher.sha256 === loopbackLauncherSHA256 &&
      transport.launcher.sha256 === loopbackLauncherSHA256,
    'Reviewed loopback launcher source changed',
  );
  requireEqual(transport.launcher, custody.owningLauncher, 'Transport launcher pin changed');
  readPin(transport.launcher);
  readPin(transport.kubeconfig);
  assert(
    transport.kubeconfig.sha256 ===
      '10b488c8bfda26b160a4970f8ef5f764091919b8a268c2df27fdffc3cc262b3e',
    'Reviewed loopback kubeconfig changed',
  );
  const service = transport.service,
    nativeService = parsePinJSON(service.native);
  assert(
    service.name === 'keycloak' &&
      service.namespace === 'veyviz-staging' &&
      service.port === 8080 &&
      /^[a-f0-9-]{16,64}$/.test(service.uid) &&
      nativeService.metadata?.name === service.name &&
      nativeService.metadata?.namespace === service.namespace &&
      nativeService.metadata?.uid === service.uid &&
      nativeService.spec?.ports?.filter((port) => port.port === 8080).length === 1,
    'Actual existing Keycloak Service identity required',
  );
  const startup = parsePinJSON(transport.startup);
  assert(
    startup.kind === 'owned-keycloak-loopback-startup-v1' &&
      startup.preexistingListener === false &&
      startup.ready === true &&
      startup.resourceMutations === 0 &&
      startup.actualOrigin === transport.actualOrigin &&
      Number.isInteger(startup.bridge?.pid) &&
      startup.bridge.pid > 0 &&
      Number.isFinite(Date.parse(startup.bridge.birthUtc)) &&
      freshTime(startup.readyUtc) &&
      Date.parse(startup.readyUtc) <= Date.parse(result.atUtc),
    'Fresh owned loopback startup required',
  );
  for (const key of ['service', 'launcher', 'kubeconfig'])
    requireEqual(startup[key], transport[key], 'Loopback startup binding changed');
  const terminal = parsePinJSON(custody.transportTerminal),
    independent = parsePinJSON(custody.transportClosure);
  assert(
    terminal.kind === 'owned-keycloak-loopback-owner-terminal-v1' &&
      terminal.completed === true &&
      terminal.ownerExitCode === 0 &&
      terminal.resourceMutations === 0 &&
      terminal.listenerAbsent === true &&
      terminal.physicalLeaseReleased === true &&
      terminal.postTerminalResidualChildCount === 0 &&
      freshTime(terminal.finishedUtc) &&
      Date.parse(terminal.startedUtc) <= Date.parse(startup.readyUtc) &&
      Date.parse(terminal.finishedUtc) >= Date.parse(result.finishedUtc),
    'Owned bridge lifetime and terminal closure required',
  );
  for (const [key, pin] of Object.entries({
    reader: custody.reader,
    launcher: custody.owningLauncher,
    capture: result.capture,
    admission: result.admission,
    startup: transport.startup,
  }))
    requireEqual(terminal[key], pin, 'Loopback terminal pin changed');
  assert(
    independent.kind === 'independent-owned-loopback-transport-closure-v1' &&
      independent.listenerAbsent === true &&
      independent.physicalMutexAcquired === true &&
      independent.allRecordedBirthsAbsent === true &&
      independent.resourceMutations === 0 &&
      freshTime(independent.checkedAtUtc) &&
      Date.parse(independent.checkedAtUtc) >= Date.parse(terminal.finishedUtc),
    'Independent loopback closure missing or stale',
  );
  requireEqual(
    independent.terminal,
    custody.transportTerminal,
    'Independent transport terminal changed',
  );
  const identities = [...terminal.observedExactIdentities, terminal.owningLauncherIdentity];
  requireEqual(
    independent.identities.map(({ pid, kernelBirthUtc }) => ({
      pid,
      kernelBirthUtc: birthTime(kernelBirthUtc),
    })),
    identities.map(({ pid, kernelBirthUtc }) => ({
      pid,
      kernelBirthUtc: birthTime(kernelBirthUtc),
    })),
    'Independent transport identity vector changed',
  );
  assert(
    independent.identities.every(
      (row) =>
        Number.isInteger(row.pid) &&
        row.pid > 0 &&
        Number.isFinite(Date.parse(row.kernelBirthUtc)) &&
        row.currentAbsent === true,
    ),
    'Loopback child birth still present',
  );
  assert(
    identities.some(
      (row) => row.pid === startup.bridge.pid && row.kernelBirthUtc === startup.bridge.birthUtc,
    ),
    'Started bridge absent from closed identity vector',
  );
}

export function initializedAuthBodyName(readerSHA256, ordinal) {
  assert(
    [initializedReaderSHA256, loopbackReaderSHA256, cloudReaderSHA256].includes(readerSHA256),
    'Unknown initialized-auth reader',
  );
  assert(
    Number.isInteger(ordinal) && ordinal > 0 && ordinal <= 96,
    'Invalid initialized-auth GET ordinal',
  );
  return `${readerSHA256 === cloudReaderSHA256 ? 'initialized-auth-cloud01' : readerSHA256 === loopbackReaderSHA256 ? 'initialized-auth-loopback01' : 'initialized-auth-read01'}-${String(ordinal).padStart(3, '0')}.json`;
}

export function assertInitializedAuthObservation(packet, capture) {
  const custody = packet.selectedImages.bootstrapRetirement.initializedAuthObservation;
  assert(
    custody?.result &&
      custody.reader &&
      custody.attempt &&
      custody.independentClosure &&
      custody.owningLauncher,
    'Separate initialized-auth observation pins missing; lane held',
  );
  readPin(custody.reader);
  assert(
    [initializedReaderSHA256, loopbackReaderSHA256, cloudReaderSHA256].includes(custody.reader.sha256),
    'Initialized-auth reader differs from reviewed narrow source',
  );
  const result = parsePinJSON(custody.result),
    admission = parsePinJSON(result.admission);
  if (custody.reader.sha256 === cloudReaderSHA256) {
    assertCloudAuthTransport(custody, result, admission);
  } else if (custody.reader.sha256 === loopbackReaderSHA256) {
    assertLoopbackAuthTransport(custody, result, admission);
  } else {
    assert(
      !result.transport && !admission.transport,
      'Frozen reader cannot qualify transport rewrite',
    );
  }
  assert(
    result.kind === 'current-keycloak-initialized-owner-presence-observation-v1' &&
      result.completed === true &&
      result.configuredStatePresent === true &&
      !result.failure,
    'Complete configured-owner presence observation required',
  );
  assert(
    result.accepted === false &&
      result.humanCredentialsValidated === false &&
      capture.initializedAuthQualified === false &&
      capture.accepted === false,
    'Configured presence must not be relabeled as acceptance or human-password qualification',
  );
  assert(
    freshTime(result.atUtc) &&
      freshTime(result.finishedUtc) &&
      Date.parse(result.finishedUtc) >= Date.parse(result.atUtc) &&
      Date.parse(result.finishedUtc) - Date.parse(result.atUtc) <= 300000 &&
      Date.parse(result.atUtc) >= Date.parse(capture.finishedUtc),
    'Initialized-auth observation stale or outside bounded capture order',
  );
  assert(
    admission.kind === 'purpose-bounded-current-keycloak-owner-observation-admission-v1' &&
      admission.rootReviewed === true &&
      admission.maxAdminTokenExchangeAttempts === 1 &&
      admission.maxGets === 96 &&
      admission.numericRemainingAuthority === 'unknown' &&
      admission.observerQualification === 'retained-read-observer-only',
    'Exact one-exchange purpose admission required',
  );
  requireEqual(admission.realms, initializedRealms, 'Purpose admission realm scope changed');
  requireEqual(result.configuredRealms, initializedRealms, 'Observed realm scope changed');
  requireEqual(
    result.capture,
    packet.selectedImages.bootstrapRetirement.nativeObservation,
    'Owner result capture pin changed',
  );
  requireEqual(admission.capture, result.capture, 'Owner admission capture pin changed');
  assert(
    capture.privateAcl?.protected === true &&
      typeof capture.privateAcl.directory === 'string' &&
      path.isAbsolute(capture.privateAcl.directory),
    'Protected native private directory missing',
  );
  assert(
    admission.privateDirectory === capture.privateAcl.directory,
    'Owner private directory differs from native capture',
  );
  const metadataClosure = parsePinJSON(admission.independentClosure);
  assert(
    metadataClosure.kind === 'independent-auth-hook-readonly-child-closure' &&
      metadataClosure.originalChildrenAbsent === true &&
      metadataClosure.mutexIndependentlyUnheld === true &&
      metadataClosure.accepted === false &&
      metadataClosure.mutations === 0,
    'Independent metadata child closure missing',
  );
  requireEqual(metadataClosure.source, admission.capture, 'Metadata closure capture pin changed');
  assert(
    Array.isArray(metadataClosure.children) && Array.isArray(capture.children),
    'Metadata closure birth identities missing',
  );
  requireEqual(
    metadataClosure.children.map(({ pid, birthUtc }) => ({ pid, birthUtc: birthTime(birthUtc) })),
    capture.children.map(({ pid, birthUtc }) => ({ pid, birthUtc: birthTime(birthUtc) })),
    'Metadata closure must cover every captured child birth',
  );
  assert(
    metadataClosure.children.every(
      (row) =>
        Number.isInteger(row.pid) &&
        row.pid > 0 &&
        Number.isFinite(Date.parse(row.birthUtc)) &&
        row.sameBirthPresent === false,
    ),
    'Metadata child birth still present or invalid',
  );
  requireEqual(result.priorAccounting, admission.accountingReview, 'Owner accounting pin changed');
  const accounting = parsePinJSON(admission.accountingReview);
  assert(
    accounting.kind === 'bounded-master-auth-attempt-accounting-source-review' &&
      accounting.counterAbsentMustNotMeanZero === true &&
      accounting.explicitCounterSubsetOnly === true &&
      accounting.numericRemainingAuthority === 'unknown' &&
      accounting.newAuthAttempts === 0 &&
      accounting.newSDKCalls === 0 &&
      accounting.accepted === false,
    'Bounded prior attempt accounting missing or falsely complete',
  );
  assert(
    Array.isArray(accounting.sourcePins) &&
      accounting.sourcePins.length > 0 &&
      Array.isArray(accounting.prior) &&
      accounting.prior.length > 0,
    'Original accounting sources and receipts required',
  );
  accounting.sourcePins.forEach(readPin);
  let priorTotal = 0;
  for (const row of accounting.prior) {
    const prior = parsePinJSON(row.pin),
      present = Object.hasOwn(prior, 'adminTokenExchanges');
    assert(
      row.adminCounterPresent === present && row.completed === prior.completed,
      'Prior accounting receipt projection changed',
    );
    if (present) {
      assert(
        Number.isInteger(prior.adminTokenExchanges) &&
          prior.adminTokenExchanges >= 0 &&
          row.recordedAdminTokenExchanges === prior.adminTokenExchanges,
        'Prior genuine attempt counter changed',
      );
      priorTotal += prior.adminTokenExchanges;
    } else
      assert(
        row.recordedAdminTokenExchanges === null,
        'Missing historical attempt counter cannot be zero',
      );
  }
  assert(
    accounting.observedExplicitCounters === priorTotal,
    'Prior observed subset attempt sum changed',
  );
  readPin(admission.originalReader);
  assert(
    admission.originalReader.sha256 ===
      '80b56cf5d6149f4a4e3df8958afa4f8bac5b9488fa0b8830ea956a5f1c3a8f33',
    'Retained original owner reader changed',
  );
  readPin(result.observer);
  assert(
    result.observer.sha256 === initializedModuleSHA256 &&
      result.observer.qualification === 'retained-read-observer-only' &&
      result.observer.releaseRuntimeEquivalenceClaimed === false,
    'Retained native reader module qualification changed',
  );
  assert(
    result.adminTokenExchangeAttempts === 1 &&
      result.adminTokenExchangesSucceeded === 1 &&
      result.tokenExchangeIsGenuineAuthEffect === true &&
      result.numericRemainingAuthority === 'unknown' &&
      result.ownerConfigurationWrites === 0 &&
      result.retries === 0 &&
      result.secretReads === 0 &&
      result.humanSignIns === 0 &&
      result.tokenPayloadPersisted === false &&
      result.secretsPrinted === false &&
      result.credentialEnvironmentRestored === true,
    'Actual one-exchange/zero-write owner accounting required',
  );
  assert(
    result.adminSessionCleanup ===
      'No token persisted or revocation write; ordinary expiry requires root admission',
    'Ordinary session expiry must retain separate root admission',
  );
  const attempt = parsePinJSON(custody.attempt);
  assert(
    attempt.kind === 'one-new-purpose-master-exchange-attempt' &&
      attempt.attempt === 1 &&
      attempt.numericRemainingAuthority === 'unknown' &&
      attempt.noUnusedBudgetClaim === true &&
      Date.parse(attempt.atUtc) >= Date.parse(result.atUtc) &&
      Date.parse(attempt.atUtc) <= Date.parse(result.finishedUtc),
    'Durable before-dispatch attempt journal missing',
  );
  requireEqual(attempt.admission, result.admission, 'Attempt journal purpose admission changed');
  requireEqual(
    attempt.priorAccounting,
    admission.accountingReview,
    'Attempt journal accounting changed',
  );
  const closure = parsePinJSON(custody.independentClosure);
  readPin(custody.owningLauncher);
  assert(
    closure.kind === 'root-independent-initialized-auth-observer-process-handback-v1' &&
      closure.recordedObserverVectorComplete === true &&
      closure.historicalDescendantCensusComplete === false &&
      closure.owningLauncherAbsent === true &&
      closure.physicalMutexAcquired === true &&
      closure.resourceHandbackQualified === true &&
      closure.postTerminalResidualChildCount === 0 &&
      freshTime(closure.checkedAtUtc) &&
      Date.parse(closure.checkedAtUtc) >= Date.parse(result.finishedUtc),
    'Independent owner read closure missing',
  );
  for (const [key, pin] of Object.entries({
    reader: custody.reader,
    admission: result.admission,
    capture: result.capture,
  }))
    requireEqual(closure[key], pin, 'Owner closure input/source binding changed');
  for (const [prefix, pin] of [
    ['result', custody.result],
    ['attemptJournal', custody.attempt],
    ['owningLauncher', custody.owningLauncher],
  ])
    assert(
      closure[prefix + 'Path'] === pin.path && closure[prefix + 'Sha256'] === pin.sha256,
      'Owner closure result/attempt/launcher pin changed',
    );
  // CIM may not expose an exited observer's image path; preserve null without inventing a historical census.
  assert(
    Array.isArray(closure.observedExactIdentities) &&
      closure.observedExactIdentities.length > 0 &&
      closure.observedExactIdentities.every(
        (row) =>
          Number.isInteger(row.pid) &&
          row.pid > 0 &&
          Number.isFinite(Date.parse(row.kernelBirthUtc)) &&
          Object.hasOwn(row, 'resolvedImagePath') &&
          (row.resolvedImagePath === null ||
            (typeof row.resolvedImagePath === 'string' &&
              path.isAbsolute(row.resolvedImagePath))) &&
          row.currentAbsent === true,
      ) &&
      new Set(closure.observedExactIdentities.map((row) => `${row.pid}/${row.kernelBirthUtc}`))
        .size === closure.observedExactIdentities.length,
    'Owner exact-birth child closure incomplete',
  );

  const hub = capture.captures.find(
    (row) => row.release === packet.release && row.namespace === packet.namespace,
  );
  const manifest = resources(readPin(hub.pins.manifest)).map(([, body]) => body);
  const ingress = manifest.filter(
    (body) => body.kind === 'Ingress' && body.metadata.name === 'keycloak-admin-tailscale',
  );
  assert(
    ingress.length === 1 && /^[a-z0-9.-]+\.ts\.net$/.test(ingress[0].spec?.rules?.[0]?.host),
    'Exact fresh private admin ingress missing',
  );
  const bindings = manifest
    .filter((body) => body.kind === 'SecretProviderClass')
    .flatMap((body) => yaml.load(body.spec.parameters.secrets) || []);
  assert(
    admission.credentialSource?.kind === 'native-staging-secret-manager-bindings',
    'Existing private master-admin credential bridge required',
  );
  for (const [key, field] of [
    ['KEYCLOAK_ADMIN', 'usernameResource'],
    ['KEYCLOAK_ADMIN_PASSWORD', 'passwordResource'],
  ]) {
    const names = [
      ...new Set(bindings.filter((row) => row.path === key).map((row) => row.resourceName)),
    ];
    assert(
      names.length === 1 &&
        /^projects\/veyviz-staging\/secrets\/veyviz-staging-premium-cell-[A-Za-z0-9_-]+\/versions\/latest$/.test(
          names[0],
        ) &&
        admission.credentialSource[field] === names[0],
      'Owner credential source differs from pinned native secret binding',
    );
  }
  // The native reader traverses the captured YAML order; resource comparison sorting must not reorder its GETs.
  const hooks = yaml
    .loadAll(readPin(hub.pins.hooks), undefined, { schema: yaml.JSON_SCHEMA })
    .filter(Boolean);
  const names = retiredBootstrapKeys
    .filter((key) => key.startsWith('batch/v1/Job/'))
    .map((key) => key.split('/').at(-1));
  const jobs = hooks.filter((body) => body.kind === 'Job' && names.includes(body.metadata.name));
  assert(
    jobs.length === 4 && new Set(jobs.map((job) => job.metadata.name)).size === 4,
    'Exact four captured bootstrap owner plans required',
  );
  const plans = jobs.map((job) => {
    const containers = job.spec?.template?.spec?.containers;
    assert(
      containers?.length === 1 && Array.isArray(containers[0].env),
      'Owner plan container configuration missing',
    );
    const entries = containers[0].env.filter((row) => typeof row.value === 'string');
    assert(
      new Set(entries.map((row) => row.name)).size === entries.length,
      'Ambiguous plain owner environment',
    );
    const env = Object.fromEntries(entries.map((row) => [row.name, row.value]));
    const users = [
      { name: env.KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME, role: 'admin' },
      { name: env.KEYCLOAK_BOOTSTRAP_VIEWER_USERNAME, role: 'viewer' },
      ...String(env.KEYCLOAK_BOOTSTRAP_SHARED_VIEWER_USERNAMES || '')
        .split(',')
        .filter(Boolean)
        .map((name) => ({ name, role: 'viewer' })),
    ];
    if (env.KEYCLOAK_BOOTSTRAP_LNPR_DENIED_USERNAME)
      users.push({ name: env.KEYCLOAK_BOOTSTRAP_LNPR_DENIED_USERNAME, role: 'viewer' });
    assert(
      initializedRealms.includes(env.KEYCLOAK_REALM) &&
        users.length <= 6 &&
        users.every(
          (user) =>
            typeof user.name === 'string' && user.name.length > 0 && user.name.length <= 256,
        ),
      'Exact configured owner identities missing',
    );
    return { realm: env.KEYCLOAK_REALM, users, mobile: env.MOBILE_API_V1_ENABLED === 'true' };
  });
  requireEqual(
    plans.map((plan) => plan.realm).sort(),
    initializedRealms,
    'Captured owner realm graph changed',
  );
  assert(
    Number.isInteger(result.gets) &&
      result.gets > 0 &&
      result.gets <= 96 &&
      Array.isArray(result.readOnlyGets) &&
      result.gets === result.readOnlyGets.length,
    'Complete bounded native GET receipt sequence missing',
  );
  let ordinal = 0;
  const bodyPaths = new Set(),
    summaries = [];
  const get = (route) => {
    const record = result.readOnlyGets[ordinal++];
    assert(
      record?.ordinal === ordinal &&
        record.status === 200 &&
        record.pathHash === hash('/keycloak/admin/' + route),
      'Native GET ordinal/status/exact path differs from configured graph',
    );
    const file = path.resolve(record.body?.path || ''),
      directory = path.resolve(admission.privateDirectory);
    assert(
      path.dirname(file).toLowerCase() === directory.toLowerCase() &&
        path.basename(file) === initializedAuthBodyName(custody.reader.sha256, ordinal) &&
        !bodyPaths.has(file.toLowerCase()),
      'Raw GET pin must identify exact private native response',
    );
    bodyPaths.add(file.toLowerCase());
    assert(
      fs.lstatSync(file).isFile() &&
        !fs.lstatSync(file).isSymbolicLink() &&
        path.dirname(fs.realpathSync(file)).toLowerCase() ===
          fs.realpathSync(directory).toLowerCase(),
      'Private raw GET response reparse drift refused',
    );
    assert(
      Number.isInteger(record.body.bytes) &&
        record.body.bytes > 0 &&
        record.body.bytes <= 262144 &&
        fs.statSync(file).size === record.body.bytes,
      'Private raw GET body bound changed',
    );
    return parsePinJSON(record.body);
  };
  for (const plan of plans) {
    const prefix = 'realms/' + encodeURIComponent(plan.realm),
      realm = get(prefix);
    assert(
      realm.realm === plan.realm && realm.enabled === true,
      'Configured realm missing or disabled in raw GET',
    );
    const row = { realm: plan.realm, enabled: true, clients: [], roles: [], configuredUsers: 0 };
    for (const id of [
      'hub-api',
      'hub-bridge',
      'hub-web',
      ...(plan.mobile ? ['hub-mobile'] : []),
      'hub-e2e',
      'hub-mobile-native-direct',
    ]) {
      const clients = get(prefix + '/clients?' + new URLSearchParams({ clientId: id }));
      assert(
        Array.isArray(clients) &&
          clients.length === 1 &&
          clients[0].clientId === id &&
          clients[0].enabled === true,
        'Exact configured client missing/ambiguous/disabled in raw GET',
      );
      row.clients.push({ clientId: id, present: true, enabled: true });
    }
    for (const id of ['admin', 'viewer']) {
      assert(get(prefix + '/roles/' + id).name === id, 'Configured realm role missing in raw GET');
      row.roles.push({ name: id, present: true });
    }
    for (const user of plan.users) {
      let list = get(
        prefix + '/users?' + new URLSearchParams({ username: user.name, exact: 'true', max: '2' }),
      );
      assert(Array.isArray(list) && list.length <= 1, 'Ambiguous configured username in raw GET');
      if (!list.length) {
        const email = user.name.includes('@') ? user.name : user.name + '@veyviz.com';
        list = get(prefix + '/users?' + new URLSearchParams({ email, exact: 'true', max: '2' }));
        assert(
          Array.isArray(list) && list.length === 1 && list[0].email === email,
          'Configured email fallback missing/ambiguous in raw GET',
        );
      } else assert(list[0].username === user.name, 'Configured username differs in raw GET');
      assert(
        list[0].enabled === true && /^[A-Za-z0-9-]{1,128}$/.test(list[0].id),
        'Configured user disabled or invalid in raw GET',
      );
      const roles = get(
        prefix + '/users/' + encodeURIComponent(list[0].id) + '/role-mappings/realm',
      );
      assert(
        Array.isArray(roles) && roles.some((role) => role.name === user.role),
        'Configured user realm membership missing in raw GET',
      );
      row.configuredUsers++;
    }
    summaries.push(row);
  }
  assert(ordinal === result.gets, 'Unexpected extra native GET outside exact configured graph');
  requireEqual(result.realms, summaries, 'Projected owner summary differs from original GET graph');
  return { configuredStatePresent: true, accepted: false, humanCredentialsValidated: false };
}
export const selectionControlFiles = [
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  'tools/deploy/assert-reviewed-runtime-custody.mjs',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',
  'tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs',
];
const imageRef = (value) => `${value.repository}@${value.digest}`;
export const preservedPublicFields = [
  'cleanInstall.enabled',
  'keycloakBootstrap.enabled',
  'tenantClientReconcile.enabled',
  'runtimeFeatures.dashboardStatsStream',
  'runtimeFeatures.topologyAlerts',
  'runtimeFeatures.deviceForensicsValidation',
  'runtimeFeatures.forensicsAiInbox',
  'runtimeFeatures.facadeIam',
  'runtimeFeatures.tenancyNativeCredential',
].sort();
const publicLeaves = (value, prefix = '') =>
  Object.entries(value).flatMap(([key, item]) => {
    const name = prefix ? `${prefix}.${key}` : key;
    return item && typeof item === 'object' && !Array.isArray(item)
      ? publicLeaves(item, name)
      : [[name, item]];
  });
const getField = (value, name) => name.split('.').reduce((item, key) => item?.[key], value);
export const retiredBootstrapKeys = [
  'batch/v1/Job//keycloak-prod-bootstrap',
  'batch/v1/Job//keycloak-prod-bootstrap-bhive-workspace',
  'batch/v1/Job//keycloak-prod-bootstrap-pukalakkatt-builders',
  'batch/v1/Job//keycloak-prod-bootstrap-sparemate',
  'v1/ConfigMap//keycloak-prod-bootstrap-script',
  'v1/ServiceAccount//keycloak-bootstrap-sparemate',
  'secrets-store.csi.x-k8s.io/v1/SecretProviderClass//keycloak-bootstrap-sparemate-credentials',
].sort();

export function assertBootstrapRetirement(packet) {
  const admission = packet.selectedImages.bootstrapRetirement;
  assert(
    admission?.schema === 1 &&
      admission.kind === 'reviewed-keycloak-bootstrap-seven-retirement' &&
      admission.rootReviewed === true &&
      Date.parse(admission.expiresAt) > Date.now(),
    'Typed seven-resource bootstrap retirement is not admitted',
  );
  requireEqual(
    canonical(admission.baseline),
    canonical({
      values: packet.hub.values,
      manifest: packet.hub.manifest,
      hooks: packet.hub.hooks,
    }),
    'Typed bootstrap retirement baseline changed',
  );
  const baseline = reviewedBaselineCopies(packet);
  assert(
    baseline.total === 305 && baseline.identities === 304,
    'Typed bootstrap retirement requires exact reviewed305 baseline',
  );
  const rows = resources(readPin(packet.hub.manifest) + '\n---\n' + readPin(packet.hub.hooks));
  const records = retiredBootstrapKeys.map((key) => {
    const bodies = rows
      .filter(([name]) => name === key)
      .map(([, body]) => hash(JSON.stringify(body)))
      .sort();
    assert(bodies.length === 1, 'Typed retired resource missing or duplicated');
    return { key, copies: bodies.length, bodySHA256: bodies };
  });
  requireEqual(
    canonical(admission.retirements),
    canonical(records),
    'Only exact seven pinned bootstrap bodies may retire',
  );
  const observation = JSON.parse(readPin(admission.nativeObservation));
  assert(
    observation.kind === 'fresh-helm-auth-hook-retirement-observation-v1' &&
      observation.completed === true &&
      observation.leaseReleased === true &&
      Array.isArray(observation.remainingOwnedChildren) &&
      observation.remainingOwnedChildren.length === 0,
    'Fresh native retirement observation/independent closure missing',
  );
  assert(
    observation.project === packet.project &&
      observation.namespace === packet.namespace &&
      observation.cluster === 'veyviz-staging-gke-asia-south1' &&
      observation.context === 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1' &&
      observation.mutations === 0 &&
      observation.masterLogins === 0 &&
      observation.humanLoginFlows === 0,
    'Native retirement observation target/effect custody changed',
  );
  assert(
    Date.parse(observation.atUtc) > Date.now() - 15 * 60 * 1000 &&
      Date.parse(observation.atUtc) <= Date.now() &&
      Date.parse(observation.finishedUtc) >= Date.parse(observation.atUtc) &&
      Date.parse(observation.finishedUtc) <= Date.now(),
    'Native retirement observation is stale',
  );
  assert(
    Array.isArray(observation.commands) &&
      observation.commands.length > 0 &&
      observation.commands.every(
        (row) => row.exitCode === 0 && row.pid && row.birthUtc && row.independentlyAbsent === true,
      ),
    'Native retirement capture command custody missing',
  );
  for (const [release, scope] of [
    [packet.release, packet.hub],
    ['tailscale-operator', packet.tailscale],
  ]) {
    const captures = observation.captures.filter((row) => row.release === release);
    assert(
      captures.length === 1 &&
        captures[0].revision === scope.revision &&
        captures[0].namespace === (release === packet.release ? packet.namespace : 'tailscale'),
      'Native retirement release revision changed',
    );
    for (const kind of ['values', 'manifest', 'hooks'])
      requireEqual(
        canonical(captures[0].pins[kind]),
        canonical(scope[kind]),
        'Native retirement captures differ from fresh custody',
      );
    const history = JSON.parse(readPin(captures[0].pins.history));
    const endHistory = readPin(captures[0].pins.endHistory);
    assert(
      captures[0].pins.endHistory.sha256 === captures[0].pins.history.sha256 &&
        endHistory === readPin(captures[0].pins.history),
      'Native retirement Helm history changed during capture',
    );
    assert(Array.isArray(history) && history.length > 0, 'Complete native Helm history required');
    const latest = [...history].sort((a, b) => Number(a.revision) - Number(b.revision)).at(-1);
    assert(
      Number(latest.revision) === scope.revision && latest.status === 'deployed',
      'Native retirement latest Helm revision is not deployed',
    );
    const status = JSON.parse(readPin(captures[0].pins.status));
    assert(
      status.name === release &&
        status.namespace === captures[0].namespace &&
        status.version === scope.revision &&
        status.info?.status === 'deployed',
      'Native retirement Helm status/revision differs from pinned custody',
    );
  }
  const lists = Object.fromEntries(
    ['jobs', 'pods', 'workloads'].map((kind) => [
      kind,
      JSON.parse(readPin(observation.native[kind])),
    ]),
  );
  const kinds = {
    jobs: ['Job'],
    pods: ['Pod'],
    workloads: ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'CronJob'],
  };
  const retiredNames = retiredBootstrapKeys.map((key) => key.split('/').at(-1));
  const jobNames = retiredBootstrapKeys
    .filter((key) => key.startsWith('batch/v1/Job/'))
    .map((key) => key.split('/').at(-1));
  const references = (value) =>
    typeof value === 'string'
      ? retiredNames.some((name) => value.includes(name))
      : value && typeof value === 'object'
        ? Object.values(value).some(references)
        : false;
  for (const [kind, list] of Object.entries(lists)) {
    assert(
      list.apiVersion &&
        ['List', ...(kind === 'jobs' ? ['JobList'] : kind === 'pods' ? ['PodList'] : [])].includes(
          list.kind,
        ) &&
        list.metadata &&
        Array.isArray(list.items),
      'Complete native Kubernetes list required',
    );
    for (const item of list.items) {
      const version = ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet'].includes(item.kind)
        ? 'apps/v1'
        : ['Job', 'CronJob'].includes(item.kind)
          ? 'batch/v1'
          : 'v1';
      assert(
        kinds[kind].includes(item.kind) &&
          item.apiVersion === version &&
          item.metadata?.namespace === packet.namespace &&
          /^[a-f0-9-]{36}$/.test(item.metadata.uid) &&
          item.metadata.name,
        'Native retirement item kind/UID/namespace invalid',
      );
      assert(
        !(kind === 'jobs' && jobNames.includes(item.metadata.name)),
        'Retired bootstrap Job still exists; execution/cleanup admission missing',
      );
      assert(
        !(
          kind === 'pods' &&
          (jobNames.some((name) => item.metadata.name.startsWith(name + '-')) ||
            item.metadata.ownerReferences?.some((owner) => jobNames.includes(owner.name)))
        ),
        'Retired bootstrap pod still exists; lane held',
      );
      assert(
        !references(item.spec),
        'Non-retired live workload/job/pod depends on retired bootstrap resource',
      );
    }
  }
  assertInitializedAuthObservation(packet, observation);
  return retiredBootstrapKeys;
}

export function selectedPreservationValues(packet) {
  const admission = packet.selectedImages.preservation;
  assert(
    admission?.kind === 'exact-live-public-configuration' && admission.rootReviewed === true,
    'Exact public configuration preservation review required',
  );
  requireEqual(admission.baselineValues, packet.hub.values, 'Public preservation baseline changed');
  requireEqual(
    admission.fields,
    preservedPublicFields,
    'Only nine public boolean fields may override generated inputs',
  );
  const values = JSON.parse(readPin(admission.values));
  const leaves = publicLeaves(values).sort(([a], [b]) => a.localeCompare(b));
  requireEqual(
    leaves.map(([name]) => name),
    preservedPublicFields,
    'Public preservation fields missing or unapproved',
  );
  assert(
    leaves.every(([, value]) => typeof value === 'boolean'),
    'Public preservation may contain boolean controls only',
  );
  const baseline = JSON.parse(readPin(packet.hub.values));
  for (const [name, value] of leaves) {
    const prior = getField(baseline, name);
    if (
      name === 'keycloakBootstrap.enabled' &&
      prior === true &&
      value === false &&
      packet.selectedImages.bootstrapRetirement
    )
      assertBootstrapRetirement(packet);
    else if (prior !== undefined)
      assert(prior === value, 'Public preservation differs from explicit live value');
    else if (name === 'tenantClientReconcile.enabled')
      assert(value === false, 'Absent live reconciliation must remain disabled');
    else assert(name.startsWith('runtimeFeatures.'), 'Live bootstrap control missing; lane held');
  }
  if (packet.selectedImages.bootstrapRetirement)
    assert(
      values.cleanInstall.enabled === true &&
        values.keycloakBootstrap.enabled === false &&
        values.tenantClientReconcile.enabled === false,
      'Typed retirement permits bootstrap suppression only; clean-install/reconciliation changed',
    );
  const keycloak = resources(readPin(packet.hub.manifest));
  const maps = keycloak.filter(
    ([, body]) => body.kind === 'ConfigMap' && body.metadata.name === 'keycloak-config',
  );
  const deployments = keycloak.filter(
    ([, body]) => body.kind === 'Deployment' && body.metadata.name === 'keycloak',
  );
  assert(
    maps.length === 1 && deployments.length === 1,
    'Exact live Keycloak ConfigMap/Deployment required',
  );
  const config = maps[0][1],
    deployment = deployments[0][1];
  requireEqual(
    canonical(admission.keycloakResources),
    canonical({
      configMapSHA256: hash(JSON.stringify(config)),
      deploymentSHA256: hash(JSON.stringify(deployment)),
    }),
    'Reviewed live Keycloak body pins changed',
  );
  const pool = {};
  for (const key of ['KC_DB_POOL_INITIAL_SIZE', 'KC_DB_POOL_MAX_SIZE', 'KC_DB_POOL_MIN_SIZE']) {
    if (Object.hasOwn(config.data, key)) {
      assert(
        typeof config.data[key] === 'string' && /^[0-9]+$/.test(config.data[key]),
        'Live Keycloak pool value must be a decimal string',
      );
      pool[key] = config.data[key];
    }
  }
  const checksum =
    deployment.spec.template.metadata.annotations['checksum.veyviz.com/configmap-keycloak-config'];
  assert(/^sha256:[a-f0-9]{64}$/.test(checksum), 'Exact live Keycloak config checksum required');
  values.reviewedKeycloakRuntime = { enabled: true, pool, checksum };
  return values;
}

export function reviewedBaselineCopies(packet, text) {
  const manifest = readPin(packet.hub.manifest),
    hooks = readPin(packet.hub.hooks);
  const combined = manifest + '\n---\n' + hooks;
  const rows = resources(combined),
    admission = packet.selectedImages.baselineCopies;
  const actual = {
    manifest: resources(manifest).length,
    hooks: resources(hooks).length,
    total: rows.length,
    identities: new Set(rows.map(([key]) => key)).size,
    resourcesSHA256: resourceHash(combined),
  };
  requireEqual(
    canonical(admission),
    canonical(actual),
    'Pinned complete live resource counts/bodies changed',
  );
  if (text !== undefined)
    assert(
      resourceHash(text) === actual.resourcesSHA256,
      'Comparison baseline differs from pinned live manifest/hooks',
    );
  return actual;
}
const records38 = (records) => {
  assert(Array.isArray(records) && records.length === 38, 'Complete signed38 records required');
  assert(new Set(records.map((r) => r.key)).size === 38, 'Unique signed38 records required');
  for (const record of records)
    assert(/@sha256:[a-f0-9]{64}$/.test(record.imageRef), 'Immutable effective image required');
  return new Map(records.map((r) => [r.key, r]));
};

export const operationsAdditionEntry = {
  enabled: true,
  enabledSiteIds: ['stg133-20261010-r01-a1', 'stg133-20261010-r01-a2'],
  identityEnabled: false,
  reportsEnabled: true,
};
const operationsConfigNames = [
  'analytics-service-config',
  'api-gateway-core-config',
  'operations-ledger-config',
];
const operationsDeployments = [
  'analytics-service',
  'api-gateway-core',
  'operations-ledger-service',
];

export function assertOperationsBootstrapAddition(packet) {
  const addition = packet.selectedImages.operationsBootstrapAddition;
  assert(
    packet.selectedImages.gatewayComponentReuse &&
      addition?.kind === 'gated-community-operations-bootstrap-addition-v1' &&
      addition.rootReviewed === true &&
      addition.tenantId === 'gated-community',
    'Exact Gated operations bootstrap addition required',
  );
  requireEqual(
    addition.entry,
    operationsAdditionEntry,
    'Operations addition sites or feature semantics changed',
  );
  const live = parsePinJSON(packet.hub.values);
  assert(
    !Object.keys(live.operationsLedger?.tenantConfigOverrides ?? {}).length,
    'Operations addition requires an unchanged catalog with no prior override',
  );
  const rows = resources(readPin(packet.hub.manifest));
  const configs = operationsConfigNames.map((name) => {
    const found = rows.filter(
      ([, body]) => body.kind === 'ConfigMap' && body.metadata.name === name,
    );
    assert(found.length === 1, 'Operations addition exact three current ConfigMaps required');
    return found[0][1];
  });
  const before = JSON.parse(configs[0].data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON);
  requireEqual(
    Object.keys(before).sort(),
    [...initializedRealms].sort(),
    'Operations four held catalog entries changed',
  );
  for (const config of configs)
    requireEqual(
      JSON.parse(config.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON),
      before,
      'Operations current three JSON bindings differ',
    );
  const opsConfig = configs[2];
  assert(
    opsConfig.data.OPERATIONS_LEDGER_BOOTSTRAP_ENABLED === 'true',
    'Operations held owner bootstrap must be enabled',
  );
  const review = parsePinJSON(addition.preimageReview);
  assert(
    review.kind === 'operations-ledger-cold-bootstrap-preimages-v1' &&
      review.rootReviewed === true &&
      review.completed === true &&
      review.mutations === 0 &&
      review.project === packet.project &&
      review.namespace === packet.namespace &&
      freshTime(review.atUtc) &&
      review.heldImageRef === imageRef(live.images['operations-ledger-service']) &&
      /^[a-f0-9]{40}$/.test(review.heldSourceCommit),
    'Fresh real Operations cold preimages for held image required',
  );
  readPin(review.reader);
  const collector = parsePinJSON(review.originalCollectorReceipt);
  assert(
    collector.kind === 'operations-ledger-cold-bootstrap-preimages-v1' &&
      collector.rootReviewed === false &&
      collector.completed === true &&
      collector.structuralGuardPassed === true &&
      collector.stable === true &&
      collector.gatedCommunityAbsent === true &&
      collector.metadataOnlyForExistingTenants === true &&
      collector.mutations === 0 &&
      collector.ownerWrites === 0 &&
      collector.indexInitialization === false &&
      collector.project === packet.project &&
      collector.namespace === packet.namespace &&
      collector.heldImageRef === review.heldImageRef &&
      collector.heldSourceCommit === review.heldSourceCommit &&
      collector.collection === 'operations_ledger_settings' &&
      collector.database === 'veyviz_operations_ledger' &&
      freshTime(collector.atUtc) &&
      freshTime(collector.freshatUtc),
    'Original closed Operations collector receipt required',
  );
  requireEqual(
    collector.queriedTenants,
    [...initializedRealms, 'gated-community'].sort(),
    'Operations exact five-tenant query changed',
  );
  requireEqual(
    collector.observedTenants,
    initializedRealms,
    'Operations exact four observed tenants changed',
  );
  requireEqual(
    collector.readOperations,
    ['find-exact-five-tenants-limit6-majority', 'find-exact-five-tenants-limit6-majority'],
    'Operations native owner reads changed',
  );
  assert(
    Array.isArray(collector.independentReads) &&
      collector.independentReads.length === 2 &&
      collector.independentReads.every(
        (row) =>
          row.clientClosed === true &&
          freshTime(row.atUtc) &&
          row.sha256 === collector.rowsPin.sha256 &&
          row.bytes === collector.rowsPin.bytes,
      ),
    'Two stable independently closed Operations reads required',
  );
  requireEqual(collector.readerPin, review.reader, 'Original Operations reader binding changed');
  assert(
    collector.readerPin.sha256 ===
      '5e5657a6499267da0bb4fdc341ccd07f4f5d174f3f95596d8bdca6820ebca483',
    'Reviewed exact Operations collector source required',
  );
  requireEqual(collector.rowsPin, review.rows, 'Original Operations rows binding changed');
  requireEqual(
    Object.values(collector.originalsPins ?? {}),
    review.originals,
    'Original Operations native inputs changed',
  );
  for (const name of ['readerPin', 'dependencyPin', 'rowsPin']) readPin(collector[name]);
  assert(
    collector.sourcePins &&
      Object.keys(collector.sourcePins).length >= 5 &&
      Object.values(collector.sourcePins).every((value) => /^[a-f0-9]{64}$/.test(value)),
    'Original Operations owner source pins missing',
  );
  assert(
    Array.isArray(review.originals) && review.originals.length > 0,
    'Operations native cold-read originals required',
  );
  for (const pin of review.originals) readPin(pin);
  const preimages = parsePinJSON(review.rows);
  assert(
    Array.isArray(preimages) &&
      preimages.length === 4 &&
      new Set(preimages.map((row) => row.tenantId)).size === 4,
    'Operations existing four rows and absent new Gated settings required',
  );
  const root = path.resolve(packet.chart.path, '../../..');
  const schema = fs.readFileSync(
    path.join(root, 'libs/shared/src/domain/operations-ledger.ts'),
    'utf8',
  );
  const packsBlock = schema.match(
    /export const OperationsRulePackIdSchema = z\.enum\(\[([^\]]+)\]\)/,
  );
  assert(packsBlock, 'Operations held fallback rule pack contract missing');
  const defaultPacks = [...packsBlock[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  const semanticFields = [
    'enabled',
    'enabledSiteIds',
    'rulePacks',
    'identityEnabled',
    'reportsEnabled',
  ];
  for (const tenantId of initializedRealms) {
    const entry = before[tenantId],
      actual = preimages.find((row) => row.tenantId === tenantId);
    assert(actual, 'Operations cold preimage tenant missing');
    const expected = {
      enabled: entry.enabled ?? true,
      enabledSiteIds: entry.enabledSiteIds ?? [],
      rulePacks: entry.rulePacks ?? defaultPacks,
      identityEnabled: entry.identityEnabled ?? false,
      reportsEnabled: entry.reportsEnabled ?? true,
    };
    requireEqual(
      Object.fromEntries(semanticFields.map((name) => [name, actual[name]])),
      expected,
      'Operations existing tenant would suffer an unadmitted semantic bootstrap rewrite',
    );
  }
  requireEqual(
    addition.bootstrapEffects,
    {
      existingTenantIds: [...initializedRealms],
      existingSemanticFields: 'unchanged-by-proved-preimages',
      updatedFields: ['updatedAt', 'updatedBy'],
      addedTenantId: 'gated-community',
      addedSemanticFields: semanticFields,
      updatedBy: opsConfig.data.OPERATIONS_LEDGER_UPDATED_BY || 'helm-bootstrap',
    },
    'Operations bootstrap effect accounting changed',
  );
  const next = { ...before, 'gated-community': operationsAdditionEntry };
  const configJSON = JSON.stringify(canonical(next));
  return {
    ...addition,
    configJSON,
    checksum: 'sha256:' + hash(configJSON),
    heldSourceCommit: review.heldSourceCommit,
  };
}

export function assertGatewayFollowupBaseline(
  packet,
  component = packet.selectedImages.gatewayComponentReuse,
) {
  const selection = packet.selectedImages;
  const rowsForHomeBaseline=packet=>resources(readPin(packet.hub.manifest)+'\n---\n'+readPin(packet.hub.hooks));
  assert(
    component &&
      selection.unsignedIteration &&
      !selection.bootstrapRetirement &&
      !selection.reportsComponentReuse,
    'Gateway follow-up refuses bootstrap retirement and Reports authority',
  );
  const observation = parsePinJSON(component.baselineObservation);
  const closure = parsePinJSON(component.independentClosure);
  assert(
    observation.kind === 'fresh-helm-auth-hook-retirement-observation-v1' &&
      observation.completed === true &&
      observation.leaseReleased === true &&
      Array.isArray(observation.remainingOwnedChildren) &&
      !observation.remainingOwnedChildren.length &&
      observation.project === packet.project &&
      observation.namespace === packet.namespace &&
      observation.cluster === packet.cluster &&
      observation.context === 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1' &&
      observation.mutations === 0 &&
      observation.masterLogins === 0 &&
      observation.humanLoginFlows === 0 &&
      freshTime(observation.atUtc) &&
      freshTime(observation.finishedUtc) &&
      Date.parse(observation.finishedUtc) >= Date.parse(observation.atUtc),
    'Gateway complete fresh post-initial metadata observation required',
  );
  assert(
    closure.kind === 'independent-auth-hook-readonly-child-closure' &&
      closure.originalChildrenAbsent === true &&
      closure.mutexIndependentlyUnheld === true &&
      closure.mutations === 0 &&
      freshTime(closure.checkedAtUtc) &&
      Date.parse(closure.checkedAtUtc) >= Date.parse(observation.finishedUtc),
    'Gateway independent metadata process handback required',
  );
  requireEqual(
    closure.source,
    component.baselineObservation,
    'Gateway independent capture binding changed',
  );
  assert(
    Array.isArray(observation.commands) &&
      observation.commands.length === 16 &&
      observation.commands.every(
        (row) => row.exitCode === 0 && row.pid && row.birthUtc && row.independentlyAbsent === true,
      ),
    'Gateway complete finite native read inventory required',
  );
  for (const [release, scope, namespace] of [
    [packet.release, packet.hub, packet.namespace],
    ['tailscale-operator', packet.tailscale, 'tailscale'],
  ]) {
    const captures = observation.captures.filter((row) => row.release === release);
    assert(
      captures.length === 1 &&
        captures[0].revision === scope.revision &&
        captures[0].namespace === namespace,
      'Gateway captured release identity changed',
    );
    const capture = captures[0];
    for (const name of ['values', 'manifest', 'hooks'])
      requireEqual(
        capture.pins[name],
        scope[name],
        'Gateway complete original release pin changed',
      );
    const history = parsePinJSON(capture.pins.history),
      status = parsePinJSON(capture.pins.status);
    readPin(capture.pins.endHistory);
    assert(
      capture.pins.history.sha256 === capture.pins.endHistory.sha256 &&
        Array.isArray(history) &&
        history.length,
      'Gateway capture history changed during observation',
    );
    const latest = [...history].sort((a, b) => Number(a.revision) - Number(b.revision)).at(-1);
    assert(
      Number(latest.revision) === scope.revision &&
        latest.status === 'deployed' &&
        status.name === release &&
        status.namespace === namespace &&
        status.version === scope.revision &&
        status.info?.status === 'deployed',
      'Gateway complete deployed baseline required',
    );
  }
  const baseline = reviewedBaselineCopies(packet);
  assert(
    packet.selectedImages.homeComponentReuse
      ? packet.hub.revision>=163 && baseline.total===rowsForHomeBaseline(packet).length && baseline.identities===new Set(rowsForHomeBaseline(packet).map(([key])=>key)).size
      : packet.hub.revision >= 142 && baseline.total === 298 && baseline.identities === 297,
    'Gateway post-initial 298-copy baseline required',
  );
  const rows = resources(readPin(packet.hub.manifest) + '\n---\n' + readPin(packet.hub.hooks));
  assert(
    !rows.some(([key]) => retiredBootstrapKeys.includes(key)),
    'Gateway baseline still contains bootstrap retirement resources',
  );
  const hookJobs = rows
    .filter(
      ([, body]) =>
        body.kind === 'Job' &&
        body.metadata.annotations?.['helm.sh/hook']
          ?.split(',')
          .some((event) => ['pre-upgrade', 'post-upgrade'].includes(event)),
    )
    .map(([key, body]) => ({ key, bodySHA256: hash(JSON.stringify(body)) }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.bodySHA256.localeCompare(b.bodySHA256));
  const accounting = component.hookExecution;
  assert(
    accounting?.kind === 'unchanged-hook-jobs-will-execute-v1' &&
      accounting.rootReviewed === true &&
      hookJobs.length > 0,
    'Gateway unchanged hook executions must be explicitly admitted',
  );
  requireEqual(accounting.hooks, packet.hub.hooks, 'Gateway hook original pin changed');
  requireEqual(
    accounting.jobs,
    hookJobs,
    'Gateway full unchanged hook execution inventory changed',
  );
  const mergeSelection = parsePinJSON(component.mergeSelection);
  const snapshot = parsePinJSON(mergeSelection.liveSnapshot);
  const workloadList = parsePinJSON(observation.native.workloads);
  assert(Array.isArray(workloadList.items), 'Gateway complete native workload list required');
  const workloads = workloadList.items
    .filter((body) => ['Deployment', 'StatefulSet', 'DaemonSet', 'CronJob'].includes(body.kind))
    .map((body) => {
      const spec = body.spec?.template?.spec ?? body.spec?.jobTemplate?.spec?.template?.spec;
      return {
        name: body.metadata.name,
        kind: body.kind,
        uid: body.metadata.uid,
        containers: [...(spec?.containers ?? []), ...(spec?.initContainers ?? [])].map(
          ({ name, image }) => ({ name, image }),
        ),
      };
    })
    .filter((row) => row.containers.length)
    .sort((a, b) => (a.kind + '/' + a.name).localeCompare(b.kind + '/' + b.name));
  requireEqual(
    snapshot,
    {
      capturedUtc: observation.atUtc,
      namespace: packet.namespace,
      context: observation.context,
      helm: { revision: packet.hub.revision, status: 'deployed' },
      workloads,
    },
    'Gateway merge snapshot differs from complete native capture',
  );
  return { baseline, hookJobs, hookEffectsQualified: false };
}

export function assertGatewayHookRuns(packet, status) {
  const component = packet.selectedImages.homeComponentReuse ?? packet.selectedImages.identityComponentReuse ?? packet.selectedImages.gatewayComponentReuse;
  const observation = parsePinJSON(component.baselineObservation);
  assert(Array.isArray(status.hooks), 'Gateway actual Helm hook execution readback required');
  for (const admitted of component.hookExecution.jobs) {
    const name = admitted.key.split('/').at(-1);
    const hooks = status.hooks.filter((hook) => hook.kind === 'Job' && hook.name === name);
    assert(hooks.length === 1, 'Gateway executed hook identity missing or duplicated');
    const hook = hooks[0],
      bodies = resources(hook.manifest);
    assert(
      bodies.length === 1 &&
        bodies[0][0] === admitted.key &&
        hash(JSON.stringify(bodies[0][1])) === admitted.bodySHA256 &&
        hook.last_run?.phase === 'Succeeded' &&
        Date.parse(hook.last_run.started_at) >= Date.parse(observation.finishedUtc) &&
        Date.parse(hook.last_run.completed_at) >= Date.parse(hook.last_run.started_at) &&
        Date.parse(hook.last_run.completed_at) <= Date.now(),
      'Gateway unchanged hook body must have actual successful current execution',
    );
  }
  return { completed: true, jobs: component.hookExecution.jobs.map(({ key }) => key) };
}

export function checkSelectedCustody(packet) {
  const selection = packet.selectedImages;
  const dashboard = selection?.dashboardRuntimeActivation;
  const currentApplication = selection?.currentApplicationImageReuse;
  const ordinary = selection?.ordinaryComponentReuse;
  const identity = selection?.identityComponentReuse;
  const gateway = selection?.gatewayComponentReuse;
  const owner = selection?.topologyAnalyticsComponentReuse;
  const reportsHold = selection?.reportsContainmentHold;
  const home = selection?.homeComponentReuse;
  assert(
    selection?.schema === 1 &&
      selection.kind ===
        (currentApplication ? CURRENT_APPLICATION_KIND : dashboard ? DASHBOARD_ACTIVATION_KIND : home ? HOME_KIND : identity
          ? 'iam-tenancy-durable-native-runtime-follow-up'
          : ordinary
          ? ORDINARY_KIND
          : owner
          ? 'topology-analytics-measurement-v2-runtime-follow-up'
          : gateway
            ? selection.operationsBootstrapAddition
              ? 'gateway-binary-operations-runtime-follow-up'
              : 'gateway-binary-runtime-follow-up'
            : reportsHold
              ? 'alerts-watchlist-gateway-held-reports-runtime-selection'
              : 'alerts-watchlist-runtime-selection'),
    'Exact selected-image custody required',
  );
  assert(
    selection.rootReviewed === true && Date.parse(selection.expiresAt) > Date.now(),
    'Fresh selected-image root review required',
  );
  requireEqual(
    selection.selectedKeys,
    selectedKeysFor(packet),
    selection.unsignedIteration
      ? 'Unsigned selected Runtime service set changed'
      : 'Only Alerts and Watchlist may be selected',
  );
  assert(
    packet.preserveAdminRuntime === true && selection.sourceRevision === selectionSource,
    'Selected runtime requires preserved admin and image source400',
  );
  if (ordinary) {
    assertOrdinaryDescriptor(selection);
  }
  if (dashboard) assertDashboardActivationDescriptor(selection);
  if (currentApplication) currentApplicationNativeOrigins(selection, readPin);
  if(selection.reviewedSourceIntegration)assertReviewedReleaseSource(selection,gitReader(path.resolve(packet.chart.path,'../../..')));
  const component = selection.reportsComponentReuse;
  const build = home
    ? resolveHomeComponentBuild(selection,readPin,gitReader(path.resolve(packet.chart.path,'../../..')))
    : identity
    ? resolveIdentityComponentBuild(selection,readPin,gitReader(path.resolve(packet.chart.path,'../../..')))
    : owner
    ? resolveOwnerComponentBuild(
        selection,
        readPin,
        gitReader(path.resolve(packet.chart.path, '../../..')),
      ).build
    : gateway
      ? resolveGatewayComponentBuild(
          selection,
          readPin,
          gitReader(path.resolve(packet.chart.path, '../../..')),
        )
      : component
        ? resolveReportsComponentBuild(
            selection,
            readPin,
            EXPECTED_IMAGES,
            mergeFirstPartyBuildEvidence,
            gitReader(path.resolve(packet.chart.path, '../../..')),
          )
        : JSON.parse(readPin(selection.firstPartyBuild));
  if (!currentApplication && !dashboard && !home && !ordinary && !component && !gateway && !owner && !identity)
    assert(
      build.status === 'SUCCESS' &&
        build.projectId === 'veyviz-staging' &&
        build.source?.connectedRepository?.revision === selectionSource &&
        build.substitutions?._SOURCE_REVISION === selectionSource,
      'Actual selected native build/source required',
    );
  const control = selection.sourceControl;
  assert(
    control?.imageSourceCommit === selectionSource && /^[a-f0-9]{40}$/.test(control.executorCommit),
    'Exact image/executor source custody required',
  );
  requireEqual(
    control.allowedFiles,
    selection.reviewedSourceIntegration
      ? releaseIntegrationControlFiles
      : withReportsProfileControls(selection, identity ? identityControlFilesFor(selection) : owner || reportsHold
      ? ownerControlFiles
      : gateway
        ? gatewayControlFilesFor(selection)
        : component
          ? componentControlFiles
          : selectionControlFiles),
    'Selected control source allowlist changed',
  );
  if (selection.unsignedIteration) {
    const iteration = parsePinJSON(selection.unsignedIteration);
    assertUnsignedIteration(packet, iteration);
  } else {
    assert(
      Array.isArray(selection.retainedProofs) && selection.retainedProofs.length > 0,
      'Retained native image proofs missing; lane held',
    );
    for (const retained of selection.retainedProofs) {
      assert(
        /^[a-z0-9][a-z0-9-]{0,80}$/.test(retained.key) && /^[a-f0-9-]{36}$/.test(retained.jobId),
        'Retained signing job identity required',
      );
      readPin(retained.continuation);
      readPin(retained.request);
    }
  }
  const values = JSON.parse(readPin(packet.hub.values));
  assert(
    values.images && Object.keys(values.images).length === 38,
    'Fresh live38 image values required',
  );
  reviewedBaselineCopies(packet);
  if (dashboard) assertDashboardActivationPacket(packet, readPin, resourceHash);
  if (gateway) assertGatewayFollowupBaseline(packet);
  if (home) assertGatewayFollowupBaseline(packet, home);
  if (identity) assertGatewayFollowupBaseline(packet, identity);
  if (owner) assertGatewayFollowupBaseline(packet, owner);
  if (reportsHold)
    assertHeldReportsDescriptor(
      selection,
      readPin,
      gitReader(path.resolve(packet.chart.path, '../../..')),
    );
  if (selection.operationsBootstrapAddition) assertOperationsBootstrapAddition(packet);
  selectedPreservationValues(packet);
  if (selection.bootstrapRetirement) assertBootstrapRetirement(packet);
  if (!selection.unsignedIteration) assertHistoricalRenditions(packet);
  return selection;
}

export function unsignedNativeOrigins(iteration) {
  const retainedDescriptor = assertRetainedBaselineDescriptor(iteration, readPin);
  assert(
    Array.isArray(iteration.originSets) && iteration.originSets.length > 0,
    'Pinned native origin sets required',
  );
  const qualified = new Map();
  for (const set of iteration.originSets) {
    const inputs = Object.fromEntries(
      Object.entries(set.inputs).map(([name, pin]) => [name, parsePinJSON(pin)]),
    );
    requireEqual(
      Object.keys(inputs).sort(),
      ['externalBuild', 'externalEvidence', 'firstPartyBuild'],
      'Native origin input inventory changed',
    );
    const generated = buildImageSigningManifest(inputs);
    assert(generated.valid, 'Native origin manifest cannot be derived');
    records38(generated.records);
    const natives = set.nativeBuilds.map(parsePinJSON);
    assert(
      new Set(natives.map((build) => build.id)).size === natives.length,
      'Duplicate native origin job',
    );
    for (const record of generated.records) {
      const native = natives.find((build) => build.id === record.originBuildId);
      assert(
        native?.status === 'SUCCESS' &&
          native.projectId === 'veyviz-staging' &&
          !native.evidenceType &&
          !native.imageOrigins &&
          !native.sourceControlOnly,
        'Successful actual native build required',
      );
      const split = record.imageRef.lastIndexOf('@');
      const actual = native.results?.images?.filter(
        (image) => image.name.split(':')[0] === record.imageRef.slice(0, split),
      );
      assert(
        actual?.length === 1 && actual[0].digest === record.imageRef.slice(split + 1),
        'Native origin digest mismatch',
      );
      const retained = record.classification === 'first-party' ? qualifyRetainedOrigin(iteration, record, native, readPin, retainedDescriptor) : null;
      if (retained) {
        const prior = qualified.get(record.imageRef);
        if (prior) requireEqual(canonical(prior), canonical(retained), 'Conflicting retained native origin');
        qualified.set(record.imageRef, retained);
        continue;
      }
      const source = native.substitutions?._SOURCE_REVISION;
      assert(/^[a-f0-9]{40}$/.test(source), 'Actual native source revision required');
      if (record.classification === 'mirrored-support') {
        assert(!native.source, 'Mirror origin must use the actual no-source build');
        const pulls = native.steps?.filter((step) => step.id === 'pull-' + record.key);
        assert(pulls?.length === 1, 'Exact native mirror pull missing');
        requireEqual(
          pulls[0].args,
          ['pull', '--platform=linux/amd64', record.mirroredSource],
          'Native mirrored upstream changed',
        );
        const tags = native.steps?.filter((step) => step.id === 'tag-' + record.key);
        assert(
          tags?.length === 1 && native.images?.includes(actual[0].name),
          'Native mirror tag/push result missing',
        );
        requireEqual(
          tags[0].args,
          ['tag', record.mirroredSource, actual[0].name],
          'Native mirror destination changed',
        );
      } else {
        assert(
          native.source?.connectedRepository?.revision === source,
          'Actual native connected source required',
        );
        const config = native.substitutions?._RELEASE_CONFIG_DIGEST;
        assert(/^sha256:[a-f0-9]{64}$/.test(config), 'Native origin configuration required');
        assert(
          (record.sourceRevision || set.sourceRevision) === source &&
            (record.releaseConfigDigest || set.releaseConfigDigest) === config,
          'Native origin source/config mismatch',
        );
      }
      // Current owner follow-ups preserve the validated actual native origin, including legacy blank labels.
      const effective =
        iteration.topologyAnalyticsComponentReuse && record.classification !== 'mirrored-support'
          ? {
              ...record,
              sourceRevision: source,
              releaseConfigDigest: native.substitutions._RELEASE_CONFIG_DIGEST,
            }
          : record;
      const prior = qualified.get(record.imageRef);
      if (prior)
        requireEqual(
          canonical(prior),
          canonical(effective),
          'Conflicting native origin for same digest',
        );
      qualified.set(record.imageRef, effective);
    }
  }
  if (iteration.gatewayComponentReuse) qualifyGatewayNativeOrigin(iteration, qualified);
  if (iteration.homeComponentReuse) for(const record of homeNativeOrigins(iteration.homeComponentReuse,parsePinJSON(iteration.homeComponentReuse.nativeBuild),readPin)){
    assert(!qualified.has(record.imageRef),'Home requires genuinely new selected digests');qualified.set(record.imageRef,record);
  }
  if (iteration.identityComponentReuse) {
    for (const record of identityNativeOrigins(iteration.identityComponentReuse,
      parsePinJSON(iteration.identityComponentReuse.nativeBuild))) {
      assert(!qualified.has(record.imageRef), 'Identity follow-up requires new selected digests');
      qualified.set(record.imageRef, record);
    }
  }
  return qualified;
}

export function qualifyGatewayNativeOrigin(iteration, qualified) {
  const component = iteration.gatewayComponentReuse;
  assert(
    component?.kind === 'gateway-calibration-binary-component-reuse-v1' &&
      component.rootReviewed === true &&
      Date.parse(component.expiresAt) > Date.now() &&
      /^[a-f0-9]{40}$/.test(component.gatewaySourceCommit),
    'Gateway one-image native admission required',
  );
  const native = parsePinJSON(component.nativeBuild);
  assert(
    native.status === 'SUCCESS' &&
      native.projectId === 'veyviz-staging' &&
      !native.evidenceType &&
      !native.imageOrigins &&
      !native.sourceControlOnly &&
      native.id === component.buildId &&
      native.source?.connectedRepository?.revision === component.gatewaySourceCommit &&
      native.substitutions?._SOURCE_REVISION === component.gatewaySourceCommit &&
      native.substitutions?._RELEASE_CONFIG_DIGEST === component.releaseConfigDigest &&
      /^sha256:[a-f0-9]{64}$/.test(component.releaseConfigDigest) &&
      native.results?.images?.length === 1 &&
      native.results.images[0].name.startsWith(
        'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway:',
      ) &&
      native.results.images[0].digest === component.digest &&
      /^sha256:[a-f0-9]{64}$/.test(component.digest),
    'Gateway one-image actual native source/config/digest required',
  );
  const record = {
    key: 'api-gateway',
    imageRef: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@' + component.digest,
    classification: 'first-party',
    originBuildId: component.buildId,
    sourceRevision: component.gatewaySourceCommit,
    releaseConfigDigest: component.releaseConfigDigest,
    mirroredSource: 'NONE',
  };
  assert(
    !qualified.has(record.imageRef),
    'Gateway follow-up requires a genuinely new effective digest',
  );
  qualified.set(record.imageRef, record);
  return record;
}

export function assertUnsignedIteration(packet, iteration) {
  assert(
    iteration.kind === 'unsigned-staging-runtime-iteration-v1' &&
      iteration.schema === 1 &&
      iteration.rootReviewed === true &&
      Date.parse(iteration.expiresAt) > Date.now(),
    'Fresh unsigned iteration admission required',
  );
  assert(
    iteration.runId === packet.runId &&
      iteration.project === packet.project &&
      iteration.originalSourceCommit === packet.originalSourceCommit &&
      iteration.originalConfigDigest === packet.originalConfigDigest,
    'Unsigned original target/source/config changed',
  );
  requireEqual(iteration.originalRun, packet.originalRun, 'Unsigned original run pin changed');
  assert(
    iteration.executorCommit === packet.selectedImages.sourceControl.executorCommit,
    'Unsigned executor changed',
  );
  assert(
    iteration.dependencyScanning === 'deferred-until-all-133' &&
      iteration.imageSigning === 'deferred-until-all-133',
    'Explicit scan/sign deferral required',
  );
  requireEqual(
    iteration.runtimeInputs.firstPartyBuild,
    packet.selectedImages.firstPartyBuild,
    'Unsigned Reports replacement build changed',
  );
  requireEqual(
    canonical(iteration.reportsComponentReuse),
    canonical(packet.selectedImages.reportsComponentReuse),
    'Unsigned Reports source/digest custody changed',
  );
  requireEqual(
    iteration.gatewayComponentReuse,
    packet.selectedImages.gatewayComponentReuse,
    'Unsigned Gateway source/digest custody changed',
  );
  requireEqual(iteration.identityComponentReuse, packet.selectedImages.identityComponentReuse,
    'Unsigned identity source/digest custody changed');
  requireEqual(iteration.homeComponentReuse,packet.selectedImages.homeComponentReuse,'Unsigned Home source/digest custody changed');
  if(packet.selectedImages.homeComponentReuse)assertHeldReportsOperationBudget({...packet.selectedImages,reportsContainmentHold:packet.selectedImages.homeComponentReuse},{iteration:{...iteration,reportsContainmentHold:iteration.homeComponentReuse}});
  assertIdentityOperationBudget(packet.selectedImages, { iteration });
  requireEqual(
    iteration.operationsBootstrapAddition,
    packet.selectedImages.operationsBootstrapAddition,
    'Unsigned operations bootstrap authority changed',
  );
  requireEqual(
    iteration.runtimeStageAdmission,
    packet.selectedImages.runtimeStageAdmission,
    'Unsigned stage authority changed',
  );
  requireEqual(
    iteration.topologyAnalyticsComponentReuse,
    packet.selectedImages.topologyAnalyticsComponentReuse,
    'Unsigned owner source/digest custody changed',
  );
  requireEqual(
    iteration.reportsContainmentHold,
    packet.selectedImages.reportsContainmentHold,
    'Unsigned held Reports authority changed',
  );
  requireEqual(iteration.ordinaryComponentReuse, packet.selectedImages.ordinaryComponentReuse, 'Unsigned ordinary image scope changed');
  requireEqual(iteration.dashboardRuntimeActivation, packet.selectedImages.dashboardRuntimeActivation, 'Unsigned Dashboard configuration authority changed');
  requireEqual(iteration.currentApplicationImageReuse, packet.selectedImages.currentApplicationImageReuse, 'Unsigned current application image authority changed');
  assertRetainedBaselinePacket(packet, iteration, readPin, resourceHash);
  requireEqual(iteration.reviewedSourceIntegration, packet.selectedImages.reviewedSourceIntegration, 'Unsigned ordinary source review changed');
  assertOrdinaryOperationBudget(packet.selectedImages, {iteration});
  assertDashboardOperationBudget(packet.selectedImages, {iteration});
  assertCurrentApplicationBudget(packet.selectedImages, {iteration});
  unsignedNativeOrigins(iteration);
}

export function unsignedSelectedOrigin(record, build, sourceDefault, configDefault, nativeHeldReports = false) {
  if (!nativeHeldReports || build.imageOrigins)
    return resolvedComponentOrigin(record, build, sourceDefault, configDefault);
  const source = build.substitutions?._SOURCE_REVISION;
  const config = build.substitutions?._RELEASE_CONFIG_DIGEST;
  assert(
    build.status === 'SUCCESS' && build.projectId === 'veyviz-staging' && build.id &&
      build.source?.connectedRepository?.revision === source &&
      source === sourceDefault && /^sha256:[a-f0-9]{64}$/.test(config ?? ''),
    'Held Reports selected native origin/source invalid',
  );
  const images = (build.results?.images ?? []).filter(image =>
    `${image.name?.split(':')[0]}@${image.digest}` === record.imageRef,
  );
  assert(images.length === 1, 'Held Reports exact selected native image missing or duplicated');
  const origin = { buildId: build.id, sourceRevision: source, releaseConfigDigest: config };
  assert(
    record.classification === 'first-party' && record.originBuildId === origin.buildId &&
      (record.sourceRevision || sourceDefault) === origin.sourceRevision &&
      (record.releaseConfigDigest || configDefault) === origin.releaseConfigDigest,
    'Held Reports selected native origin relabel refused',
  );
  return origin;
}

export function unsignedSelectedImageValues(packet, manifest, iteration) {
  checkSelectedCustody(packet);
  assertUnsignedIteration(packet, iteration);
  const inputs = Object.fromEntries(
    Object.entries(iteration.runtimeInputs).map(([name, pin]) => [name, parsePinJSON(pin)]),
  );
  requireEqual(
    Object.keys(inputs).sort(),
    ['externalBuild', 'externalEvidence', 'firstPartyBuild'],
    'Unsigned runtime input inventory changed',
  );
  const generated = buildImageSigningManifest(inputs);
  assert(generated.valid, 'Unsigned runtime origin manifest invalid');
  requireEqual(
    canonical(manifest.records),
    canonical(generated.records),
    'Unsigned generated manifest changed',
  );
  const current = records38(manifest.records),
    qualified = unsignedNativeOrigins(iteration);
  const live = parsePinJSON(packet.hub.values);
  requireEqual(
    Object.keys(live.images).sort(),
    [...current.keys()].sort(),
    'Complete live image key set changed',
  );
  const values = { ...(packet.selectedImages.currentApplicationImageReuse ? structuredClone(live) : {}),
    ...selectedPreservationValues(packet), images: structuredClone(live.images) };
  if (packet.selectedImages.dashboardRuntimeActivation) {
    const candidate = dashboardRuntimeValues(live, packet.selectedImages.dashboardRuntimeActivation, readPin);
    values.dashboardRuntime = candidate.dashboardRuntime;
    values.analyticsExactCrossing = candidate.analyticsExactCrossing;
  }
  if (packet.selectedImages.identityComponentReuse) {
    if (live.operationsLedger) values.operationsLedger = structuredClone(live.operationsLedger);
    if (live.measurementV2) values.measurementV2 = structuredClone(live.measurementV2);
  }
  if (packet.selectedImages.reportsContainmentHold)
    assertHeldReportsBaseline(
      packet,
      qualified,
      readPin,
      gitReader(path.resolve(packet.chart.path, '../../..')),
    );
  if (packet.selectedImages.topologyAnalyticsComponentReuse) {
    assertOwnerCurrentInventory(packet, qualified, readPin);
    values.measurementV2 = structuredClone(OWNER_FLAGS);
    if (live.operationsLedger) values.operationsLedger = structuredClone(live.operationsLedger);
  }
  if (packet.selectedImages.operationsBootstrapAddition) {
    const { tenantId, entry } = assertOperationsBootstrapAddition(packet);
    values.operationsLedger = { tenantConfigOverrides: { [tenantId]: entry } };
  }
  for (const key of selectedKeysFor(packet)) {
    const record = current.get(key),
      origin = unsignedSelectedOrigin(
        record,
        inputs.firstPartyBuild,
        iteration.originalSourceCommit,
        iteration.originalConfigDigest,
        Boolean(packet.selectedImages.reportsContainmentHold),
      );
    if (packet.selectedImages.ordinaryComponentReuse) assertOrdinaryOrigin(packet.selectedImages,key,record,origin);
    if (packet.selectedImages.currentApplicationImageReuse) assertCurrentApplicationOrigin(packet.selectedImages,key,record,origin);
    assert(
      record.classification === 'first-party' &&
        origin.sourceRevision ===
          (packet.selectedImages.currentApplicationImageReuse
            ? packet.selectedImages.currentApplicationImageReuse.sourceRevision
            : packet.selectedImages.homeComponentReuse
            ? packet.selectedImages.homeComponentReuse.homeSourceCommit
            : packet.selectedImages.ordinaryComponentReuse
            ? packet.selectedImages.ordinaryComponentReuse.imageOrigins[key].sourceRevision
            : packet.selectedImages.identityComponentReuse
              ? IDENTITY_SOURCE
            : packet.selectedImages.topologyAnalyticsComponentReuse && key === 'topology-service'
            ? packet.selectedImages.topologyAnalyticsComponentReuse.topologySourceCommit
            : packet.selectedImages.gatewayComponentReuse
              ? packet.selectedImages.gatewayComponentReuse.gatewaySourceCommit
              : key === 'reports-service'
                ? packet.selectedImages.reportsComponentReuse.reportsSourceCommit
                : selectionSource) &&
        qualified.get(record.imageRef)?.originBuildId === origin.buildId,
      'Unsigned selected native origin changed',
    );
    const split = record.imageRef.lastIndexOf('@');
    values.images[key] = {
      repository: record.imageRef.slice(0, split),
      digest: record.imageRef.slice(split + 1),
    };
  }
  for (const [key, image] of Object.entries(values.images))
    assert(qualified.get(imageRef(image))?.key === key, 'Held image lacks actual native origin');
  if (packet.selectedImages.homeComponentReuse || packet.selectedImages.gatewayComponentReuse || packet.selectedImages.identityComponentReuse) {
    const followup = packet.selectedImages.homeComponentReuse ?? packet.selectedImages.identityComponentReuse ?? packet.selectedImages.gatewayComponentReuse;
    const mergeSelection = parsePinJSON(followup.mergeSelection);
    const inventory = parsePinJSON(mergeSelection.liveInventory);
    const natives = iteration.originSets.flatMap((set) => set.nativeBuilds.map(parsePinJSON));
    assert(
      inventory.revision === packet.hub.revision,
      'Gateway retained inventory revision changed',
    );
    for (const [key, image] of Object.entries(live.images)) {
      const held = inventory.images[key],
        origin = qualified.get(imageRef(image));
      const native = natives.find((row) => row.id === origin?.originBuildId);
      assert(
        held &&
          imageRef(held) === imageRef(image) &&
          origin?.key === key &&
          held.originBuildId === origin.originBuildId &&
          (origin.classification !== 'first-party' ||
            (held.sourceRevision === native?.substitutions?._SOURCE_REVISION &&
              held.releaseConfigDigest === native?.substitutions?._RELEASE_CONFIG_DIGEST)),
        'Gateway held native inventory origin or digest changed',
      );
    }
    if (packet.selectedImages.operationsBootstrapAddition) {
      const addition = assertOperationsBootstrapAddition(packet);
      const origin = qualified.get(imageRef(live.images['operations-ledger-service']));
      const native = natives.find((row) => row.id === origin.originBuildId);
      assert(
        native.substitutions._SOURCE_REVISION === addition.heldSourceCommit,
        'Operations cold preimage held source changed',
      );
      const git = gitReader(path.resolve(packet.chart.path, '../../..'));
      for (const name of [
        'services/operations-ledger/src/domain/operations-ledger-domain.service.ts',
        'libs/shared/src/domain/operations-ledger.ts',
      ])
        assert(
          git(['show', `${addition.heldSourceCommit}:${name}`]).equals(
            git(['show', `HEAD:${name}`]),
          ),
          'Operations held bootstrap source or fallback semantics changed',
        );
    }
  }
  const tailValues = heldTailscaleValues(parsePinJSON(packet.tailscale.values), qualified);
  const effectiveRecords = Object.keys(values.images)
    .sort()
    .map((key) => qualified.get(imageRef(values.images[key])));
  records38(effectiveRecords);
  setReportsProfileValues(packet, values);
  return { values, tailValues, effectiveRecords, qualifiedImages: [...qualified.keys()] };
}

export function heldTailscaleValues(liveTail, qualified) {
  const tailValues = { 'tailscale-operator': {} };
  for (const [key, group] of [
    ['tailscale-operator', 'operatorConfig'],
    ['tailscale-proxy', 'proxyConfig'],
  ]) {
    const image = liveTail['tailscale-operator']?.[group]?.image;
    assert(image && qualified.get(imageRef(image))?.key === key, 'Held Tailscale origin changed');
    tailValues['tailscale-operator'][group] = { image: structuredClone(image) };
  }
  return tailValues;
}

export function assertControlHashInventory(fileHashes, controlFiles) {
  requireEqual(
    Object.keys(fileHashes).sort(),
    [...controlFiles].sort(),
    'Exact control file hash inventory required',
  );
}

// Proof bytes are created only after the controller's actual current/retained core validation.
export function selectedImageValues(packet, manifest, proof, custodySHA256) {
  checkSelectedCustody(packet);
  assert(
    proof.custodySHA256 === custodySHA256 && proof.currentProof?.completed === true,
    'This invocation complete current signing proof required',
  );
  const current = JSON.parse(readPin(proof.currentContinuation));
  assert(
    current.originalSourceCommit === selectionSource &&
      current.executorCommit === packet.selectedImages.sourceControl.executorCommit,
    'Signing proof image/executor source mismatch',
  );
  if (packet.selectedImages.reportsComponentReuse)
    requireEqual(
      canonical(current.reportsComponentReuse),
      canonical(packet.selectedImages.reportsComponentReuse),
      'Current Reports component differs from runtime custody',
    );
  const orderedRecords = (records) =>
    canonical([...records].sort((a, b) => a.key.localeCompare(b.key)));
  requireEqual(
    orderedRecords(proof.currentProof.effectiveRecords),
    orderedRecords(current.effectiveRecords),
    'Current core proof record set changed',
  );
  requireEqual(
    orderedRecords(manifest.records),
    orderedRecords(current.effectiveRecords),
    'Current signed manifest differs from core proof',
  );
  const signed = records38(manifest.records);
  requireEqual(
    current.runtimeInputs.firstPartyBuild,
    packet.selectedImages.firstPartyBuild,
    'Selected build differs from completed current signing input',
  );
  const build = JSON.parse(readPin(packet.selectedImages.firstPartyBuild));
  assert(
    Array.isArray(proof.retainedRecords) && proof.retainedRecords.length > 0,
    'Retained core proof records required',
  );
  const qualified = new Map();
  for (const retained of proof.retainedRecords) {
    assert(
      retained.coreAdmission === true && retained.coreProof === true,
      'Actual retained core admission/proof required',
    );
    const binding = packet.selectedImages.retainedProofs.find(
      (p) =>
        p.key === retained.record.key &&
        p.jobId === retained.jobId &&
        p.continuation.sha256 === retained.continuation.sha256 &&
        p.request.sha256 === retained.request.sha256,
    );
    assert(binding, 'Retained proof is outside reviewed custody');
    const continuation = JSON.parse(readPin(binding.continuation));
    readPin(binding.request);
    requireEqual(
      continuation.currentSecurityPolicy,
      current.currentSecurityPolicy,
      'Retained proof must satisfy current security policy',
    );
    requireEqual(
      continuation.validator,
      current.validator,
      'Retained proof must use current real core validator',
    );
    const historical = records38(continuation.effectiveRecords).get(retained.record.key);
    requireEqual(
      canonical(historical),
      canonical(retained.record),
      'Retained effective origin record changed',
    );
    qualified.set(retained.record.imageRef, retained.record);
  }
  const live = JSON.parse(readPin(packet.hub.values));
  requireEqual(
    Object.keys(live.images).sort(),
    [...signed.keys()].sort(),
    'Fresh live image key set differs from complete signed38',
  );
  const values = { ...selectedPreservationValues(packet), images: structuredClone(live.images) };
  for (const key of selectedKeys) {
    const record = signed.get(key);
    const separator = record.imageRef.lastIndexOf('@');
    const actual = build.results.images.filter((image) =>
      image.name.startsWith(record.imageRef.slice(0, separator) + ':'),
    );
    const origin = packet.selectedImages.reportsComponentReuse
      ? resolvedComponentOrigin(
          record,
          build,
          current.originalSourceCommit,
          current.originalConfigDigest,
        )
      : {
          sourceRevision: record.sourceRevision,
          buildId: build.id,
          releaseConfigDigest: build.substitutions._RELEASE_CONFIG_DIGEST,
        };
    assert(
      record.classification === 'first-party' &&
        origin.sourceRevision === selectionSource &&
        record.originBuildId === origin.buildId &&
        (record.releaseConfigDigest || current.originalConfigDigest) ===
          origin.releaseConfigDigest &&
        actual.length === 1 &&
        actual[0].digest === record.imageRef.slice(separator + 1),
      'Selected image must match exact native source400 result/origin/config',
    );
    values.images[key] = {
      repository: record.imageRef.slice(0, separator),
      digest: record.imageRef.slice(separator + 1),
    };
    qualified.set(record.imageRef, record);
  }
  for (const [key, value] of Object.entries(values.images)) {
    const record = qualified.get(imageRef(value));
    assert(
      record?.key === key,
      'Effective live image lacks authenticated retained/current origin; lane held',
    );
  }
  const liveTail = JSON.parse(readPin(packet.tailscale.values));
  const tailValues = { 'tailscale-operator': {} };
  for (const [key, group] of [
    ['tailscale-operator', 'operatorConfig'],
    ['tailscale-proxy', 'proxyConfig'],
  ]) {
    const image = liveTail['tailscale-operator']?.[group]?.image;
    assert(
      image &&
        qualified.get(imageRef(image))?.key === key &&
        imageRef(values.images[key]) === imageRef(image),
      'Live Tailscale image lacks matching retained origin; lane held',
    );
    tailValues['tailscale-operator'][group] = { image: structuredClone(image) };
  }
  const effectiveRecords = Object.keys(values.images)
    .sort()
    .map((key) => qualified.get(imageRef(values.images[key])));
  records38(effectiveRecords);
  setReportsProfileValues(packet, values);
  return { values, tailValues, effectiveRecords, qualifiedImages: [...qualified.keys()] };
}

const podImages = (body) => {
  const result = [];
  const spec = body.spec?.containers
    ? body.spec
    : (body.spec?.template?.spec ?? body.spec?.jobTemplate?.spec?.template?.spec);
  if (!spec) return result;
  for (const key of ['containers', 'initContainers', 'ephemeralContainers'])
    for (const container of spec[key] ?? []) {
      assert(typeof container.image === 'string', 'Container image missing');
      result.push(container.image);
    }
  return result;
};

function compareWholeCopies({
  packet,
  beforeText,
  afterText,
  values,
  qualifiedImages,
  expectedCopies,
  selectedOwners,
  retiredKeys = [],
  gatewayOnly = false,
}) {
  assert(!gatewayOnly || retiredKeys.length === 0, 'Gateway follow-up cannot retire resources');
  const operations =
    gatewayOnly && packet.selectedImages.operationsBootstrapAddition
      ? assertOperationsBootstrapAddition(packet)
      : null;
  const index = (rows) => {
    const map = new Map();
    for (const [key, body] of rows) map.set(key, [...(map.get(key) ?? []), body]);
    return map;
  };
  const beforeRows = resources(beforeText),
    afterRows = resources(afterText);
  assert(
    beforeRows.length === expectedCopies &&
      afterRows.length === expectedCopies - retiredKeys.length,
    'Complete pinned resource copy count changed',
  );
  const before = index(beforeRows),
    after = index(afterRows),
    changed = new Set();
  assert(before.size === after.size + retiredKeys.length, 'Resource identity set changed');
  const sourceValues = yaml.load(
    fs.readFileSync(path.join(packet.chart.path, 'values.yaml'), 'utf8'),
  );
  const authority = sourceValues.mongodbIndexMigrations.authorities.find(
    (a) => a.name === 'alerts-incidents',
  );
  assert(authority?.secretPath === 'ALERTS_URI', 'Exact Alerts-only authority required');
  for (const [key, oldRows] of before) {
    const nextRows = after.get(key);
    if (retiredKeys.includes(key)) {
      assert(
        oldRows.length === 1 && !nextRows,
        'Typed retired identity remains or has changed multiplicity',
      );
      continue;
    }
    assert(nextRows?.length === oldRows.length, 'Resource duplicate copy count changed');
    const available = [...nextRows];
    for (const next of nextRows) {
      if (qualifiedImages)
        for (const image of podImages(next))
          assert(
            qualifiedImages.includes(image),
            'Hook/init/workload effective image lacks native proof; lane held',
          );
      if (
        selectedOwners &&
        next.kind === 'Deployment' &&
        selectedWorkloadsFor(packet).includes(next.metadata.name)
      ) {
        const owner = next.spec.template.spec.containers.filter(
          (c) => c.name === next.metadata.name,
        );
        assert(
          owner.length === 1 &&
            owner[0].image === imageRef(values.images[workloadImageKey(next.metadata.name)]),
          'Every selected copy requires admitted owner digest',
        );
      }
    }
    for (const old of oldRows) {
      const unchanged = available.findIndex((next) => JSON.stringify(old) === JSON.stringify(next));
      if (unchanged >= 0) {
        available.splice(unchanged, 1);
        continue;
      }
      const expected = structuredClone(old);
      if (
        selectedOwners &&
        old.kind === 'Deployment' &&
        selectedWorkloadsFor(packet).includes(old.metadata.name)
      ) {
        const containers = expected.spec.template.spec.containers.filter(
          (c) => c.name === old.metadata.name,
        );
        assert(containers.length === 1, 'Selected owner container missing or ambiguous');
        containers[0].image = imageRef(values.images[workloadImageKey(old.metadata.name)]);
        if (operations && operationsDeployments.includes(old.metadata.name))
          expected.spec.template.metadata.annotations[
            'checksum.veyviz.com/operations-ledger-tenant-config'
          ] = operations.checksum;
      } else if (
        operations &&
        old.kind === 'Deployment' &&
        operationsDeployments.includes(old.metadata.name)
      ) {
        assert(
          expected.spec.template.metadata?.annotations,
          'Operations held deployment annotation map missing',
        );
        expected.spec.template.metadata.annotations[
          'checksum.veyviz.com/operations-ledger-tenant-config'
        ] = operations.checksum;
      } else if (
        operations &&
        old.kind === 'ConfigMap' &&
        operationsConfigNames.includes(old.metadata.name)
      ) {
        expected.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON = operations.configJSON;
      } else if (
        !gatewayOnly &&
        old.kind === 'NetworkPolicy' &&
        old.metadata.name === 'alerts-ingress-boundary'
      ) {
        const rule = expected.spec.ingress.find((r) =>
          r.from?.some(
            (c) => c.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'api-gateway-alerts',
          ),
        );
        assert(rule, 'Existing Gateway Alerts ingress rule missing');
        requireEqual(rule.ports, [{ port: 7001, protocol: 'TCP' }], 'Alerts ingress port changed');
        for (const name of ['watchlist-service', 'lpr-service']) {
          assert(
            !rule.from.some((c) => c.podSelector?.matchLabels?.['app.kubernetes.io/name'] === name),
            'Selected ingress addition already differs from reviewed baseline',
          );
          rule.from.push({ podSelector: { matchLabels: { 'app.kubernetes.io/name': name } } });
        }
      } else if (
        !gatewayOnly &&
        old.kind === 'Job' &&
        old.metadata.name === 'mongodb-index-migrations'
      ) {
        const oldScript = old.spec.template.spec.containers[0].args[0];
        const block = (name) =>
          new RegExp(
            `cat >/tmp/migrations-${name}\\.json <<'JSON'\\n([^\\n]+)\\nJSON\\n([\\s\\S]*?unset AUTHORITY_URI\\n)`,
          );
        const existing = oldScript.match(block('alerts'));
        const next = available.find((candidate) => {
          const script = candidate.spec.template.spec.containers[0].args[0],
            inserted = script.match(block('alerts-incidents'));
          const counts = [...script.matchAll(/mongo-index-migrations complete authorities=(\d+)/g)];
          return (
            inserted &&
            counts.length === 1 &&
            script
              .replace(inserted[0], '')
              .replace(
                'mongo-index-migrations complete authorities=' + counts[0][1],
                'mongo-index-migrations complete authorities=' + (Number(counts[0][1]) - 1),
              ) === oldScript
          );
        });
        assert(next, 'Migration changed beyond additive Alerts block');
        const newScript = next.spec.template.spec.containers[0].args[0],
          inserted = newScript.match(block('alerts-incidents'));
        assert(inserted && existing, 'Exact migration blocks missing');
        requireEqual(
          canonical(JSON.parse(inserted[1])),
          canonical({ authority: authority.name, migrations: authority.migrations }),
          'Additive Alerts index authority changed',
        );
        requireEqual(
          inserted[2],
          existing[2]
            .replaceAll('migrations-alerts.', 'migrations-alerts-incidents.')
            .replaceAll('authority alerts"', 'authority alerts-incidents"'),
          'Migration secret/owner binding changed',
        );
        const counts = [
          ...newScript.matchAll(/mongo-index-migrations complete authorities=(\d+)/g),
        ];
        assert(counts.length === 1, 'Migration completion authority count missing');
        requireEqual(
          newScript
            .replace(inserted[0], '')
            .replace(
              'mongo-index-migrations complete authorities=' + counts[0][1],
              'mongo-index-migrations complete authorities=' + (Number(counts[0][1]) - 1),
            ),
          oldScript,
          'Migration changed beyond additive Alerts block',
        );
        expected.spec.template.spec.containers[0].args[0] = newScript;
      } else assert(false, 'Unapproved whole-resource effect');
      const matched = available.findIndex(
        (next) => JSON.stringify(canonical(expected)) === JSON.stringify(next),
      );
      assert(matched >= 0, 'Resource copy changed outside exact selected/additive effect');
      available.splice(matched, 1);
      changed.add(`${old.kind}/${old.metadata.name}`);
    }
    assert(available.length === 0, 'Every resource duplicate must match the transformed multiset');
  }
  const effects = gatewayOnly
    ? []
    : ['Job/mongodb-index-migrations', 'NetworkPolicy/alerts-ingress-boundary'];
  if (selectedOwners)
    effects.push(...selectedWorkloadsFor(packet).map((key) => 'Deployment/' + key));
  if (operations)
    effects.push(
      ...operationsDeployments.map((name) => 'Deployment/' + name),
      ...operationsConfigNames.map((name) => 'ConfigMap/' + name),
    );
  requireEqual(
    [...changed].sort(),
    [...new Set(effects)].sort(),
    'Exact selected/additive effects required',
  );
  return {
    copiesBefore: beforeRows.length,
    copiesAfter: afterRows.length,
    changed: [...changed].sort(),
    retiredKeys,
  };
}

export function assertSelectedResourceCopies(options) {
  if (options.packet.selectedImages.currentApplicationImageReuse) {
    reviewedBaselineCopies(options.packet, options.beforeText);
    return assertCurrentApplicationResourceCopies({...options, resources, readPin});
  }
  if (options.packet.selectedImages.dashboardRuntimeActivation) {
    reviewedBaselineCopies(options.packet, options.beforeText);
    return assertDashboardResourceCopies({...options, resources, readPin, resourceHash});
  }
  if(options.packet.selectedImages.ordinaryComponentReuse){
    reviewedBaselineCopies(options.packet,options.beforeText);
    return assertOrdinaryResourceCopies({...options,resources,readPin});
  }
  if (options.packet.selectedImages.reportsSeccompProvisioning) {
    reviewedBaselineCopies(options.packet, options.beforeText);
    return assertReportsSeccompResourceCopies({ ...options, resources, readPin });
  }
  if (options.packet.selectedImages.topologyAnalyticsComponentReuse) {
    reviewedBaselineCopies(options.packet, options.beforeText);
    return assertOwnerResourceCopies({ ...options, resources });
  }
  const gatewayOnly = Boolean(options.packet.selectedImages.homeComponentReuse || options.packet.selectedImages.gatewayComponentReuse || options.packet.selectedImages.identityComponentReuse);
  assert(
    !gatewayOnly || !options.packet.selectedImages.bootstrapRetirement,
    'Gateway follow-up cannot retire resources',
  );
  const baseline = reviewedBaselineCopies(options.packet, options.beforeText);
  const retiredKeys = options.packet.selectedImages.bootstrapRetirement
    ? assertBootstrapRetirement(options.packet)
    : [];
  return compareWholeCopies({
    ...options,
    expectedCopies: baseline.total,
    selectedOwners: true,
    retiredKeys,
    gatewayOnly,
  });
}

export function assertHistoricalRenditions(packet) {
  const proof = JSON.parse(readPin(packet.selectedImages.historicalRenditionProof));
  assert(
    proof.completed === true &&
      proof.preservedResourceCopies?.before === 295 &&
      proof.preservedResourceCopies?.after === 295,
    'Historical295 rendition qualification missing',
  );
  const previous = JSON.parse(readPin(proof.baseline));
  const held = previous.outputs.find((row) => row.label === 'held23');
  assert(held, 'Historical held295 rendition missing');
  const result = compareWholeCopies({
    packet,
    beforeText: readPin(held),
    afterText: readPin(proof.output),
    expectedCopies: 295,
    selectedOwners: false,
  });
  return { ...result, historicalOnly: true, runtimeAuthority: false };
}

export function chartFiles(root) {
  const files = [];
  const visit = (relative) => {
    const full = path.join(root, relative);
    const stat = fs.lstatSync(full);
    assert(!stat.isSymbolicLink(), 'Reviewed chart contains a link');
    if (stat.isDirectory())
      for (const name of fs.readdirSync(full).sort()) visit(path.join(relative, name));
    else {
      assert(stat.isFile(), 'Reviewed chart contains a non-file');
      files.push({
        relativePath: relative.split(path.sep).join('/'),
        sha256: hash(fs.readFileSync(full)),
      });
    }
  };
  assert(fs.lstatSync(root).isDirectory(), 'Reviewed chart must be a directory');
  visit('');
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en'));
}

export function checkCustody({
  custodyPath,
  custodySha256,
  runId,
  runtimeValuesPath,
  preserveAdminRuntime,
}) {
  const packet = JSON.parse(readPin({ path: custodyPath, sha256: custodySha256 }));
  assert(
    packet.schema === 1 &&
      packet.runId === runId &&
      packet.project === 'veyviz-staging' &&
      packet.region === 'asia-south1' &&
      packet.cluster === 'veyviz-staging-gke-asia-south1' &&
      packet.namespace === 'veyviz-staging' &&
      packet.release === 'veyviz-staging',
    'Runtime custody target mismatch',
  );
  assert(
    packet.preserveAdminRuntime === preserveAdminRuntime,
    'Runtime custody preservation selection changed',
  );
  assert(
    path.resolve(runtimeValuesPath) === path.resolve(packet.runtimeValues.path),
    'Runtime custody values selection changed',
  );
  readPin(packet.runtimeValues);
  assert(
    path.isAbsolute(packet.chart.path) && fs.existsSync(path.join(packet.chart.path, 'Chart.yaml')),
    'Reviewed chart is missing',
  );
  for (const file of packet.chart.files)
    assert(
      file.relativePath &&
        !file.relativePath.includes('\\') &&
        !path.posix.isAbsolute(file.relativePath) &&
        !file.relativePath.split('/').some((part) => !part || part === '.' || part === '..') &&
        /^[a-f0-9]{64}$/.test(file.sha256),
      'Reviewed chart inventory path/hash invalid',
    );
  requireEqual(
    chartFiles(packet.chart.path),
    [...packet.chart.files].sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en')),
    'Reviewed chart inventory changed',
  );
  const original = JSON.parse(readPin(packet.originalRun));
  assert(
    original.runId === runId &&
      original.source.commit === packet.originalSourceCommit &&
      original.config.digest === packet.originalConfigDigest,
    'Runtime custody original run changed',
  );
  for (const release of [packet.hub, packet.tailscale]) {
    assert(
      Number.isSafeInteger(release.revision) && release.revision > 0,
      'Runtime custody revision invalid',
    );
    for (const pin of [release.values, release.manifest, release.hooks]) readPin(pin);
  }
  assert(
    /^[a-f0-9]{64}$/.test(packet.hub.candidateResourcesSha256),
    'Reviewed effective hub render hash missing',
  );
  if (preserveAdminRuntime) {
    assert(
      typeof packet.turnReconcileNonce === 'string' &&
        /^[A-Za-z0-9._-]+$/.test(packet.turnReconcileNonce),
      'Runtime custody TURN nonce invalid',
    );
    const mongo = JSON.parse(readPin(packet.hub.values)).mongodb;
    assert(
      typeof packet.mongoRolloutNonce === 'string' &&
        /^[A-Za-z0-9._-]+$/.test(packet.mongoRolloutNonce) &&
        mongo?.auth?.rolloutNonce === packet.mongoRolloutNonce &&
        mongo.auth.phase === 'enforced' &&
        mongo.networkPolicy?.mode === 'clients',
      'Runtime custody requires retained enforced/clients Mongo nonce',
    );
  }
  if (packet.selectedImages) {
    checkSelectedCustody(packet);
    // Existing bootstrap writes initialized auth state. This selection grants no hook exception.
    if (packet.selectedImages.bootstrapRetirement) assertBootstrapRetirement(packet);
    else
      assert(
        JSON.parse(readPin(packet.hub.values)).keycloakBootstrap?.enabled === false,
        'Preserved initialized Keycloak bootstrap hook execution is not admitted; lane held',
      );
    const root = path.resolve(packet.chart.path, '../../..');
    const controlFiles = packet.selectedImages.reviewedSourceIntegration
      ? assertReviewedReleaseSource(packet.selectedImages,gitReader(root))
      : withReportsProfileControls(packet.selectedImages, packet.selectedImages.identityComponentReuse ? identityControlFilesFor(packet.selectedImages) :
      packet.selectedImages.topologyAnalyticsComponentReuse ||
      packet.selectedImages.reportsContainmentHold
        ? ownerControlFiles
        : packet.selectedImages.gatewayComponentReuse
          ? gatewayControlFilesFor(packet.selectedImages)
          : packet.selectedImages.reportsComponentReuse
            ? componentControlFiles
            : selectionControlFiles);
    assertControlHashInventory(packet.selectedImages.sourceControl.fileHashes, controlFiles);
    for (const name of controlFiles)
      readPin({
        path: path.join(root, name),
        sha256: packet.selectedImages.sourceControl.fileHashes[name],
      });
  }
  return packet;
}

export function resources(text) {
  const entries = [];
  for (const document of yaml
    .loadAll(text, undefined, { schema: yaml.JSON_SCHEMA })
    .filter(Boolean)) {
    assert(
      document.apiVersion && document.kind && document.metadata?.name,
      'Admin render resource identity missing',
    );
    const key = `${document.apiVersion}/${document.kind}/${document.metadata.namespace ?? ''}/${document.metadata.name}`;
    entries.push([key, canonical(document)]); // Preserve every deployed copy, including differing copies of one identity.
  }
  return entries.sort((a, b) => {
    const left = JSON.stringify(a),
      right = JSON.stringify(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

export const resourceHash = (text) => hash(JSON.stringify(resources(text)));

export function nativeRuntimeParentIdentity() {
  if (process.platform === 'linux') {
    const statPath = `/proc/${process.ppid}/stat`;
    const readStartTicks = () => {
      const stat = fs.readFileSync(statPath, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
      assert(/^\d+$/.test(fields[19] ?? ''), 'Native parent kernel start ticks missing');
      return BigInt(fields[19]);
    };
    const startTicks = readStartTicks();
    const bootTime = fs.readFileSync('/proc/stat', 'utf8').match(/^btime (\d+)$/m)?.[1];
    const tickText = execFileSync('getconf', ['CLK_TCK'], {
      encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    assert(bootTime && /^\d+$/.test(tickText), 'Native kernel clock metadata missing');
    const ticksPerSecond = BigInt(tickText);
    assert(ticksPerSecond > 0n && ticksPerSecond <= 10000000n, 'Native kernel clock precision unsupported');
    assert(readStartTicks() === startTicks, 'Native parent changed during kernel identity read');
    const seconds = BigInt(bootTime) + startTicks / ticksPerSecond;
    const fraction = ((startTicks % ticksPerSecond) * 10000000n / ticksPerSecond)
      .toString().padStart(7, '0');
    return {
      pid: process.ppid,
      startedUtc: new Date(Number(seconds * 1000n)).toISOString().replace('.000Z', `.${fraction}Z`),
    };
  }
  const text = execFileSync(
    'pwsh',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop';$p=Get-Process -Id ([int]$env:ROOT_RUNTIME_PARENT_PID);[ordered]@{pid=$p.Id;startedUtc=$p.StartTime.ToUniversalTime().ToString('o')}|ConvertTo-Json -Compress",
    ],
    {
      env: { ...process.env, ROOT_RUNTIME_PARENT_PID: String(process.ppid) },
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  return JSON.parse(text);
}

export function assertNativeRuntimeParentIdentity(
  attempt,
  readParent = nativeRuntimeParentIdentity,
) {
  const expected = attempt.invocation;
  assert(
    expected?.pid === process.ppid && typeof expected.startedUtc === 'string',
    'Current native parent invocation required',
  );
  const current = readParent();
  assert(
    current.pid === expected.pid &&
      typeof current.startedUtc === 'string' &&
      birthTime(current.startedUtc) === birthTime(expected.startedUtc),
    'Native kernel parent PID/birth changed; reused invocation refused',
  );
  return current;
}

export function assertRuntimeAdmissionReceipt(
  receipt,
  { custodyPin, iterationPin, attemptPin, bindings, git: suppliedGit },
) {
  const packet = parsePinJSON(custodyPin),
    iteration = parsePinJSON(iterationPin),
    attempt = parsePinJSON(attemptPin);
  assert(
    receipt.kind === 'native-pre-effect-runtime-admission-v1' &&
      receipt.completed === true &&
      receipt.accepted === false &&
      receipt.runtimeExecuted === false &&
      Number.isFinite(Date.parse(receipt.admittedUtc)) &&
      Date.parse(receipt.admittedUtc) <= Date.now() &&
      Date.parse(receipt.admittedUtc) > Date.now() - 35 * 60 * 1000,
    'Current bounded native pre-effect admission required',
  );
  requireEqual(receipt.custody, custodyPin, 'Pre-effect custody changed');
  requireEqual(receipt.iteration, iterationPin, 'Pre-effect iteration changed');
  requireEqual(receipt.attemptJournal, attemptPin, 'Pre-effect attempt journal changed');
  requireEqual(receipt.bindings, bindings, 'Pre-effect final selection bindings changed');
  assert(
    iteration.attempt === receipt.attempt && attempt.kind === 'unsigned-staging-runtime-attempt',
    'Pre-effect current attempt changed',
  );
  assert(
    attempt.invocation?.pid === process.ppid &&
      receipt.parentPid === process.ppid &&
      receipt.parentStartedUtc === attempt.invocation.startedUtc,
    'Pre-effect receipt belongs to another native invocation',
  );
  assertNativeRuntimeParentIdentity(attempt);
  requireEqual(attempt.admission, iterationPin, 'Pre-effect original attempt admission changed');
  assert(
    Date.parse(receipt.admittedUtc) <= Date.parse(iteration.expiresAt),
    'Pre-effect iteration was expired',
  );
  assert(
    receipt.executorCommit === packet.selectedImages.sourceControl.executorCommit &&
      receipt.candidateResourcesSha256 === packet.hub.candidateResourcesSha256 &&
      receipt.hubRevision === packet.hub.revision &&
      receipt.tailRevision === packet.tailscale.revision,
    'Pre-effect source/baseline/candidate changed',
  );
  assert(
    Array.isArray(receipt.inputPins) && receipt.inputPins.length > 0,
    'Pre-effect immutable input closure missing',
  );
  for (const pin of receipt.inputPins) readPin(pin);
  requireEqual(chartFiles(packet.chart.path), packet.chart.files, 'Post-admission chart changed');
  const git = suppliedGit ?? gitReader(path.resolve(packet.chart.path, '../../..'));
  assert(
    git(['rev-parse', 'HEAD']).toString().trim() === receipt.executorCommit &&
      !git(['status', '--porcelain']).toString().trim(),
    'Post-admission executor changed',
  );
  return { packet, selected: receipt.selected };
}

export function assertAdmittedDeploymentStatus(receipt, packet, status) {
  const deployed = Date.parse(status.info?.last_deployed),
    admitted = Date.parse(receipt.admittedUtc);
  assert(
    status.name === packet.release &&
      status.namespace === packet.namespace &&
      status.version === receipt.hubRevision + 1 &&
      status.info.status === 'deployed' &&
      Number.isFinite(deployed) &&
      deployed >= admitted &&
      deployed <= admitted + 3 * 60 * 1000 &&
      deployed <= Date.now() &&
      Date.now() < admitted + 35 * 60 * 1000,
    'Fresh actual admitted next Helm revision required; rollback or old attempt refused',
  );
}

export function assertAdmittedHookRuns(receipt, status) {
  assert(
    Array.isArray(receipt.hookJobs) && Array.isArray(status.hooks),
    'Admitted native hook inventory required',
  );
  for (const admitted of receipt.hookJobs) {
    const hooks = status.hooks.filter((hook) => hook.kind === 'Job' && hook.name === admitted.name);
    assert(hooks.length === 1, 'Admitted hook execution missing or duplicated');
    const hook = hooks[0];
    assert(
      resourceHash(hook.manifest) === admitted.resourceHash &&
        hook.last_run?.phase === 'Succeeded' &&
        Date.parse(hook.last_run.started_at) >= Date.parse(receipt.admittedUtc) &&
        Date.parse(hook.last_run.completed_at) >= Date.parse(hook.last_run.started_at) &&
        Date.parse(hook.last_run.completed_at) <= Date.now(),
      'Actual current admitted hook execution required',
    );
  }
}

export function assertAdminManifests({
  tailscaleCandidate,
  tailscaleDeployed,
  hubCandidate,
  hubDeployed,
}) {
  const before = resources(tailscaleDeployed),
    after = resources(tailscaleCandidate);
  assert(
    before.length > 0 && before.some(([, value]) => value.kind === 'Deployment'),
    'Tailscale deployed resources missing',
  );
  requireEqual(after, before, 'PreserveAdminRuntime refuses changed Tailscale resources or hooks');
  const turn = (text) =>
    resources(text).filter(
      ([, value]) =>
        value.kind === 'Service' &&
        ['machine-ingress-public', 'turn-tcp'].includes(value.metadata.name),
    );
  const deployedTurn = turn(hubDeployed);
  assert(deployedTurn.length > 0, 'Deployed TURN service missing');
  requireEqual(
    turn(hubCandidate),
    deployedTurn,
    'PreserveAdminRuntime refuses changed TURN service',
  );
  const mongo = (text) =>
    resources(text).filter(
      ([, value]) =>
        ['Deployment', 'StatefulSet'].includes(value.kind) && value.metadata.name === 'mongodb',
    );
  const deployedMongo = mongo(hubDeployed);
  assert(deployedMongo.length === 1, 'Deployed Mongo workload missing or ambiguous');
  requireEqual(
    mongo(hubCandidate),
    deployedMongo,
    'PreserveAdminRuntime refuses changed Mongo workload',
  );
}

export function liveRelease(
  packet,
  name,
  namespace,
  expected,
  helm = (args) => execFileSync('helm', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }),
) {
  const status = () => {
    const current = JSON.parse(
      helm(['status', name, '--namespace', namespace, '--output', 'json']),
    );
    assert(
      current.name === name &&
        current.namespace === namespace &&
        current.version === expected.revision &&
        current.info.status === 'deployed',
      'Preserved Helm release revision/status changed',
    );
  };
  status();
  const revisionArgs = [name, '--namespace', namespace, '--revision', String(expected.revision)];
  const values = JSON.parse(helm(['get', 'values', ...revisionArgs, '--output', 'json', '--all']));
  requireEqual(
    canonical(values),
    canonical(JSON.parse(readPin(expected.values))),
    'Preserved Helm values changed',
  );
  const manifest = helm(['get', 'manifest', ...revisionArgs]);
  const hooks = helm(['get', 'hooks', ...revisionArgs]);
  requireEqual(
    resources(manifest),
    resources(readPin(expected.manifest)),
    'Preserved Helm manifest changed',
  );
  requireEqual(
    resources(hooks),
    resources(readPin(expected.hooks)),
    'Preserved Helm hooks changed',
  );
  status();
  return { values, text: manifest + '\n---\n' + hooks };
}

export function checkRenderArguments(argv, release, chart, namespace) {
  assert(
    Array.isArray(argv) &&
      argv[0] === 'template' &&
      argv[1] === release &&
      typeof argv[2] === 'string' &&
      path.isAbsolute(argv[2]) &&
      fs.realpathSync(argv[2]) === fs.realpathSync(chart),
    'Reviewed native render command changed',
  );
  for (let i = 3; i < argv.length; i++) {
    if (['--dry-run=server', '--is-upgrade'].includes(argv[i])) continue;
    assert(
      ['--namespace', '--values', '--set-string', '--set'].includes(argv[i]) &&
        typeof argv[i + 1] === 'string',
      'Reviewed native render option changed',
    );
    if (argv[i] === '--namespace')
      assert(argv[i + 1] === namespace, 'Reviewed native render namespace changed');
    i++;
  }
  assert(
    argv.includes('--dry-run=server') && argv.includes('--is-upgrade'),
    'Reviewed render must use native server lookup and upgrade semantics',
  );
}

export function readReviewedRuntimeRenderArguments(pin) {
  const document = parsePinJSON(pin);
  assert(
    document &&
      Object.keys(document).sort().join(',') === 'hub,tailscale' &&
      ['hub', 'tailscale'].every(
        (name) =>
          Array.isArray(document[name]) &&
          document[name].every((argument) => typeof argument === 'string'),
      ),
    'Reviewed Runtime render arguments require exact Hub and Tail arrays',
  );
  return document;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const value = (key) => {
      assert(args.includes(key) && args[args.indexOf(key) + 1], 'Runtime custody argument missing');
      return args[args.indexOf(key) + 1];
    };
    const templateArgs = args.includes('--check-render')
      ? readReviewedRuntimeRenderArguments({
          path: value('--render-arguments'),
          sha256: value('--render-arguments-sha256'),
        })
      : null;
    const custodyOptions = {
      custodyPath: value('--custody'),
      custodySha256: value('--sha256'),
      runId: value('--run-id'),
      runtimeValuesPath: value('--runtime-values'),
      preserveAdminRuntime: args.includes('--preserve-admin'),
    };
    const selectionBindingKeys = [
      '--unsigned-iteration',
      '--unsigned-iteration-sha256',
      '--signed-manifest',
      '--signed-manifest-sha256',
      '--selection-overlay',
      '--selection-overlay-sha256',
      '--selection-tail-overlay',
      '--selection-tail-overlay-sha256',
    ];
    const bindings = () => Object.fromEntries(selectionBindingKeys.map((key) => [key, value(key)]));
    let postAdmission;
    if (args.includes('--pre-effect-admission')) {
      assert(
        args.includes('--check-selected-deployed') &&
          !args.includes('--check-render') &&
          args.includes('--unsigned-iteration'),
        'Admission receipt is post-effect only',
      );
      const ref = {
        path: value('--pre-effect-admission'),
        sha256: value('--pre-effect-admission-sha256'),
      };
      assertProtectedRuntimeFile(ref.path);
      const receipt = parsePinJSON(ref);
      postAdmission = {
        receipt,
        ...assertRuntimeAdmissionReceipt(receipt, {
          custodyPin: { path: custodyOptions.custodyPath, sha256: custodyOptions.custodySha256 },
          iterationPin: {
            path: value('--unsigned-iteration'),
            sha256: value('--unsigned-iteration-sha256'),
          },
          attemptPin: {
            path: value('--runtime-attempt'),
            sha256: value('--runtime-attempt-sha256'),
          },
          bindings: bindings(),
        }),
      };
      assert(
        postAdmission.packet.runId === custodyOptions.runId &&
          postAdmission.packet.preserveAdminRuntime === custodyOptions.preserveAdminRuntime &&
          path.resolve(postAdmission.packet.runtimeValues.path) ===
            path.resolve(custodyOptions.runtimeValuesPath),
        'Post-effect runtime target changed',
      );
    }
    const packet = postAdmission?.packet ?? checkCustody(custodyOptions);
    let selected = postAdmission?.selected;
    if (args.includes('--check-retained-tail-health')) {
      liveRelease(packet, 'tailscale-operator', 'tailscale', packet.tailscale);
      const kubectl = (resource) =>
        execFileSync('kubectl', ['get', resource, '--namespace', 'tailscale', '--output=json'], {
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
        });
      const sample = parseSample(
        kubectl('pods'),
        kubectl('deployments,statefulsets,daemonsets,jobs,cronjobs'),
      );
      assertRetainedTailscaleHealth(packet, sample);
      liveRelease(packet, 'tailscale-operator', 'tailscale', packet.tailscale);
    }
    if (
      !postAdmission &&
      packet.selectedImages &&
      (args.includes('--prepare-selection') ||
        args.includes('--check-render') ||
        args.includes('--check-selected-deployed'))
    ) {
      const unsigned = args.includes('--unsigned-iteration');
      assert(
        unsigned === Boolean(packet.selectedImages.unsignedIteration),
        'Signed/unsigned custody mode changed',
      );
      const proof = unsigned
        ? parsePinJSON({
            path: value('--unsigned-iteration'),
            sha256: value('--unsigned-iteration-sha256'),
          })
        : parsePinJSON({
            path: value('--selection-proof'),
            sha256: value('--selection-proof-sha256'),
          });
      if (unsigned)
        requireEqual(
          packet.selectedImages.unsignedIteration,
          { path: value('--unsigned-iteration'), sha256: value('--unsigned-iteration-sha256') },
          'Unsigned admission pin changed',
        );
      const manifest = JSON.parse(
        readPin({ path: value('--signed-manifest'), sha256: value('--signed-manifest-sha256') }),
      );
      selected = unsigned
        ? unsignedSelectedImageValues(packet, manifest, proof)
        : selectedImageValues(packet, manifest, proof, value('--sha256'));
      if (args.includes('--prepare-selection')) {
        const target = value('--selection-output');
        const tailTarget = value('--selection-tail-output');
        fs.writeFileSync(target, JSON.stringify(selected.values) + '\n', { flag: 'wx' });
        fs.writeFileSync(tailTarget, JSON.stringify(selected.tailValues) + '\n', { flag: 'wx' });
        const receipt = target + '.selection.json';
        fs.writeFileSync(
          receipt,
          JSON.stringify({
            kind: 'reviewed-alerts-watchlist-effective-selection',
            custodySHA256: value('--sha256'),
            proofSHA256: value(
              unsigned ? '--unsigned-iteration-sha256' : '--selection-proof-sha256',
            ),
            dependencyScanning: unsigned ? 'deferred-until-all-133' : 'signed-proof',
            imageSigning: unsigned ? 'deferred-until-all-133' : 'signed-proof',
            selectedKeys: selectedKeysFor(packet),
            preservationFields: preservedPublicFields,
            preservationPin: packet.selectedImages.preservation.values,
            keycloakBodyPins: packet.selectedImages.preservation.keycloakResources,
            baselineCopies: packet.selectedImages.baselineCopies,
            historicalRenditionProof: packet.selectedImages.historicalRenditionProof,
            effectiveRecords: selected.effectiveRecords,
            runtimeExecuted: false,
            hookEffectsQualified: false,
            accepted: false,
          }) + '\n',
          { flag: 'wx' },
        );
        console.log(
          JSON.stringify({
            path: target,
            sha256: hash(fs.readFileSync(target)),
            tailPath: tailTarget,
            tailSHA256: hash(fs.readFileSync(tailTarget)),
            receipt,
            receiptSHA256: hash(fs.readFileSync(receipt)),
          }),
        );
        process.exit(0);
      }
      requireEqual(
        yaml.load(
          readPin({
            path: value('--selection-overlay'),
            sha256: value('--selection-overlay-sha256'),
          }),
        ),
        selected.values,
        'Final selected image overlay changed',
      );
      requireEqual(
        yaml.load(
          readPin({
            path: value('--selection-tail-overlay'),
            sha256: value('--selection-tail-overlay-sha256'),
          }),
        ),
        selected.tailValues,
        'Retained Tailscale image overlay changed',
      );
    }
    if (args.includes('--check-selected-deployed')) {
      assert(selected, 'Selected deployed check requires actual signing custody');
      const helm = (argv) =>
        execFileSync('helm', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const status = () => {
        const actual = JSON.parse(
          helm(['status', packet.release, '--namespace', packet.namespace, '--output', 'json']),
        );
        assert(
          actual.name === packet.release &&
            actual.namespace === packet.namespace &&
            actual.version === packet.hub.revision + 1 &&
            actual.info.status === 'deployed',
          'Selected rollout exact next revision/status required',
        );
        if (postAdmission) assertAdmittedDeploymentStatus(postAdmission.receipt, packet, actual);
        return actual;
      };
      const deployedStatus = status();
      if (postAdmission) assertAdmittedHookRuns(postAdmission.receipt, deployedStatus);
      if (packet.selectedImages.homeComponentReuse || packet.selectedImages.gatewayComponentReuse || packet.selectedImages.identityComponentReuse)
        assertGatewayHookRuns(packet, deployedStatus);
      const actual =
        helm(['get', 'manifest', packet.release, '--namespace', packet.namespace]) +
        '\n---\n' +
        helm(['get', 'hooks', packet.release, '--namespace', packet.namespace]);
      if (postAdmission)
        assert(
          resourceHash(actual) === postAdmission.receipt.candidateResourcesSha256,
          'Actual deployed complete resource multiset differs from admitted candidate',
        );
      else
        assertSelectedResourceCopies({
          packet,
          beforeText: readPin(packet.hub.manifest) + '\n---\n' + readPin(packet.hub.hooks),
          afterText: actual,
          ...selected,
        });
      const live = JSON.parse(
        helm([
          'get',
          'values',
          packet.release,
          '--namespace',
          packet.namespace,
          '--output',
          'json',
        ]),
      );
      requireEqual(
        canonical(live.images),
        canonical(selected.values.images),
        'Deployed selected/retained image values changed',
      );
      for (const name of preservedPublicFields)
        assert(
          getField(live, name) === getField(selected.values, name),
          'Deployed public preservation field changed',
        );
      requireEqual(
        canonical(live.reviewedKeycloakRuntime),
        canonical(selected.values.reviewedKeycloakRuntime),
        'Deployed reviewed Keycloak preservation values changed',
      );
      assert(
        live.mongodb?.auth?.rolloutNonce === packet.mongoRolloutNonce &&
          live.machineIngress?.turnTcpProxy?.reconcileNonce === packet.turnReconcileNonce,
        'Deployed preserved nonce changed',
      );
      const pods = JSON.parse(
        execFileSync(
          'kubectl',
          [
            'get',
            'pods',
            '--namespace',
            packet.namespace,
            '--selector=app.kubernetes.io/name in (' + selectedWorkloadsFor(packet).join(',') + ')',
            '--output=json',
          ],
          { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
        ),
      );
      if(packet.selectedImages.currentApplicationImageReuse) assertCurrentApplicationPods({packet,pods,values:selected.values});
      else if(packet.selectedImages.ordinaryComponentReuse) assertOrdinaryPods({packet,pods,values:selected.values,qualifiedImages:selected.qualifiedImages,resources,readPin});
      else for (const key of selectedWorkloadsFor(packet)) {
        const owned = pods.items.filter(
          (pod) =>
            pod.metadata.labels?.['app.kubernetes.io/name'] === key &&
            !pod.metadata.deletionTimestamp,
        );
        assert(owned.length > 0, 'Selected owner has no current pod');
        for (const pod of owned) {
          const containers = pod.spec.containers.filter((container) => container.name === key);
          const statuses =
            pod.status.containerStatuses?.filter((container) => container.name === key) ?? [];
          assert(
            containers.length === 1 &&
              containers[0].image === imageRef(selected.values.images[workloadImageKey(key)]) &&
              statuses.length === 1 &&
              statuses[0].ready === true &&
              statuses[0].imageID?.endsWith(selected.values.images[workloadImageKey(key)].digest),
            'Selected actual ready pod digest readback refused',
          );
          for (const image of podImages({ spec: pod.spec }))
            assert(
              selected.qualifiedImages.includes(image),
              'Actual pod/init image lacks qualified origin',
            );
        }
      }
      assertReportsProfileLive(packet, execFileSync, readPin);
      liveRelease(packet, 'tailscale-operator', 'tailscale', packet.tailscale);
      status();
    }
    if (args.includes('--check-render')) {
      checkRenderArguments(templateArgs.hub, packet.release, packet.chart.path, packet.namespace);
      checkRenderArguments(
        templateArgs.tailscale,
        'tailscale-operator',
        value('--tailscale-chart'),
        'tailscale',
      );
      const hub = liveRelease(packet, packet.release, packet.namespace, packet.hub);
      const tailscale = args.includes('--hub-only')
        ? null
        : liveRelease(packet, 'tailscale-operator', 'tailscale', packet.tailscale);
      const render = (argv) =>
        execFileSync('helm', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const hubCandidate = render(templateArgs.hub);
      if (selected) {
        const overlay = value('--selection-overlay');
        const positions = templateArgs.hub
          .map((arg, i) => (arg === '--values' ? i : -1))
          .filter((i) => i >= 0);
        assert(
          templateArgs.hub[positions.at(-1) + 1] === overlay,
          'Selected image overlay must follow every other values file',
        );
        const tailPositions = templateArgs.tailscale
          .map((arg, i) => (arg === '--values' ? i : -1))
          .filter((i) => i >= 0);
        assert(
          templateArgs.tailscale[tailPositions.at(-1) + 1] === value('--selection-tail-overlay'),
          'Retained Tailscale images must have final values precedence',
        );
        assertSelectedResourceCopies({
          packet,
          beforeText: hub.text,
          afterText: hubCandidate,
          ...selected,
        });
      }
      assert(
        resourceHash(hubCandidate) === packet.hub.candidateResourcesSha256,
        'Reviewed effective hub render changed',
      );
      if (packet.preserveAdminRuntime) {
        assert(tailscale, 'Admin preservation must check Tailscale');
        assert(
          hub.values?.machineIngress?.turnTcpProxy?.reconcileNonce === packet.turnReconcileNonce,
          'Deployed TURN nonce changed',
        );
        assert(
          hub.values?.mongodb?.auth?.rolloutNonce === packet.mongoRolloutNonce &&
            hub.values.mongodb.auth.phase === 'enforced' &&
            hub.values.mongodb.networkPolicy?.mode === 'clients',
          'Deployed Mongo state or nonce changed',
        );
        assertAdminManifests({
          tailscaleCandidate: render(templateArgs.tailscale),
          tailscaleDeployed: tailscale.text,
          hubCandidate,
          hubDeployed: hub.text,
        });
      }
      // Refuse a concurrent rollout between the native reads and candidate rendering.
      liveRelease(packet, packet.release, packet.namespace, packet.hub);
      if (tailscale) liveRelease(packet, 'tailscale-operator', 'tailscale', packet.tailscale);
      if (args.includes('--admit-output')) {
        assert(
          selected &&
            args.includes('--unsigned-iteration') &&
            packet.preserveAdminRuntime &&
            !args.includes('--hub-only'),
          'Complete unsigned pre-effect boundary required',
        );
        // Native rendering can take minutes. All original 15-minute checks must still
        // pass at the actual final admission boundary, after the status sandwich.
        checkCustody(custodyOptions);
        const iterationPin = {
          path: value('--unsigned-iteration'),
          sha256: value('--unsigned-iteration-sha256'),
        };
        const iteration = parsePinJSON(iterationPin);
        const attemptJournal = {
          path: value('--runtime-attempt'),
          sha256: value('--runtime-attempt-sha256'),
        };
        const attempt = parsePinJSON(attemptJournal);
        assert(
          attempt.kind === 'unsigned-staging-runtime-attempt',
          'Native current attempt journal required',
        );
        assert(
          attempt.invocation?.pid === process.ppid &&
            typeof attempt.invocation.startedUtc === 'string',
          'Current native parent invocation required',
        );
        const nativeParent = assertNativeRuntimeParentIdentity(attempt);
        requireEqual(attempt.admission, iterationPin, 'Current attempt iteration changed');
        const output = value('--admit-output');
        assertProtectedRuntimeFile(output);
        assert(
          path.basename(path.dirname(output)) === 'runtime-pre-effect-' + iteration.attempt,
          'Protected receipt must belong to current attempt',
        );
        assertHeldReportsOperationBudget(packet.selectedImages, { atFirstEffect: true, iteration });
        if(packet.selectedImages.homeComponentReuse)assertHeldReportsOperationBudget({...packet.selectedImages,reportsContainmentHold:packet.selectedImages.homeComponentReuse},{atFirstEffect:true,iteration:{...iteration,reportsContainmentHold:iteration.homeComponentReuse}});
        assertIdentityOperationBudget(packet.selectedImages, { atFirstEffect: true, iteration });
        assertDashboardOperationBudget(packet.selectedImages, { atFirstEffect: true, iteration });
        assertCurrentApplicationBudget(packet.selectedImages, { atFirstEffect: true, iteration });
        if(packet.selectedImages.ordinaryComponentReuse){
          assertOrdinaryOperationBudget(packet.selectedImages,{atFirstEffect:true,iteration});
          const comparison=assertSelectedResourceCopies({packet,beforeText:hub.text,afterText:hubCandidate,...selected});
          assertOrdinaryHookImageAdmission(packet,comparison,readPin);
        }
        const receipt = {
          kind: 'native-pre-effect-runtime-admission-v1',
          completed: true,
          admittedUtc: new Date().toISOString(),
          attempt: iteration.attempt,
          custody: { path: custodyOptions.custodyPath, sha256: custodyOptions.custodySha256 },
          iteration: iterationPin,
          attemptJournal,
          executorCommit: packet.selectedImages.sourceControl.executorCommit,
          hubRevision: packet.hub.revision,
          parentPid: process.ppid,
          parentStartedUtc: nativeParent.startedUtc,
          tailRevision: packet.tailscale.revision,
          candidateResourcesSha256: resourceHash(hubCandidate),
          bindings: bindings(),
          hookJobs: resources(hubCandidate)
            .filter(
              ([, body]) =>
                body.kind === 'Job' &&
                /(?:pre|post)-upgrade/.test(body.metadata.annotations?.['helm.sh/hook'] ?? ''),
            )
            .map(([, body]) => ({
              name: body.metadata.name,
              resourceHash: resourceHash(yaml.dump(body)),
            })),
          inputPins: [...admissionReadPins.values()],
          selected,
          runtimeExecuted: false,
          accepted: false,
        };
        fs.writeFileSync(output, JSON.stringify(receipt) + '\n', { flag: 'wx' });
      }
    }
    console.log(
      JSON.stringify({
        chartPath: packet.chart.path,
        turnReconcileNonce: packet.turnReconcileNonce,
        mongoRolloutNonce: packet.mongoRolloutNonce,
      }),
    );
  } catch (error) {
    try {
      writePrivateRuntimeDiagnostic(error);
    } catch {
      /* Public errors must never expose private diagnostics. */
    }
    console.error('Reviewed runtime custody or native admin preservation check refused.');
    process.exitCode = 1;
  }
}
