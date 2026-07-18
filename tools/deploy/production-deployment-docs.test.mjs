import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const canonicalDocs = [
  'AGENTS.human.md',
  'AGENTS.md',
  'context/PROJECT.md',
  'context/RUNBOOK.md',
  'context/DECISIONS.md',
  'docs/terraform-helm-product-deployment.md',
  'docs/production-gke-terraform-helm-test-matrix.md',
];

const legacyVmDocs = [
  'deploy-vm.md',
  'docs/deploy-vm.md',
  'docs/deployment-guide.md',
  'docs/app-veyviz-com-deployment-profile.md',
  'docs/gcp-vm-new-project-tenant-deployment-runbook.md',
  'docs/mediamtx-vm-setup.md',
  'docs/loki-promtail-zero-to-hero-runbook.md',
];

test('canonical deployment docs identify the sole veyviz-product production path', () => {
  for (const file of canonicalDocs) {
    const text = readFileSync(file, 'utf8');
    assert.match(text, /veyviz-product/, `${file} must name the production project`);
    assert.match(text, /(?:Cloud Build|CloudBuild)/i, `${file} must name Cloud Build`);
    assert.match(text, /Terraform/i, `${file} must name Terraform`);
    assert.match(text, /Helm/i, `${file} must name Helm`);
  }
});

test('canonical deployment authority rejects retired production targets', () => {
  for (const file of canonicalDocs) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(
      text,
      /(?:Project|Cluster|Namespace|release|backend|values|target):?[^\n`]*`?(?:vevyiz-tenants|surveillance-demo-490508|veyviz-phase-3)/i,
      `${file} must not select a retired production target`,
    );
  }
});

test('VM deployment guides are visibly labeled as legacy or local validation only', () => {
  for (const file of legacyVmDocs) {
    const opening = readFileSync(file, 'utf8').split(/\r?\n/).slice(0, 12).join('\n');
    assert.match(opening, /legacy\/local validation only \(not production\)/i, file);
    assert.match(opening, /docs\/terraform-helm-product-deployment\.md/, file);
  }
});
