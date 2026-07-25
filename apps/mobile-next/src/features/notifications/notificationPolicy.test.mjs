import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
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
// Node's own loader only strips TypeScript types unflagged from ~22.18/23.6
// onward, and this repo's declared floor is Node >=20.10.0. Cross-file
// relative imports are therefore transpiled and evaluated the same way the
// primary module above is, instead of asking Node's loader to resolve them.
const nodeRequire = createRequire(sourcePath);
const require = (specifier) => {
  if (!specifier.startsWith('.')) return nodeRequire(specifier);
  const depPath = path.resolve(path.dirname(sourcePath), `${specifier}.ts`);
  const depCompiled = ts.transpileModule(fs.readFileSync(depPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: depPath,
  }).outputText;
  const depModule = { exports: {} };
  vm.runInNewContext(
    depCompiled,
    { module: depModule, exports: depModule.exports, require: nodeRequire },
    { filename: depPath },
  );
  return depModule.exports;
};
vm.runInNewContext(
  compiled,
  { module, exports: module.exports, require },
  { filename: sourcePath },
);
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

test('names only a server-stated denial or expiry; a bare status just says it failed', () => {
  assert.equal(
    policy.notificationFailureMessage('HTTP_403'),
    'Notifications are not available for this account.',
  );
  assert.equal(
    policy.notificationFailureMessage('MOBILE_SESSION_EXPIRED'),
    'Your session has expired. Sign in again.',
  );
  assert.equal(
    policy.notificationFailureMessage('HTTP_401'),
    'Notifications could not be loaded. Retry.',
  );
  assert.equal(
    policy.notificationFailureMessage('HTTP_404'),
    'Notifications could not be loaded. Retry.',
  );
  assert.equal(
    policy.notificationFailureMessage('NETWORK_ERROR'),
    'Notifications could not be loaded. Check your connection and retry.',
  );
});

test('resolving one named notification that is gone says so; the inbox list never guesses that', () => {
  // The inbox list and the per-notification resolve action share this mapper.
  // A 404 resolving the inbox list means the route is wrong, not that
  // anything named is gone, so only the resolve-one caller may say so.
  assert.equal(
    policy.notificationFailureMessage('HTTP_404', 'This notification is no longer available.'),
    'This notification is no longer available.',
  );
  assert.equal(
    policy.notificationFailureMessage('HTTP_404'),
    'Notifications could not be loaded. Retry.',
  );
});
