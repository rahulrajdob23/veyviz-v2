import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../dist/api-gateway-commands.js';

test('Live continuation is bounded and retains the current site and authorization envelope', () => {
  const input = { tenantId: 'tenant-a', siteId: 'site-b',
    authContext: { principalIds: ['viewer-a'] }, page: { limit: 1000, cursor: 'opaque-cursor' } };
  const parsed = commands.parseApiGatewayCommandPayload('live.cameras', input);
  assert.deepEqual(parsed.page, input.page);
  assert.equal(parsed.siteId, input.siteId);
  assert.deepEqual(parsed.authContext, input.authContext);
  for (const page of [{ limit: 1001 }, { limit: 0 }, { limit: 1.5 }, { cursor: '' }]) {
    assert.throws(() => commands.parseApiGatewayCommandPayload('live.cameras', { ...input, page }));
  }
});

test('all LPR read envelopes preserve site and independently authorized camera scope', () => {
  for (const command of ['lpr.lnpr_events', 'lpr.lnpr_stats', 'lpr.visit_sessions', 'lpr.visit_summary',
    'analytics.lnpr_events', 'analytics.lnpr_stats', 'analytics.lpr_visit_sessions', 'analytics.lpr_visit_summary']) {
    const parsed = commands.parseApiGatewayCommandPayload(command, {
      tenantId: 'tenant-a', internalToken: 'contract-only-token', siteId: 'site-b',
      allowedCameraIds: ['camera-permitted'], cameraId: 'camera-requested',
    });
    assert.equal(parsed.siteId, 'site-b');
    assert.deepEqual(parsed.allowedCameraIds, ['camera-permitted']);
    assert.equal(parsed.cameraId, 'camera-requested');
    const legacy = commands.parseApiGatewayCommandPayload(command, { tenantId: 'tenant-a' });
    assert.equal(legacy.siteId, undefined);
    assert.throws(() => commands.parseApiGatewayCommandPayload(command, { tenantId: 'tenant-a', siteId: '' }));
  }
});
