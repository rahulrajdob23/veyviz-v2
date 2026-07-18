import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canonicalProductHead,
  integrationCommit,
  isIntegrationPath,
  isOwnedPath,
  missingClaims,
} from './verify-release-evidence.mjs';

test('release verifier uses explicit mobile and canonical product anchors', () => {
  assert.match(integrationCommit, /^[0-9a-f]{40}$/u);
  assert.match(canonicalProductHead, /^[0-9a-f]{40}$/u);
  assert.notEqual(integrationCommit, canonicalProductHead);
});

test('worker ownership accepts only documented mobile release paths', () => {
  assert.equal(isOwnedPath('docs/mobile-v1/capability-matrix.md'), true);
  assert.equal(isOwnedPath('docs/mobile-v1/new-untracked-proof.md'), true);
  assert.equal(isOwnedPath('docs/mobile-release-readiness.md'), true);
  assert.equal(isOwnedPath('apps/mobile/README.md'), true);
  assert.equal(isOwnedPath('tools/mobile/verify-release-evidence.mjs'), true);
  assert.equal(isOwnedPath('tools/mobile/generate-sanitized-stitch-runtime.mjs'), false);
  assert.equal(isOwnedPath('tools/mobile/import-stitch-assets.mjs'), false);
  assert.equal(isOwnedPath('apps/mobile/App.tsx'), false);
  assert.equal(isOwnedPath('services/api-gateway/src/api/mobile/example.ts'), false);
});

test('integration ownership permits the intentional additive mobile slice only', () => {
  assert.equal(isIntegrationPath('apps/mobile/App.tsx'), true);
  assert.equal(isIntegrationPath('apps/mobile/assets/stitch-source/a02/code.html'), true);
  assert.equal(isIntegrationPath('tools/mobile/generate-sanitized-stitch-runtime.mjs'), true);
  assert.equal(isIntegrationPath('docs/mobile-v1/capability-matrix.md'), true);
  assert.equal(isIntegrationPath('pnpm-lock.yaml'), true);
  assert.equal(isIntegrationPath('apps/web/app/page.tsx'), false);
  assert.equal(isIntegrationPath('services/api-gateway/src/api/mobile/example.ts'), true);
  assert.equal(isIntegrationPath('services/mobile-experience/src/main.ts'), true);
  assert.equal(isIntegrationPath('services/mobile-experience/Dockerfile'), true);
  assert.equal(isIntegrationPath('services/recordings/src/domains/recording-exports/example.ts'), true);
  assert.equal(isIntegrationPath('deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml'), true);
  assert.equal(
    isIntegrationPath('deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml'),
    true,
  );
  assert.equal(isIntegrationPath('deploy/k8s/base/platform-core/mobile-experience/deployment.yaml'), true);
  assert.equal(isIntegrationPath('cloudbuild.mobile-experience-service.yaml'), true);
  assert.equal(isIntegrationPath('services/analytics/src/main.ts'), false);
  assert.equal(isIntegrationPath('keycloak/realm-demo.json'), false);
  assert.equal(isIntegrationPath('docker-compose.vm.yml'), true);
});

test('required authorization and no-go statements are complete', () => {
  const complete = [
    'Status: `NO_GO`',
    'superseded the earlier client-only restriction',
    '`mobile-experience` deployment source and the Gateway one-hop integration are present',
    'authenticated Gateway byte streaming are present',
    'credentialed KGF and Pukalakkatt UAT remain pending',
    'iOS, store, and push evidence remain pending',
    'two-tenant negative and live evidence remain pending',
  ].join('\n');
  assert.deepEqual(missingClaims(complete), []);
  assert.equal(missingClaims('historical implementation complete').length, 7);
});
