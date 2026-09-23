import assert from 'node:assert/strict';
import test from 'node:test';
import { RecentMediaRoutes } from '../../dist/media/recent-routes.js';

test('route hints expire at five minutes and are isolated by caller identity', () => {
  const routes = new RecentMediaRoutes();
  routes.remember('tenant-a:connector-a:camera-a', 'cloud', 0);
  assert.equal(routes.preferred('tenant-a:connector-a:camera-a', 299999), 'cloud');
  assert.equal(routes.preferred('tenant-b:connector-a:camera-a', 1), undefined);
  assert.equal(routes.preferred('tenant-a:connector-a:camera-a', 300000), undefined);
});

test('network and route failure invalidations remove hints', () => {
  const routes = new RecentMediaRoutes();
  routes.remember('a', 'cloud');
  routes.remember('b', 'connector');
  routes.forget('a');
  assert.equal(routes.preferred('a'), undefined);
  assert.equal(routes.preferred('b'), 'connector');
  routes.clear();
  assert.equal(routes.preferred('b'), undefined);
});
