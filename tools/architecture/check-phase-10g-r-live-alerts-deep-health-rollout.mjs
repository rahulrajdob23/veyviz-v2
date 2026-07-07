#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { normalize } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-10g-r-live-alerts-deep-health-rollout.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-10g-r-live-alerts-deep-health-rollout.md';

const EXPECTED_CONTEXT = 'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1';
const EXPECTED_NAMESPACE = 'veyviz-qa';
const EXPECTED_PROJECT = 'veyviz-qa';
const EXPECTED_SERVICE = 'alerts-service';
const EXPECTED_REPOSITORY = 'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts';

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10G-R Live Alerts Deep Health Rollout',
  'Target service: `alerts-service`',
  'Live mutation approved: `true`',
  'Live mutation performed: `true`',
  'Mutation scope: `veyviz-qa only`',
  'Production ready: `false`',
  'Image built and pushed: `true`',
  'Deployment patched by digest: `true`',
  'Environment preserved: `true`',
  'Service type: `ClusterIP`',
  '`health.live`: `pass`',
  '`health.ready`: `pass`',
  '`health.deep`: `warn`',
  'alerts-websocket-route-ownership-requires-gateway-proof',
  'alertSeedingPerformed=false',
  'realNotificationSent=false',
  'publicMediaExposed=false',
  'authOrTenantShortcutUsed=false',
  'secretValuesPrinted=false',
  'productionReady=false',
  '## Rollback',
];

const REQUIRED_VALIDATION_NAMES = [
  'checker/test',
  'checker',
  'alerts build',
  'alerts health jest',
  'contracts check',
  'contracts test',
  'secret hygiene',
  'git diff --check',
  'git diff --cached --check',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN CERTIFICATE',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://:',
  'rediss://:',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'private_key',
  'client_secret',
];

const ALLOWED_EXACT_CHANGED_PATHS = new Set(
  [
    'artifacts/architecture/phase-10g-r-live-alerts-deep-health-rollout.json',
    'docs/architecture/phase-10g-r-live-alerts-deep-health-rollout.md',
    'tools/architecture/check-phase-10g-r-live-alerts-deep-health-rollout.mjs',
    'tools/architecture/check-phase-10g-r-live-alerts-deep-health-rollout.test.mjs',
  ].map((path) => normalize(path)),
);

const ALLOWED_CHANGED_PREFIXES = ['services/alerts/src/health/'].map((path) => normalize(path));

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 10G-R file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequiredFile(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireValue(value, expected, label) {
  if (value !== expected) {
    errors.push(`${label} must be ${JSON.stringify(expected)}.`);
  }
}

function requireBooleanFalse(value, label) {
  requireValue(value, false, label);
}

function requireSha256(value, label) {
  if (!/^sha256:[0-9a-f]{64}$/.test(value ?? '')) {
    errors.push(`${label} must be a sha256 digest.`);
  }
}

function requireImageRef(value, digest, label) {
  if (value !== `${EXPECTED_REPOSITORY}@${digest}`) {
    errors.push(`${label} must be ${EXPECTED_REPOSITORY}@${digest}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function requireValidations(result) {
  const validations = result?.validations;
  if (!Array.isArray(validations)) {
    errors.push('validations must be an array.');
    return;
  }

  for (const name of REQUIRED_VALIDATION_NAMES) {
    const validation = validations.find((entry) => entry.name === name);
    if (!validation) {
      errors.push(`validations must include ${name}.`);
      continue;
    }
    requireValue(validation.status, 'passed', `validations.${name}.status`);
    if (!Array.isArray(validation.commands) || validation.commands.length === 0) {
      errors.push(`validations.${name}.commands must list at least one command.`);
    }
  }
}

function requireHealth(result) {
  requireValue(result?.alertsHealthLive, 'pass', 'alertsHealthLive');
  requireValue(result?.alertsHealthReady, 'pass', 'alertsHealthReady');
  if (!['pass', 'warn'].includes(result?.alertsHealthDeep)) {
    errors.push('alertsHealthDeep must be pass or warn.');
  }

  for (const key of ['live', 'ready', 'deep']) {
    const proof = result?.healthProof?.[key];
    if (!proof) {
      errors.push(`healthProof.${key} is required.`);
      continue;
    }
    requireValue(proof.command, `health.${key}`, `healthProof.${key}.command`);
    requireValue(proof.serviceId, 'alerts', `healthProof.${key}.serviceId`);
    requireValue(proof.kind, key, `healthProof.${key}.kind`);
    if (key === 'deep') {
      requireValue(proof.status, result?.alertsHealthDeep, 'healthProof.deep.status');
    } else {
      requireValue(proof.status, 'pass', `healthProof.${key}.status`);
    }
  }

  const warnings = result?.remainingWarnings;
  if (!Array.isArray(warnings)) {
    errors.push('remainingWarnings must be an array.');
    return;
  }
  if (result?.alertsHealthDeep === 'pass' && warnings.length !== 0) {
    errors.push('remainingWarnings must be empty when alertsHealthDeep is pass.');
  }
  if (result?.alertsHealthDeep === 'warn' && warnings.length === 0) {
    errors.push('remainingWarnings must be non-empty when alertsHealthDeep is warn.');
  }

  for (const [index, warning] of warnings.entries()) {
    for (const key of ['reasonCode', 'criticality', 'status', 'blocker']) {
      if (!warning?.[key]) errors.push(`remainingWarnings[${index}].${key} is required.`);
    }
  }
}

function requireArtifact(result) {
  requireValue(result?.phase, '10G-R', 'phase');
  requireValue(result?.baseBranch, 'codex/direct-execution-round-integration', 'baseBranch');
  requireValue(result?.targetService, EXPECTED_SERVICE, 'targetService');
  requireValue(
    result?.targetEnvironment?.projectId,
    EXPECTED_PROJECT,
    'targetEnvironment.projectId',
  );
  requireValue(result?.targetEnvironment?.region, 'asia-south1', 'targetEnvironment.region');
  requireValue(
    result?.targetEnvironment?.cluster,
    'veyviz-qa-gke-asia-south1',
    'targetEnvironment.cluster',
  );
  requireValue(
    result?.targetEnvironment?.namespace,
    EXPECTED_NAMESPACE,
    'targetEnvironment.namespace',
  );
  requireValue(
    result?.targetEnvironment?.kubectlContext,
    EXPECTED_CONTEXT,
    'targetEnvironment.kubectlContext',
  );

  requireValue(result?.liveMutationApproved, true, 'liveMutationApproved');
  requireValue(result?.liveMutationPerformed, true, 'liveMutationPerformed');
  requireValue(result?.mutationScope, 'veyviz-qa only', 'mutationScope');
  requireValue(result?.imageBuiltAndPushed, true, 'imageBuiltAndPushed');
  requireValue(result?.deploymentPatchedByDigest, true, 'deploymentPatchedByDigest');
  requireValue(result?.environmentPreserved, true, 'environmentPreserved');
  requireBooleanFalse(result?.alertSeedingPerformed, 'alertSeedingPerformed');
  requireBooleanFalse(result?.realNotificationSent, 'realNotificationSent');
  requireBooleanFalse(result?.publicMediaExposed, 'publicMediaExposed');
  requireBooleanFalse(result?.authOrTenantShortcutUsed, 'authOrTenantShortcutUsed');
  requireBooleanFalse(result?.secretValuesPrinted, 'secretValuesPrinted');
  requireBooleanFalse(result?.productionReady, 'productionReady');

  requireValue(
    result?.forbiddenActions?.alertSeedingPerformed,
    false,
    'forbiddenActions.alertSeedingPerformed',
  );
  requireValue(
    result?.forbiddenActions?.realNotificationSent,
    false,
    'forbiddenActions.realNotificationSent',
  );
  requireValue(
    result?.forbiddenActions?.publicMediaExposed,
    false,
    'forbiddenActions.publicMediaExposed',
  );
  requireValue(
    result?.forbiddenActions?.authOrTenantShortcutUsed,
    false,
    'forbiddenActions.authOrTenantShortcutUsed',
  );
  requireValue(
    result?.forbiddenActions?.productionReadySetTrue,
    false,
    'forbiddenActions.productionReadySetTrue',
  );
  requireValue(
    result?.forbiddenActions?.secretValuesPrinted,
    false,
    'forbiddenActions.secretValuesPrinted',
  );

  requireValue(result?.image?.repository, EXPECTED_REPOSITORY, 'image.repository');
  if (!/^phase-10g-r-[0-9a-f]{12}-[0-9]{14}$/.test(result?.image?.tag ?? '')) {
    errors.push('image.tag must be a Phase 10G-R git-and-time tag.');
  }
  requireSha256(result?.image?.digest, 'image.digest');

  requireValue(result?.kubernetes?.deployment, EXPECTED_SERVICE, 'kubernetes.deployment');
  requireValue(result?.kubernetes?.container, EXPECTED_SERVICE, 'kubernetes.container');
  requireValue(result?.kubernetes?.service, EXPECTED_SERVICE, 'kubernetes.service');
  requireValue(result?.kubernetes?.serviceType, 'ClusterIP', 'kubernetes.serviceType');
  requireImageRef(result?.kubernetes?.afterImage, result?.image?.digest, 'kubernetes.afterImage');
  if (result?.kubernetes?.beforeImage === result?.kubernetes?.afterImage) {
    errors.push('kubernetes.beforeImage and afterImage must differ.');
  }
  if (result?.kubernetes?.envSpecHashBefore !== result?.kubernetes?.envSpecHashAfter) {
    errors.push('environment must be preserved: envSpecHashBefore must equal envSpecHashAfter.');
  }
  requireValue(result?.kubernetes?.rollout?.status, 'success', 'kubernetes.rollout.status');
  requireValue(result?.kubernetes?.rollout?.readyReplicas, 1, 'kubernetes.rollout.readyReplicas');
  requireValue(
    result?.kubernetes?.runningPodImageProof?.ready,
    true,
    'kubernetes.runningPodImageProof.ready',
  );
  requireValue(
    result?.kubernetes?.runningPodImageProof?.imageID,
    result?.kubernetes?.afterImage,
    'kubernetes.runningPodImageProof.imageID',
  );

  requireHealth(result);
  requireValidations(result);

  const rollback = result?.rollback?.command ?? '';
  for (const fragment of [
    `--context ${EXPECTED_CONTEXT}`,
    `-n ${EXPECTED_NAMESPACE}`,
    'set image deployment/alerts-service',
    result?.kubernetes?.beforeImage ?? '',
    'rollout status deployment/alerts-service',
  ]) {
    if (!fragment || !rollback.includes(fragment)) {
      errors.push(`rollback.command must include ${fragment}.`);
    }
  }
}

function requireOnlyOwnedGitChanges() {
  if (process.env.PHASE_10GR_ENFORCE_OWNED_GIT !== '1') return;
  const result = spawnSync('git', ['status', '--porcelain=v1'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const changedPaths = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.slice(3))
    .filter(Boolean)
    .map((line) => line.replace(/^.* -> /, ''))
    .map((line) => normalize(line));

  for (const changedPath of changedPaths) {
    const allowed =
      ALLOWED_EXACT_CHANGED_PATHS.has(changedPath) ||
      ALLOWED_CHANGED_PREFIXES.some((prefix) => changedPath.startsWith(prefix));
    if (!allowed) errors.push(`Phase 10G-R changed non-owned path: ${changedPath}`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) requireArtifact(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);
requireOnlyOwnedGitChanges();

if (errors.length) {
  console.error('Phase 10G-R live alerts deep health rollout check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10G-R live alerts deep health rollout check passed.');
