import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const scriptPath = path.join(repoRoot, 'tools/k8s/run-runtime-config-controller-live-validation.ps1');
const docsPath = path.join(repoRoot, 'docs/k8s-runtime-config-controller.md');

test('runtime-config-controller live validation script is namespace-scoped and guarded', async () => {
  const script = await readFile(scriptPath, 'utf8');

  assert.match(script, /\[string\]\$Namespace\s*=\s*"veyviz-runtime-config-smoke"/);
  assert.match(script, /\[switch\]\$Apply/);
  assert.match(script, /function Test-BlockedKubeContext/);
  assert.match(script, /function Test-SafeValidationNamespace/);
  assert.match(script, /Refusing to apply runtime-config-controller validation to blocked context/);
  assert.match(script, /Refusing to apply runtime-config-controller validation to namespace/);

  for (const [resource, variableName] of [
    ['deploy/k8s/base/runtime-config', 'runtimeConfigBase'],
    ['deploy/k8s/base/runtime-config-controller', 'controllerBase'],
  ]) {
    assert.match(
      script,
      new RegExp(`\\$${variableName}\\s*=\\s*"${escapeRegExp(resource)}"`),
      `missing path variable for ${resource}`,
    );
    assert.match(
      script,
      new RegExp(`apply[\\s\\S]*--dry-run=server[\\s\\S]*-n[\\s\\S]*\\$Namespace[\\s\\S]*-k[\\s\\S]*\\$${variableName}`),
      `missing server-side dry-run for ${resource}`,
    );
    assert.match(
      script,
      new RegExp(`apply[\\s\\S]*-n[\\s\\S]*\\$Namespace[\\s\\S]*-k[\\s\\S]*\\$${variableName}`),
      `missing namespace-scoped apply for ${resource}`,
    );
  }

  for (const check of [
    ['get', 'configmap/runtime-config-request', 'yes'],
    ['patch', 'configmap/runtime-config-request', 'no'],
    ['update', 'configmap/runtime-config-status', 'yes'],
    ['patch', 'configmap/runtime-config-status', 'yes'],
    ['update', 'configmap/runtime-config-mqtt-acl', 'yes'],
    ['update', 'configmap/runtime-config-processor-cameras', 'yes'],
    ['update', 'configmap/runtime-config-live-transcoder-cameras', 'yes'],
    ['patch', 'deployment/cloud-processor', 'yes'],
    ['patch', 'deployment/live-transcoder', 'yes'],
    ['patch', 'statefulset/vernemq', 'yes'],
    ['list', 'configmaps', 'no'],
    ['watch', 'configmaps', 'no'],
    ['delete', 'configmap/runtime-config-status', 'no'],
    ['get', 'secrets', 'no'],
    ['patch', 'deployment/other-workload', 'no'],
    ['patch', 'statefulset/other-workload', 'no'],
    ['create', 'clusterrole/runtime-config-controller', 'no'],
  ]) {
    const [verb, resource, expected] = check;
    assert.match(
      script,
      new RegExp(
        `Verb\\s*=\\s*"${escapeRegExp(verb)}"[\\s\\S]*Resource\\s*=\\s*"${escapeRegExp(resource)}"[\\s\\S]*Expected\\s*=\\s*"${expected}"`,
      ),
      `missing can-i ${verb} ${resource} => ${expected}`,
    );
  }

  for (const smokeMarker of [
    'Patch = "request"',
    'Patch = "generated-acl"',
    'Patch = "generated-processor"',
    'Patch = "generated-transcoder"',
    'Patch = "status-ready"',
    'Patch = "status-degraded"',
    'LiveSmokeRequest',
    'LiveSmokeStatus',
    'LiveSmokeDegraded',
  ]) {
    assert.match(script, new RegExp(escapeRegExp(smokeMarker)), `missing ${smokeMarker}`);
  }
});

test('runtime-config-controller runbook links the live validation script and remaining gap', async () => {
  const docs = await readFile(docsPath, 'utf8');

  assert.match(docs, /tools\/k8s\/run-runtime-config-controller-live-validation\.ps1/);
  assert.match(docs, /-Apply/);
  assert.match(docs, /request ConfigMap patch smoke/i);
  assert.match(docs, /generated ConfigMap update smoke/i);
  assert.match(docs, /status ConfigMap update smoke/i);
  assert.match(docs, /degraded status smoke/i);
  assert.match(docs, /does not prove the real controller reconcile loop/i);
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
