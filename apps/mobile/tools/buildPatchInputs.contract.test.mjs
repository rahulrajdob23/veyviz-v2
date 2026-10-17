import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const expected = ["apps/web/Dockerfile","services/alerts/Dockerfile","services/analytics/Dockerfile","services/api-gateway/Dockerfile","services/device-identity/Dockerfile","services/forensics/Dockerfile","services/iam/Dockerfile","services/integration-dispatcher/Dockerfile","services/integration-hub/Dockerfile","services/legal/Dockerfile","services/legal/Dockerfile.pilot","services/lpr/Dockerfile","services/mobile-experience/Dockerfile","services/mqtt-bridge/Dockerfile","services/operations-ledger/Dockerfile","services/policy-audit/Dockerfile","services/policy-audit/Dockerfile.pilot","services/recordings/Dockerfile","services/redis-publisher-bridge/Dockerfile","services/redis-publisher-lifecycle/Dockerfile","services/reports/Dockerfile","services/runtime-config-controller/Dockerfile","services/runtime-config-refresher/Dockerfile","services/signaling/Dockerfile","services/tenancy/Dockerfile","services/topology/Dockerfile","services/watchlist/Dockerfile"];
const rootCopy = /^COPY pnpm-lock\.yaml pnpm-workspace\.yaml package\.json \.\/\r?$/m;

test('every tracked Dockerfile caller of the patched root manifest copies patches before filtered installation', () => {
  const tracked = execFileSync('git', ['ls-files', '--', '*Dockerfile*'], { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
  const actual = [];
  for (const relative of tracked) {
    const source = fs.readFileSync(path.join(root, relative), 'utf8');
    if (!rootCopy.test(source)) continue;
    actual.push(relative);
    assert.match(source, /^COPY pnpm-lock\.yaml pnpm-workspace\.yaml package\.json \.\/\r?\nCOPY patches \.\/patches\r?$/m, relative);
    const install = source.search(/\bpnpm install\b/);
    assert.ok(install > source.indexOf('COPY patches ./patches'), relative + ' must copy patches before install');
  }
  assert.deepEqual(actual.sort(), [...expected].sort(), 'Caller inventory changed; review each added/removed Dockerfile explicitly');
});

test('the pinned patch input exists and Docker context patterns keep its directory and bytes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const patch = manifest.pnpm?.patchedDependencies?.['expo-video@3.0.16'];
  assert.equal(patch, 'patches/expo-video@3.0.16.patch');
  assert.ok(fs.readFileSync(path.join(root, patch), 'utf8').includes('diff --git '));
  assert.notEqual(manifest.pnpm.allowNonAppliedPatches, true, 'Do not waive missing patch application globally');
  const rules = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  for (const input of ['patches', patch]) {
    let excluded = false;
    for (const line of rules) {
      const negated = line.startsWith('!');
      const pattern = (negated ? line.slice(1) : line).replace(/^\//, '').replace(/\/$/, '');
      const expression = pattern.split('**').map(part => part.split('*').map(piece => piece.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
      const matcher = new RegExp((pattern.includes('/') ? '^' : '(?:^|/)') + expression + '(?:/.*)?$');
      if (matcher.test(input)) excluded = !negated;
    }
    assert.equal(excluded, false, '.dockerignore excludes ' + input);
  }
});