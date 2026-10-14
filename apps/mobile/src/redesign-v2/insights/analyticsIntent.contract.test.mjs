import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { analyticsMatchesRequest, analyticsAlertIntent } = loadServiceModule('../redesign-v2/insights/analyticsIntent.ts');
const data = { scope: { tenantId: 'tenant-a', siteId: 'site-a', window: '7d', from: '2026-10-07T00:00:00Z', to: '2026-10-14T00:00:00Z' } };

test('requested analytics tenant, site and window bind the response before display', () => {
  assert.equal(analyticsMatchesRequest(data, 'tenant-a', 'site-a', '7d'), true);
  for (const args of [[undefined, 'site-a', '7d'], ['tenant-b', 'site-a', '7d'], ['tenant-a', 'site-b', '7d'], ['tenant-a', 'site-a', '30d']]) {
    assert.equal(analyticsMatchesRequest(data, ...args), false);
  }
});

test('alert drilldown preserves answered raw-event unit, exact window and site with no stale status', () => {
  const intent = analyticsAlertIntent(data);
  assert.equal(intent.view, 'events');
  assert.equal(intent.siteId, 'site-a');
  assert.equal(intent.from, Date.parse(data.scope.from));
  assert.equal(intent.to, Date.parse(data.scope.to));
  assert.equal(intent.status, undefined);
  assert.equal(intent.cameraId, undefined);
  for (const scope of [{ ...data.scope, siteId: null }, { ...data.scope, from: 'bad' }, { ...data.scope, to: data.scope.from }]) {
    assert.equal(analyticsAlertIntent({ scope }), null);
  }
});
