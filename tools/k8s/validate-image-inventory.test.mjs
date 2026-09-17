import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  collectK8sImageInventory,
  validateInventoryDocument,
} from './validate-image-inventory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('collects Kubernetes workload image metadata from manifests and workspace packages', async () => {
  const inventory = await collectK8sImageInventory(repoRoot);
  const web = findWorkload(
    inventory,
    'Deployment',
    'web',
    'deploy/k8s/base/platform-core/web/deployment.yaml',
  );
  const keycloak = findWorkload(
    inventory,
    'Deployment',
    'keycloak',
    'deploy/k8s/base/platform-core/keycloak/deployment.yaml',
    'quay.io/keycloak/keycloak:24.0.4',
  );
  const keycloakCloudSqlProxy = findWorkload(
    inventory,
    'Deployment',
    'keycloak',
    'deploy/k8s/base/platform-core/keycloak/deployment.yaml',
    'gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3',
  );
  const runtimeController = findWorkload(
    inventory,
    'Deployment',
    'runtime-config-controller',
    'deploy/k8s/base/runtime-config-controller/deployment.yaml',
  );
  const deviceIdentity = findWorkload(
    inventory,
    'Deployment',
    'device-identity-service',
    'deploy/k8s/base/platform-core/device-identity/deployment.yaml',
  );
  const operationsLedger = findWorkload(
    inventory,
    'Deployment',
    'operations-ledger-service',
    'deploy/k8s/base/platform-core/operations-ledger/deployment.yaml',
  );
  const mobileExperience = findWorkload(
    inventory,
    'Deployment',
    'mobile-experience-service',
    'deploy/k8s/base/platform-core/mobile-experience/deployment.yaml',
  );

  assert.equal(inventory.length, 36);
  assert.equal(web.packageName, '@veyviz/web');
  assert.equal(web.dockerfilePath, 'apps/web/Dockerfile');
  assert.equal(web.buildCommand, 'pnpm --filter @veyviz/web run build');
  assert.equal(web.image, 'web:phase-1-scaffold');
  assert.equal(web.localSmokeFakeImage, true);
  assert.equal(web.realImageMissing, true);

  assert.equal(keycloak.packageName, 'external: quay.io/keycloak/keycloak');
  assert.equal(keycloak.dockerfilePath, 'n/a');
  assert.equal(keycloak.localSmokeFakeImage, true);
  assert.equal(keycloak.realImageMissing, false);

  assert.equal(
    keycloakCloudSqlProxy.packageName,
    'external: gcr.io/cloud-sql-connectors/cloud-sql-proxy',
  );
  assert.equal(keycloakCloudSqlProxy.dockerfilePath, 'n/a');
  assert.equal(keycloakCloudSqlProxy.localSmokeFakeImage, true);
  assert.equal(keycloakCloudSqlProxy.realImageMissing, false);

  assert.equal(runtimeController.packageName, '@veyviz/runtime-config-controller');
  assert.equal(runtimeController.dockerfilePath, 'services/runtime-config-controller/Dockerfile');
  assert.equal(
    runtimeController.buildCommand,
    'pnpm --filter @veyviz/runtime-config-controller run build',
  );
  assert.equal(runtimeController.localSmokeFakeImage, true);
  assert.equal(runtimeController.realImageMissing, true);

  assert.equal(deviceIdentity.packageName, '@veyviz/device-identity');
  assert.equal(deviceIdentity.dockerfilePath, 'services/device-identity/Dockerfile');
  assert.equal(deviceIdentity.buildCommand, 'pnpm --filter @veyviz/device-identity run build');
  assert.equal(deviceIdentity.localSmokeFakeImage, false);
  assert.equal(deviceIdentity.realImageMissing, true);

  assert.equal(operationsLedger.packageName, '@veyviz/operations-ledger');
  assert.equal(mobileExperience.packageName, '@veyviz/mobile-experience');
  assert.equal(
    mobileExperience.dockerfilePath,
    'services/mobile-experience/Dockerfile',
  );
  assert.equal(
    mobileExperience.buildCommand,
    'pnpm --filter @veyviz/mobile-experience run build',
  );
  assert.equal(operationsLedger.dockerfilePath, 'services/operations-ledger/Dockerfile');
  assert.equal(operationsLedger.buildCommand, 'pnpm --filter @veyviz/operations-ledger run build');
  assert.equal(operationsLedger.localSmokeFakeImage, false);
  assert.equal(operationsLedger.realImageMissing, true);
});

test('validates inventory document rows against current workload scan', async () => {
  const inventory = await collectK8sImageInventory(repoRoot);
  const completeDocument = [
    '| Workload | Manifest | Image | Local Smoke Fake | Real Image Missing |',
    '| --- | --- | --- | --- | --- |',
    ...inventory.map((entry) => {
      return `| ${entry.kind}/${entry.name} | \`${entry.manifestPath}\` | \`${entry.image}\` | ${entry.localSmokeFakeImage ? 'yes' : 'no'} | ${entry.realImageMissing ? 'yes' : 'no'} |`;
    }),
  ].join('\n');

  assert.deepEqual(validateInventoryDocument(completeDocument, inventory), []);

  const incompleteDocument = completeDocument.replace('Deployment/web', 'Deployment/web-missing');
  assert.match(
    validateInventoryDocument(incompleteDocument, inventory).join('\n'),
    /Deployment\/web/,
  );
});

function findWorkload(inventory, kind, name, manifestPath, image) {
  const found = inventory.find(
    (entry) =>
      entry.kind === kind &&
      entry.name === name &&
      entry.manifestPath === manifestPath &&
      (image === undefined || entry.image === image),
  );
  assert.ok(found, `missing ${kind}/${name} at ${manifestPath}${image ? ` with ${image}` : ''}`);
  return found;
}
