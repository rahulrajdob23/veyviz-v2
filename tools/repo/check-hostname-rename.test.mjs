import test from 'node:test';
import assert from 'node:assert/strict';

import { isExempt, scanEntries } from './check-hostname-rename.mjs';

// Built from parts so this fixture data is not itself a legacy reference.
const legacyApp = ['app', 'veyviz', 'com'].join('.');
const legacyIngest = ['ingest', 'veyviz', 'com'].join('.');
const renamedApp = ['hub', 'veyviz', 'com'].join('.');
const renamedIngest = ['hubingest', 'veyviz', 'com'].join('.');

test('fails on a planted legacy hostname in a functional file', () => {
  const hits = scanEntries([
    { file: 'deploy/helm/veyviz-hub/values.yaml', text: `  domain: ${legacyApp}\n` },
  ]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].file, 'deploy/helm/veyviz-hub/values.yaml');
  assert.equal(hits[0].line, 1);
});

test('fails on a planted legacy ingest hostname in a test file', () => {
  const hits = scanEntries([
    {
      file: 'apps/web/tests/e2e/prod-matrix.spec.ts',
      text: `const a = 1;\nconst base = 'https://${legacyIngest}/ingest-api';\n`,
    },
  ]);
  assert.deepEqual(
    hits.map((hit) => hit.line),
    [2],
  );
});

test('passes once the file carries only the renamed hostnames', () => {
  const hits = scanEntries([
    {
      file: 'deploy/helm/veyviz-hub/values.yaml',
      text: `  domain: ${renamedApp}\n  ingest: ${renamedIngest}\n`,
    },
  ]);
  assert.deepEqual(hits, []);
});

test('the renamed ingest hostname does not trip the legacy pattern', () => {
  // hubingest.veyviz.com ends with the legacy ingest hostname; a naive
  // substring check would report it forever.
  const hits = scanEntries([
    { file: 'deploy/terraform/envs/prod/variables.tf', text: `default = "${renamedIngest}"\n` },
  ]);
  assert.deepEqual(hits, []);
});

test('historical evidence is ignored even when it carries a legacy hostname', () => {
  const historical = [
    'artifacts/architecture/phase-9h-public-api-ingress-routing.json',
    'apps/web/artifacts/product-readiness/live-ai-rule-downstream-ui-proof.json',
    'logs/2026-04-18-lnpr-closeout-prod-deploy-and-verify.md',
    'docs/architecture/phase-9h-public-api-ingress-routing.md',
    'docs/product-readiness/live-uat-final-proof.md',
    'docs/vendor/ai-owned-api-team-return-review-2026-06-26.md',
    'context/CURRENT_TASK.md',
    'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
  ];
  for (const file of historical) {
    assert.equal(isExempt(file), true, `${file} should be exempt`);
  }
  const hits = scanEntries(
    historical.map((file) => ({ file, text: `https://${legacyApp}/api/healthz\n` })),
  );
  assert.deepEqual(hits, []);
});

test('a live document inside a historical directory is still required to rename', () => {
  for (const file of [
    'docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md',
    'docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md',
  ]) {
    assert.equal(isExempt(file), false, `${file} should not be exempt`);
    assert.equal(scanEntries([{ file, text: `Application: https://${legacyApp}\n` }]).length, 1);
  }
});
