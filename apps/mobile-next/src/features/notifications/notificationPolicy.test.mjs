import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'notificationPolicy.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
const policy = module.exports;

function notification(overrides = {}) {
  return {
    id: 'notification-1',
    type: 'alert',
    tenantId: 'tenant-a',
    title: 'Security alert requires review',
    message: 'Open the alert to review current authorized details.',
    source: 'Alerts',
    resource: { resourceType: 'alert', resourceId: 'alert-1' },
    scope: { cameraId: null },
    category: 'alert',
    severity: 'high',
    occurredAt: '2026-07-21T10:00:00.000Z',
    expiresAt: '2026-08-21T10:00:00.000Z',
    read: false,
    ...overrides,
  };
}

test('filters duplicates, malformed rows, expired rows and wrong-tenant rows', () => {
  const now = Date.parse('2026-07-22T10:00:00.000Z');
  const values = policy.validNotifications(
    [
      notification(),
      notification(),
      notification({ id: 'notification-2', tenantId: 'tenant-b' }),
      notification({ id: 'notification-3', expiresAt: '2026-07-20T10:00:00.000Z' }),
      notification({ id: 'bad id' }),
    ],
    'tenant-a',
    now,
  );
  assert.deepEqual(
    values.map((row) => row.id),
    ['notification-1'],
  );
});

test('resolves only an exact owner-authorized notification target', () => {
  const row = notification();
  const destination = policy.notificationDestination(
    { notification: row, target: { resourceType: 'alert', resourceId: 'alert-1' } },
    'tenant-a',
  );
  assert.equal(destination.pathname, '/alert/[alertId]');
  assert.equal(destination.params.alertId, 'alert-1');
  assert.equal(
    policy.notificationDestination(
      { notification: row, target: { resourceType: 'alert', resourceId: 'alert-other' } },
      'tenant-a',
    ),
    null,
  );
  assert.equal(
    policy.notificationDestination(
      { notification: row, target: { resourceType: 'alert', resourceId: 'alert-1' } },
      'tenant-b',
    ),
    null,
  );
});

test('expired and unsupported report-delivery targets never produce navigation', () => {
  assert.equal(
    policy.notificationDestination(
      {
        notification: notification({
          expiresAt: '2026-07-20T10:00:00.000Z',
        }),
        target: { resourceType: 'alert', resourceId: 'alert-1' },
      },
      'tenant-a',
      Date.parse('2026-07-22T10:00:00.000Z'),
    ),
    null,
  );
  const report = notification({
    id: 'notification-report',
    type: 'report-delivery',
    resource: { resourceType: 'report-delivery', resourceId: 'report-job-1' },
  });
  assert.equal(
    policy.notificationDestination(
      {
        notification: report,
        target: { resourceType: 'report-delivery', resourceId: 'report-job-1' },
      },
      'tenant-a',
    ),
    null,
  );
});

test('maps denied, expired, missing and retryable failures to user-safe wording', () => {
  assert.match(policy.notificationFailureMessage('HTTP_403'), /not available/i);
  assert.match(policy.notificationFailureMessage('HTTP_401'), /expired/i);
  assert.match(policy.notificationFailureMessage('HTTP_404'), /no longer available/i);
  assert.match(policy.notificationFailureMessage('NETWORK_ERROR'), /retry/i);
});
