import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const readCommit = (commit, path) =>
  execFileSync('git', ['show', `${commit}:${path}`], {
    encoding: 'utf8',
  });

test('Checkback 3a ledger preserves every v1.3 gate without false PASS', async () => {
  const ledger = await read('docs/mobile-v1/checkback-3a-acceptance-ledger.csv');
  const rows = ledger.trim().split(/\r?\n/);
  assert.equal(rows.length, 28, 'header plus 27 v1.3 gates required');
  for (const gate of [
    'LIVE-LIFECYCLE-001',
    'WATCHLIST-SCORE-001',
    'DELIVERY-TRUTH-001',
    'LANGUAGE-001',
    'AUTH-001',
    'ANDROID-SIGNING-001',
  ]) assert.match(ledger, new RegExp(`^${gate},`, 'm'));
  assert.doesNotMatch(ledger, /,PASS,/);
});

test('rejected Live delta is exact and cannot be described as accepted', async () => {
  const evidence = await read('docs/mobile-v1/checkback-3a-track-f-evidence.md');
  for (const commit of ['27eaf05d', '7dc4f322', '19e28e64', 'f454339c'])
    assert.match(evidence, new RegExp(commit));
  assert.match(evidence, /forensic evidence only/);
  assert.match(evidence, /must not silently enter the release integration candidate/);
});

test('AiSensy dry run is test mode and never delivery evidence', async () => {
  const [evidence, prodValues, defaults, service, serviceTest] = await Promise.all([
    read('docs/mobile-v1/checkback-3a-track-f-evidence.md'),
    read('deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml'),
    read('deploy/helm/veyviz-hub/values.yaml'),
    Promise.resolve(readCommit('ee44c060', 'services/alerts/src/notification.service.ts')),
    read('services/alerts/src/notification.service.spec.ts'),
  ]);
  assert.match(prodValues, /alerts-whatsapp-provider: aisensy/);
  assert.match(prodValues, /alerts-aisensy-dry-run: 'true'/);
  assert.match(defaults, /alerts-aisensy-dry-run: 'true'/);
  assert.match(service, /if \(this\.aisensyConfig\.dryRun\)/);
  assert.match(service, /if \(this\.aisensyConfig\.dryRun\)[\s\S]*providerMessageId: undefined/);
  assert.doesNotMatch(service, /providerMessageId: `aisensy-dry-run:\$\{alertId\}`/);
  assert.match(serviceTest, /dry-runs AiSensy without calling fetch or Twilio/);
  for (const truth of [
    'Test mode — no message was sent.',
    'sent=false',
    'providerAccepted=false',
    'delivered=false',
    'read=false',
  ]) assert.ok(evidence.includes(truth), truth);
  assert.match(evidence, /Current release gate: \*\*FAIL\*\*/);
  assert.match(evidence, /No provider request was sent/);
});

test('AUTH signing and rollback remain honestly gated', async () => {
  const evidence = await read('docs/mobile-v1/checkback-3a-track-f-evidence.md');
  assert.match(evidence, /AUTH-001 remains PARTIAL and release-blocking/);
  assert.match(evidence, /ANDROID-SIGNING-001` is BLOCKED/);
  assert.match(evidence, /PLAN_AVAILABLE \/ REHEARSAL_NOT_RUN/);
  assert.match(evidence, /LIVE_LIFECYCLE_GATE_FAILED — OVERALL NOT_READY/);
});

test('parallel lane commits are source evidence and never runtime PASS', async () => {
  const [ledger, evidence] = await Promise.all([
    read('docs/mobile-v1/checkback-3a-acceptance-ledger.csv'),
    read('docs/mobile-v1/checkback-3a-track-f-evidence.md'),
  ]);
  for (const commit of [
    '15373df9', 'd237d521', 'ee44c060', 'a02a5891', '77d26a20',
    '9deb4312', 'eba145c4', 'b21e6e38',
  ]) assert.match(evidence + ledger, new RegExp(commit));
  assert.match(evidence, /parallel source heads, not one integrated release commit/);
  assert.match(evidence, /No runtime gate is marked\s+PASS from source evidence/);
  assert.doesNotMatch(ledger, /,PASS,/);
});
