import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMobileV1SecurityAuditMatrixSteps } from './mobile-v1-security-audit-matrix-check.mjs';

test('mobile v1 security audit matrix gate runs focused local API gateway coverage', () => {
  const steps = buildMobileV1SecurityAuditMatrixSteps();
  const commands = steps.map((step) => step.command).join('\n');

  assert.equal(steps.length, 1);
  assert.match(commands, /mobile-security-matrix\.spec\.ts/);
  assert.match(commands, /mobile-auth\.controller\.spec\.ts/);
  assert.match(commands, /mobile-auth\.service\.spec\.ts/);
  assert.match(commands, /mobile-core\.controller\.spec\.ts/);
  assert.match(commands, /mobile-runtime-guard-matrix\.spec\.ts/);
  assert.match(commands, /mobile-http-guard-matrix\.spec\.ts/);
  assert.match(commands, /mobile-camera-groups\.service\.spec\.ts/);
  assert.match(commands, /mobile-dashboard-composer\.service\.spec\.ts/);
  assert.match(commands, /mobile-devices\.controller\.spec\.ts/);
  assert.match(commands, /mobile-devices\.service\.spec\.ts/);
  assert.match(commands, /mobile-operations\.controller\.spec\.ts/);
  assert.match(commands, /mobile-operations\.service\.spec\.ts/);
  assert.match(commands, /mobile-push-delivery-worker\.service\.spec\.ts/);
  assert.match(commands, /mobile-push-fanout\.service\.spec\.ts/);
  assert.match(commands, /mobile-recording-exports\.service\.spec\.ts/);
  assert.match(commands, /mobile-recording-playback\.service\.spec\.ts/);
  assert.match(commands, /mobile-stream-token\.service\.spec\.ts/);
  assert.match(commands, /mobile-whep-proxy\.service\.spec\.ts/);
  assert.match(commands, /mobile-analytics-summary\.service\.spec\.ts/);
  assert.match(commands, /--runInBand/);
});
