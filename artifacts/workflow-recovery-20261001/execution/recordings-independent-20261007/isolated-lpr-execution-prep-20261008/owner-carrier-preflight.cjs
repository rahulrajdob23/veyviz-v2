const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const context = cp.execFileSync('kubectl', ['config', 'current-context'], { encoding: 'utf8', timeout: 10000 }).trim();
assert.match(context, /^gke_veyviz-staging_[^_]+_veyviz-staging-gke-asia-south1$/);
try {
  const data = JSON.parse(cp.execFileSync('kubectl', ['--context', context, '-n', 'veyviz-staging', 'get', 'pods', '-o', 'json'], { encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }));
  const pods = data.items.flatMap(pod => pod.spec.containers.filter(c => /api-gateway/.test(c.name)).map(c => ({
    name: pod.metadata.name, container: c.name, namespace: pod.metadata.namespace, phase: pod.status.phase,
    ready: pod.status.containerStatuses?.find(s => s.name === c.name)?.ready === true,
    imageId: pod.status.containerStatuses?.find(s => s.name === c.name)?.imageID,
    workingDir: c.workingDir ?? null,
    envReferences: (c.env ?? []).filter(e => /^(IAM_|DEVICE_IDENTITY_|INTERNAL_SERVICE_)/.test(e.name)).map(e => ({ name: e.name, source: e.valueFrom ? Object.keys(e.valueFrom)[0] : 'literal-present', configured: e.valueFrom != null || typeof e.value === 'string' && e.value.length > 0 })),
    mountNames: (c.volumeMounts ?? []).filter(m => /internal|pki|token|secret/.test(m.name)).map(m => m.name),
  })));
  const receipt = { at: new Date().toISOString(), target: 'veyviz-staging', matchesConfiguredContext: true, pods, ownerReadsExecuted: false, runtimeMutations: 0 };
  fs.writeFileSync(path.join(__dirname, 'owner-carrier-pods.actual.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt));
} catch (error) {
  fs.writeFileSync(path.join(__dirname, 'owner-carrier-pods.actual.json'), JSON.stringify({ at: new Date().toISOString(), target: 'veyviz-staging', getPodsFailed: true, processStatus: error.status ?? null, ownerReadsExecuted: false, runtimeMutations: 0 }, null, 2));
  console.error('Staging carrier discovery stopped; no credential-bearing stderr printed.'); process.exitCode = 1;
}
