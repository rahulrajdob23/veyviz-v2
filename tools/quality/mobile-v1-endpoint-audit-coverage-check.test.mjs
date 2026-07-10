import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assertRouteCompleteMutationAuditFixture,
  runMobileV1EndpointAuditCoverageCheck,
} from './mobile-v1-endpoint-audit-coverage-check.mjs';

test('mobile v1 endpoint audit coverage inventory gate passes', () => {
  const result = runMobileV1EndpointAuditCoverageCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 91);
});

test('mobile v1 endpoint audit coverage rejects missing protected mutation routes', () => {
  assert.throws(
    () =>
      assertRouteCompleteMutationAuditFixture(
        [
          { method: 'get', url: '/api/mobile/v1/dashboard' },
          { method: 'post', url: '/api/mobile/v1/auth/logout' },
          { method: 'delete', url: '/api/mobile/v1/devices/device-1' },
        ],
        [{ method: 'post', url: '/api/mobile/v1/auth/logout' }],
      ),
    /DELETE \/api\/mobile\/v1\/devices\/device-1/,
  );
});

test('mobile v1 endpoint audit coverage accepts route-complete mutation fixtures', () => {
  const result = assertRouteCompleteMutationAuditFixture(
    [
      { method: 'get', url: '/api/mobile/v1/dashboard' },
      { method: 'post', url: '/api/mobile/v1/auth/logout' },
      { method: 'patch', url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1' },
    ],
    [
      { method: 'post', url: '/api/mobile/v1/auth/logout' },
      { method: 'patch', url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1' },
    ],
  );

  assert.deepEqual(result, { checked: 3, mutationRoutes: 2 });
});