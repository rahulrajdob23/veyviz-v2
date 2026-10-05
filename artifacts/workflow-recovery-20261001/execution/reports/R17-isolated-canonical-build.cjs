'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { spawnSync, execFileSync } = require('node:child_process');
assert.equal(process.env.R17_BUILD_LEASE, 'granted', 'root canonical build lease required');
const root = 'E:/vw/wf-r17', primary = 'E:/vw/veyviz-mobile-app-v2';
const cli = path.join(primary, 'node_modules/@nestjs/cli/bin/nest.js');
assert(fs.existsSync(cli), 'reuse installed primary dependencies; no install');
const outputDir = path.join(root, '.r17-native-prep'); fs.mkdirSync(outputDir, { recursive: true });
const receipt = { sourceRoot: root, commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  startedAt: new Date().toISOString(), completed: false, services: [] };
for (const service of ['alerts', 'reports']) {
  const log = path.join(outputDir, `${service}-canonical-build.log`), fd = fs.openSync(log, 'w');
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', cli, 'build'], {
    cwd: path.join(root, 'services', service), env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' },
    stdio: ['ignore', fd, fd], timeout: 180000, windowsHide: true });
  fs.closeSync(fd);
  receipt.services.push({ service, exitCode: result.status, error: result.error?.message, log });
  fs.writeFileSync(path.join(outputDir, 'canonical-build.json'), JSON.stringify(receipt, null, 2));
  if (result.status !== 0) { console.error(`Isolated ${service} build failed: ${log}`); process.exit(1); }
}
receipt.completed = true; receipt.completedAt = new Date().toISOString();
fs.writeFileSync(path.join(outputDir, 'canonical-build.json'), JSON.stringify(receipt, null, 2));
console.log(path.join(outputDir, 'canonical-build.json'));
