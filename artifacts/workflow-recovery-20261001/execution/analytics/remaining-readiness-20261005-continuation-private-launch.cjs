'use strict';
// Process-only inheritance of two existing keys; the approved runner owns all checks.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..');
const parsed = require('dotenv').parse(fs.readFileSync('E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm'));
const env = { ...process.env, ANALYTICS_RUN_PACKET: path.join(__dirname, 'remaining-readiness-20261005-continuation-run-packet.json'), W06_RUNTIME_GATE: 'ready' };
for (const key of ['INTERNAL_SERVICE_TOKEN', 'WS_TICKET_SECRET']) {
  assert(typeof parsed[key] === 'string' && parsed[key].length >= 16, 'existing_key_required:' + key);
  env[key] = parsed[key];
}
const child = spawn(process.execPath, ['--max-old-space-size=512', path.join(__dirname, 'remaining-readiness-20261005-checkpoint-tail.cjs'), ...process.argv.slice(2)], { cwd: root, env, windowsHide: true, stdio: 'inherit' });
for (const key of Object.keys(parsed)) delete parsed[key];
for (const key of ['INTERNAL_SERVICE_TOKEN', 'WS_TICKET_SECRET']) delete env[key];
child.once('error', error => { console.error(error.name); process.exitCode = 1; });
child.once('close', code => { process.exitCode = code ?? 1; });
