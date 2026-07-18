#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const workerBase = 'c86110734fa64e373647aca8f568bc37fdf56bef';
export const integrationBase = '1ddd79aa4d2a7edcf0238b20004f2c5253bd95d1';
export const integrationCommit = 'aef85de387d87b116896bcdd9f12bbafedd355b2';
export const canonicalProductHead = 'f6a4da6bb8f6d3325f089644c42d3e46e4805ef2';

const requiredClaims = [
  'Status: `NO_GO`',
  'superseded the earlier client-only restriction',
  '`mobile-experience` deployment source and the Gateway one-hop integration are present',
  'authenticated Gateway byte streaming are present',
  'credentialed KGF and Pukalakkatt UAT remain pending',
  'iOS, store, and push evidence remain pending',
  'two-tenant negative and live evidence remain pending',
];

const requiredDocs = [
  'docs/mobile-v1/immutable-backend-reconciliation.md',
  'docs/mobile-v1/capability-matrix.md',
  'docs/mobile-v1/verification-lanes.md',
];

function runGit(args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args.join(' ')} failed`);
  return result.stdout.trim();
}

export function isOwnedPath(file) {
  const normalized = String(file).replaceAll('\\', '/');
  if (normalized === 'apps/mobile/README.md' || normalized === 'apps/mobile/RECOVERY_PROVENANCE.md')
    return true;
  if (normalized.startsWith('docs/mobile-v1/')) return true;
  if (/^docs\/mobile-[^/]*\.md$/u.test(normalized)) return true;
  if (!normalized.startsWith('tools/mobile/')) return false;
  const name = normalized.slice('tools/mobile/'.length);
  return name !== 'generate-sanitized-stitch-runtime.mjs' && !name.startsWith('import-');
}

export function isIntegrationPath(file) {
  const normalized = String(file).replaceAll('\\', '/');
  const exact = new Set([
    '.gitignore',
    '.gitattributes',
    'pnpm-lock.yaml',
    'context/CURRENT_TASK.md',
    'cloudbuild.images.yaml',
    'cloudbuild.mobile-experience-service.yaml',
    'artifacts/architecture/latest/architecture-inventory.json',
    'artifacts/architecture/latest/architecture-inventory.md',
    'libs/contracts/src/api-gateway-commands.ts',
    'libs/contracts/src/generated/internal-command-catalog.ts',
    'libs/contracts/src/index.ts',
    'libs/contracts/src/mobile-v1.ts',
    'services/api-gateway/src/api-domain.module.ts',
    'services/api-gateway/src/auth/legal-acceptance.guard.spec.ts',
    'services/api-gateway/src/auth/legal-acceptance.guard.ts',
    'services/api-gateway/src/auth/oidc.guard.ts',
    'services/api-gateway/src/auth/permissions.guard.spec.ts',
    'services/api-gateway/src/auth/permissions.guard.ts',
    'services/api-gateway/src/common/internal-command-contracts.spec.ts',
    'services/api-gateway/src/api/alerts/alerts.service.spec.ts',
    'services/api-gateway/src/api/alerts/alerts.service.ts',
    'services/api-gateway/src/api/recordings/recordings.service.spec.ts',
    'services/api-gateway/src/api/recordings/recordings.service.ts',
    'services/alerts/src/app.service.ts',
    'services/alerts/src/domains/alerts/alerts-owner-commands.spec.ts',
    'services/alerts/src/domains/alerts/alerts.controller.ts',
    'services/alerts/src/domains/alerts/alerts.service.ts',
    'services/alerts/src/models/alert.model.ts',
    'services/recordings/package.json',
    'services/recordings/Dockerfile',
    'services/recordings/src/bootstrap-microservice.ts',
    'services/recordings/src/bootstrap-microservice.spec.ts',
    'services/recordings/src/main.ts',
    'services/recordings/src/modules/recordings.module.ts',
    'services/recordings/src/modules/shared-domain-imports.ts',
    'services/recordings/src/services/storage.service.spec.ts',
    'services/recordings/src/services/storage.service.ts',
    'tools/architecture/generate-architecture-inventory.mjs',
    'tools/architecture/generate-architecture-inventory.test.mjs',
    'tools/deploy/helm-runtime-chart.test.mjs',
    'tools/deploy/render-helm-runtime-bundle.mjs',
    'tools/deploy/validate-cloudbuild-images.mjs',
    'tools/deploy/validate-product-deployment-config.test.mjs',
    'tools/k8s/build-local-application-images.ps1',
    'tools/k8s/build-local-application-images.test.mjs',
    'tools/k8s/validate-image-inventory.mjs',
    'tools/k8s/validate-image-inventory.test.mjs',
    'deploy/k8s/image-digests/phase3-placeholder-digests.yaml',
    'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
    'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json',
    'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
    'deploy/k8s/base/alerts/network-policy.yaml',
    'deploy/k8s/base/analytics/network-policy.yaml',
    'deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml',
    'deploy/k8s/base/platform-core/kustomization.yaml',
    'deploy/k8s/base/platform-core/network-policy.yaml',
    'deploy/k8s/base/recordings/network-policy.yaml',
    'deploy/k8s/base/recordings/recordings-service/configmap.yaml',
    'deploy/k8s/base/recordings/recordings-service/deployment.yaml',
    'deploy/k8s/base/recordings/recordings-service/service.yaml',
    'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
    'deploy/k8s/base/security/workload-identity/service-account-placeholders.yaml',
    'deploy/k8s/base/security/workload-identity/workload-identity-profile.yaml',
    'docker-compose.vm.yml',
    'docker/internal-http-pki/init.sh',
    'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/uat-golden-data-job.yaml',
    'deploy/helm/veyviz-hub/values.yaml',
  ]);
  if (exact.has(normalized)) return true;
  if (normalized.startsWith('apps/mobile/')) return true;
  if (normalized.startsWith('tools/mobile/')) return true;
  if (normalized.startsWith('docs/mobile-v1/')) return true;
  if (normalized.startsWith('services/api-gateway/src/api/mobile/')) return true;
  if (normalized.startsWith('services/mobile-experience/')) return true;
  if (normalized.startsWith('deploy/k8s/base/platform-core/mobile-experience/')) return true;
  if (normalized.startsWith('services/recordings/src/domains/recording-exports/')) return true;
  if (normalized.startsWith('services/recordings/src/models/recording-export-job.model')) return true;
  if (normalized.startsWith('services/recordings/src/services/recording-export')) return true;
  return /^docs\/mobile-[^/]*\.md$/u.test(normalized);
}

export function missingClaims(text) {
  return requiredClaims.filter((claim) => !text.includes(claim));
}

export function verifyRepository() {
  const failures = [];
  const mobileGatewayRoot = path.join(
    repoRoot,
    'services/api-gateway/src/api/mobile',
  );
  if (
    !fs.existsSync(mobileGatewayRoot) ||
    !fs.readdirSync(mobileGatewayRoot).some((name) => name.endsWith('.ts'))
  )
    failures.push(
      'Authorized additive scope is missing: no mobile API Gateway source is present.',
    );
  if (!fs.existsSync(path.join(repoRoot, 'services/mobile-experience/package.json')))
    failures.push(
      'Authorized additive scope is incomplete: services/mobile-experience is missing.',
    );

  const productionValues = path.join(
    repoRoot,
    'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
  );
  if (fs.existsSync(productionValues)) {
    const values = fs.readFileSync(productionValues, 'utf8');
    const mobileBlock = values.match(/^mobileApi:\r?\n(?<body>(?:^[ \t].*\r?\n?)*)/mu)?.groups?.body ?? '';
    if (!/^[ \t]+enabled:[ \t]+false[ \t]*$/mu.test(mobileBlock))
      failures.push('Production mobile API must remain disabled before release GO.');
    if (!/^[ \t]+allowedTenants:[ \t]+\[\][ \t]*$/mu.test(mobileBlock))
      failures.push('Production mobile tenant allowlist must remain empty before release GO.');
  }

  for (const relative of requiredDocs) {
    if (!fs.existsSync(path.join(repoRoot, relative)))
      failures.push(`Missing required document: ${relative}`);
  }

  const reconciliationPath = path.join(repoRoot, requiredDocs[0]);
  if (fs.existsSync(reconciliationPath)) {
    for (const claim of missingClaims(fs.readFileSync(reconciliationPath, 'utf8')))
      failures.push(`Missing required blocker claim: ${claim}`);
  }

  const changed = [
    ...runGit(['diff', '--name-only', integrationBase, integrationCommit]).split(/\r?\n/u),
    ...runGit(['diff', '--name-only', canonicalProductHead, '--']).split(/\r?\n/u),
    ...runGit(['ls-files', '--others', '--exclude-standard']).split(/\r?\n/u),
  ]
    .filter(Boolean)
    .filter((file, index, files) => files.indexOf(file) === index)
    .sort();
  const forbidden = changed.filter((file) => !isIntegrationPath(file));
  if (forbidden.length)
    failures.push(`Forbidden reconciliation paths changed: ${forbidden.join(', ')}`);

  return { failures, changed, checks: 6 + requiredDocs.length + requiredClaims.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = verifyRepository();
  if (result.failures.length) {
    for (const failure of result.failures) console.error(`FAIL: ${failure}`);
    process.exitCode = 1;
  } else {
    console.log(`mobile release evidence verifier PASSED (${result.checks} checks)`);
    console.log(`intentional additive changed paths: ${result.changed.length}`);
  }
}
