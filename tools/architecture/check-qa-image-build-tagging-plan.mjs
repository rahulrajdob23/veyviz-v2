#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-image-build-tagging-plan.json';
const REPORT_PATH = 'docs/architecture/qa-image-build-tagging-plan.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_PHASE = '3K-L-PLAN';
const REQUIRED_REGISTRY_BASE = 'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa';

const REQUIRED_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  imageBuildExecuted: false,
  dockerPushExecuted: false,
  artifactRegistryIamChanged: false,
  containerScanningApiEnabledByThisPhase: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  registryBase: REQUIRED_REGISTRY_BASE,
  repositoryConfirmed: true,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_INITIAL_IMAGES = ['reports', 'api-gateway'];

const REQUIRED_IMAGE_VALUES = {
  reports: {
    imageName: 'reports',
    dockerfilePath: 'services/reports/Dockerfile',
    buildContext: '.',
    requiredForInitialReportsValidation: true,
    futureImageUriPattern: 'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/reports:qa-<git-sha>',
    buildExecuted: false,
    pushExecuted: false,
  },
  'api-gateway': {
    imageName: 'api-gateway',
    dockerfilePath: 'services/api-gateway/Dockerfile',
    buildContext: '.',
    requiredForInitialReportsValidation: true,
    futureImageUriPattern:
      'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway:qa-<git-sha>',
    buildExecuted: false,
    pushExecuted: false,
  },
};

const REQUIRED_IMAGE_TAG_POLICY = {
  primaryTag: 'qa-<git-sha>',
  latestAllowedForDeployment: false,
  digestRequiredAfterPush: true,
};

const REQUIRED_OPTIONAL_TAGS = ['qa-<yyyyMMdd-HHmm>', 'qa-phase3k-validation'];

const REQUIRED_FUTURE_IMAGE_BUILDER_IAM_PRECONDITION = {
  principal: 'veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com',
  role: 'roles/artifactregistry.writer',
  scope: 'projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa',
  grantedInThisPhase: false,
};

const REQUIRED_SBOM_AND_SCANNING_PLAN = {
  sbomRequiredBeforeDeploymentApproval: true,
  vulnerabilityScanStatusRequiredAfterPush: true,
  containerScanningApiEnablementRequiresSeparateApproval: true,
  scanGateSatisfiedByThisPhase: false,
};

const REQUIRED_ROLLBACK_PLAN = {
  previousDigestRequiredBeforeDeployment: true,
  newDigestRequiredAfterPush: true,
  rollbackUsesPreviousDigestOrTag: true,
  deleteRollbackImagesDuringValidation: false,
};

const REQUIRED_NOT_EXECUTED = [
  'NOT EXECUTED: docker build',
  'NOT EXECUTED: docker tag',
  'NOT EXECUTED: docker push',
  'NOT EXECUTED: docker login',
  'NOT EXECUTED: gcloud auth configure-docker',
  'NOT EXECUTED: gcloud artifacts repositories add-iam-policy-binding',
  'NOT EXECUTED: gcloud projects add-iam-policy-binding',
  'NOT EXECUTED: gcloud services enable containerscanning.googleapis.com',
  'NOT EXECUTED: kubectl apply',
  'NOT EXECUTED: helm upgrade',
  'NOT EXECUTED: terraform apply',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No Docker image was built',
  'No Docker image was tagged',
  'No Docker image was pushed',
  'No Docker registry login or configure-docker command was run',
  'No Artifact Registry IAM binding changed',
  'No Container Scanning API enablement occurred',
  'No deploy/apply occurred',
  'The latest tag is not allowed for deployment',
  'Image digests are required after future push',
  'SBOM is required before deployment approval',
  'Rollback uses the previous digest or tag',
  'No external AI/service-client/mTLS/Redis contract change',
  'Tenant semantics remain unchanged',
];

const MUTATION_AND_BUILD_COMMAND_FRAGMENTS = [
  'docker build',
  'docker tag',
  'docker push',
  'docker login',
  'gcloud auth configure-docker',
  'gcloud artifacts repositories add-iam-policy-binding',
  'gcloud projects add-iam-policy-binding',
  'gcloud services enable containerscanning.googleapis.com',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
];

const SECRET_LOOKING_REGEX_PROBE_FRAGMENTS = ['mongodb\\+srv://'];
// Regex probe source marker: mongodb\+srv://

const PRODUCTION_REFERENCE_SCAN_PATHS = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];

const FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const errors = [];

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function listFiles(path) {
  if (!existsSync(path)) {
    return [];
  }

  const stats = statSync(path);
  if (stats.isFile()) {
    return [path];
  }

  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }

    const childPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(childPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt|md|Dockerfile)$/.test(entry.name)) {
      files.push(childPath);
    } else if (entry.name === 'Dockerfile') {
      files.push(childPath);
    }
  }
  return files;
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 3K-L QA image build/tagging plan file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readRequiredJson(filePath, label) {
  const source = readRequiredFile(filePath);
  if (!source) {
    return undefined;
  }

  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${label} JSON is invalid at ${filePath}: ${error.message}`);
    return undefined;
  }
}

function requireExactValues(object, expectedValues, label) {
  if (!object) {
    return;
  }

  for (const [key, value] of Object.entries(expectedValues)) {
    if (object[key] !== value) {
      errors.push(`${label} must set ${key}: ${JSON.stringify(value)}.`);
    }
  }
}

function requireArrayIncludesAll(actual, required, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }

  for (const value of required) {
    if (!actual.includes(value)) {
      errors.push(`${label} must include ${value}.`);
    }
  }
}

function requireImageTagPolicy(plan) {
  requireExactValues(plan?.imageTagPolicy, REQUIRED_IMAGE_TAG_POLICY, 'imageTagPolicy');
  requireArrayIncludesAll(
    plan?.imageTagPolicy?.optionalTags,
    REQUIRED_OPTIONAL_TAGS,
    'optionalTags',
  );

  if (plan?.imageTagPolicy?.latestAllowedForDeployment !== false) {
    errors.push('latest tag must not be allowed for deployment.');
  }
  if (plan?.imageTagPolicy?.digestRequiredAfterPush !== true) {
    errors.push('digest must be required after push.');
  }
}

function requirePlannedImages(plan) {
  if (!Array.isArray(plan?.plannedImages)) {
    errors.push('plannedImages must be an array.');
    return;
  }

  const byName = new Map(plan.plannedImages.map((image) => [image?.imageName, image]));
  for (const imageName of REQUIRED_INITIAL_IMAGES) {
    requireExactValues(
      byName.get(imageName),
      REQUIRED_IMAGE_VALUES[imageName],
      `plannedImages.${imageName}`,
    );
  }
}

function requireDockerfiles(plan) {
  if (!Array.isArray(plan?.dockerfilesDiscovered)) {
    errors.push('dockerfilesDiscovered must be an array.');
    return;
  }

  for (const dockerfilePath of [
    'services/reports/Dockerfile',
    'services/api-gateway/Dockerfile',
    'apps/web/Dockerfile',
    'services/signaling/Dockerfile',
  ]) {
    const found = plan.dockerfilesDiscovered.some(
      (entry) => entry?.dockerfilePath === dockerfilePath,
    );
    if (!found) {
      errors.push(`dockerfilesDiscovered must include ${dockerfilePath}.`);
    }
  }
}

function requireNotExecuted(plan) {
  requireArrayIncludesAll(plan?.notExecuted, REQUIRED_NOT_EXECUTED, 'notExecuted');
}

function scanSecretLookingFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

function scanMutationAndBuildCommandReferences(filePath, source) {
  const lines = source.split(/\r?\n/);
  for (const command of MUTATION_AND_BUILD_COMMAND_FRAGMENTS) {
    for (const [index, line] of lines.entries()) {
      if (
        line.includes(command) &&
        !line.includes('NOT EXECUTED') &&
        !line.includes('notExecuted')
      ) {
        errors.push(
          `${filePath}:${index + 1} references build/mutation command without NOT EXECUTED marker: ${command}`,
        );
      }
    }
  }
}

function scanProductionReferences() {
  for (const guardedPath of PRODUCTION_REFERENCE_SCAN_PATHS) {
    for (const filePath of listFiles(guardedPath)) {
      const posixPath = toPosixPath(filePath);
      const source = readFileSync(filePath, 'utf8');
      for (const fragment of FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS) {
        if (source.includes(fragment)) {
          errors.push(`${fragment} must not appear in production/root path: ${posixPath}`);
        }
      }
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-L QA image build/tagging plan');

requireExactValues(plan, REQUIRED_VALUES, 'Phase 3K-L QA image build/tagging plan');
requireArrayIncludesAll(
  plan?.requiredForInitialReportsValidation,
  REQUIRED_INITIAL_IMAGES,
  'requiredForInitialReportsValidation',
);
requireImageTagPolicy(plan);
requirePlannedImages(plan);
requireDockerfiles(plan);
requireExactValues(
  plan?.futureImageBuilderIamPrecondition,
  REQUIRED_FUTURE_IMAGE_BUILDER_IAM_PRECONDITION,
  'futureImageBuilderIamPrecondition',
);
requireExactValues(
  plan?.sbomAndScanningPlan,
  REQUIRED_SBOM_AND_SCANNING_PLAN,
  'sbomAndScanningPlan',
);
requireExactValues(plan?.rollbackPlan, REQUIRED_ROLLBACK_PLAN, 'rollbackPlan');
requireNotExecuted(plan);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);
scanMutationAndBuildCommandReferences(ARTIFACT_PATH, artifactSource);
scanMutationAndBuildCommandReferences(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA image build/tagging plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA image build/tagging plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log('- plan only: true');
console.log('- image build executed: false');
console.log('- docker push executed: false');
console.log(`- registry base: ${REQUIRED_REGISTRY_BASE}`);
console.log(`- initial images: ${REQUIRED_INITIAL_IMAGES.join(', ')}`);
console.log('- latest tag allowed for deployment: false');
console.log('- digest required after push: true');
console.log('- SBOM required before deployment approval: true');
console.log('- production path scan passed: yes');
