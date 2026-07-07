import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const validatorPath = path.join(repoRoot, 'tools', 'gke', 'validate-operator-inputs.mjs');

test('plan mode accepts placeholder operator inputs', async () => {
  const inputPath = await writeFixture('operator-inputs-plan.yaml', placeholderYaml());

  const result = runValidator(inputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS operator input validation/);
  assert.match(result.stdout, /mode: plan/);
  assert.match(result.stdout, /blocked: 0/);
});

test('execute mode blocks placeholder operator inputs', async () => {
  const inputPath = await writeFixture('operator-inputs-execute.yaml', placeholderYaml());

  const result = runValidator(inputPath, '--mode', 'execute');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /FAIL operator input validation/);
  assert.match(result.stderr, /placeholder remains in execute mode/);
});

test('plan mode accepts Secret Manager naming convention metadata', async () => {
  const inputPath = await writeFixture(
    'operator-inputs-secret-convention.yaml',
    placeholderYaml().replace(
      'secretPathConvention: <SECRET_MANAGER_PATH_CONVENTION>',
      'secretPathConvention: veyviz-{env}-{service}-{name}',
    ),
  );

  const result = runValidator(inputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS operator input validation/);
});

test('plan mode rejects embedded secrets and service account JSON content', async () => {
  const serviceAccountJson = JSON.stringify({
    type: ['service', 'account'].join('_'),
    private_key: ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
  });
  const tokenLikeValue = ['not', 'a', 'placeholder', 'token'].join('-');
  const inputPath = await writeFixture(
    'operator-inputs-secret.yaml',
    placeholderYaml().replace(
      'secretPathConvention: <SECRET_MANAGER_PATH_CONVENTION>',
      [
        'secretPathConvention: <SECRET_MANAGER_PATH_CONVENTION>',
        `  serviceAccountJson: '${serviceAccountJson}'`,
        `  inlineToken: "${tokenLikeValue}"`,
      ].join('\n'),
    ),
  );

  const result = runValidator(inputPath, '--mode', 'plan');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /service account JSON/i);
  assert.match(result.stderr, /private key/i);
  assert.match(result.stderr, /secret-like value/i);
});

test('production execute requires explicit confirmation flags', async () => {
  const inputPath = await writeFixture(
    'operator-inputs-production.yaml',
    placeholderYaml().replace('environmentName: <ENVIRONMENT_NAME>', 'environmentName: production'),
  );

  const result = runValidator(inputPath, '--mode', 'execute');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /production mode requires --confirm-production/);
  assert.match(result.stderr, /production mode requires --confirm-cloud-mutation/);
});

function runValidator(...args) {
  return spawnSync(process.execPath, [validatorPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

async function writeFixture(fileName, contents) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyviz-operator-inputs-'));
  const filePath = path.join(dir, fileName);
  await fs.writeFile(filePath, contents, 'utf8');
  return filePath;
}

function placeholderYaml() {
  return `schemaVersion: phase3-operator-inputs/v1alpha1
environment:
  environmentName: <ENVIRONMENT_NAME>
  tenantProfile: <TENANT_PROFILE>
gcp:
  projectId: <GCP_PROJECT_ID>
  region: <GCP_REGION>
gke:
  clusterName: <GKE_CLUSTER_NAME>
artifactRegistry:
  location: <ARTIFACT_REGISTRY_LOCATION>
  repository: <ARTIFACT_REGISTRY_REPOSITORY>
imageRelease:
  tagPolicy: <IMAGE_TAG_POLICY>
  signingMode: <SIGNING_MODE>
  sbomMode: <SBOM_MODE>
  provenanceMode: <PROVENANCE_MODE>
dns:
  managedZone: <DNS_MANAGED_ZONE>
  appHostname: <APP_HOSTNAME>
  idpHostname: <IDP_HOSTNAME>
  machineIngressHostname: <MACHINE_INGRESS_HOSTNAME>
secretManager:
  secretPathConvention: <SECRET_MANAGER_PATH_CONVENTION>
wif:
  gsaNamingConvention: <WIF_GSA_NAMING_CONVENTION>
dataPlane:
  cloudSql:
    keycloakInstance: <CLOUD_SQL_KEYCLOAK_INSTANCE>
    forensicsInstance: <CLOUD_SQL_FORENSICS_INSTANCE>
  mongo:
    provider: <MONGO_PROVIDER>
    uriSource: <MONGO_URI_SOURCE>
  redis:
    instance: <REDIS_INSTANCE>
  gcs:
    alertsBucket: <GCS_ALERTS_BUCKET>
    watchlistBucket: <GCS_WATCHLIST_BUCKET>
    recordingsBucket: <GCS_RECORDINGS_BUCKET>
    reportsBucket: <GCS_REPORTS_BUCKET>
    forensicsBucket: <GCS_FORENSICS_BUCKET>
    veleroBucket: <GCS_VELERO_BUCKET>
ingress:
  certManagerIssuerMode: <CERT_MANAGER_ISSUER_MODE>
  gatewayMode: <INGRESS_GATEWAY_MODE>
media:
  turnEdgeMode: <TURN_EDGE_MODE>
`;
}
