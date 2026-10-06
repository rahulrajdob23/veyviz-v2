'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { Linter } = require('eslint');
const crypto = require('node:crypto');
const linter = new Linter();
const files = fs.readdirSync(__dirname).filter(file => /^MR07-.*\.cjs$/.test(file));
for (const file of files) {
  const findings = linter.verify(fs.readFileSync(path.join(__dirname, file), 'utf8'), {
    parserOptions: { ecmaVersion: 2022 }, env: { node: true, es2022: true },
    rules: { 'no-undef': 'error' },
  });
  assert.equal(findings.length, 0, file + ':' + JSON.stringify(findings.map(row => ({ line: row.line, message: row.message }))));
}
const generated = fs.readFileSync(path.join(__dirname, 'MR07-owned-native-main-20261006.cjs'), 'utf8');
assert(!generated.includes("fs.writeFileSync(path.join(__dirname,'MR01-existing-client-"));
const hashes = Object.fromEntries(files.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, file))).digest('hex')]));
fs.writeFileSync(path.join(__dirname, 'MR07-readiness-20261006.json'), JSON.stringify({
  kind: 'MR07-owned-native-crash-reclaim-readiness', runtimeCalls: 0, files: hashes,
  command: 'rtk proxy node --max-old-space-size=128 artifacts/workflow-recovery-20261001/execution/machine-rules/MR07-owned-native-main-20261006.cjs --execute',
  memory: { freshFreeMiBRequired: 1536, mainHeapMiB: 128, senderAndColdHeapMiB: 96, nativeProcessLimitMiB: 256 },
  effects: { mongo: 'NEW workflow_mr07_replay_<uuid32>, retained for human tail', postgres: 'NEW workflow_mr07_identity_<uuid32>, template clone dropped in finally',
    ports: 'all native owners, TLS ingest, held-ACK proxy use ephemeral loopback ports', queue: 'native Mongo outbox only in owned namespace',
    credentials: 'retained genuine DPAPI machine certificate; original v1 .env.local.vm private inputs in memory',
    originalMongoAndPostgres: 'read-only raw/hash seals before and after', keycloak: 'none', redis: 'none', externalSends: 0,
    crash: 'owned sender SIGKILL after real Alerts reply is held; wait natural 30-second claim expiry; new sender replays same ID',
    notification: 'actual native delivery job/attempt, explicit AiSensy simulated dry-run', humanUi: 'held', familyAccepted: false },
  validation: { syntaxPassed: true, noUndefPassed: files.length, noMR01PointerWrites: true },
}, null, 2));
console.log(JSON.stringify({ validated: files.length, runtimeCalls: 0 }));
