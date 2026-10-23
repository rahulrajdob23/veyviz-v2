import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../dist/api-gateway-commands.js';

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
