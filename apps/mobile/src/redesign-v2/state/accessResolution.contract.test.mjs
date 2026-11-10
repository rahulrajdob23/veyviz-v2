import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveAccess } = loadServiceModule('../redesign-v2/state/accessResolution.ts');

// resolveAccess builds arrays inside the vm realm the module loader runs in, so their
// Array prototype differs from this file's; JSON round-trip strips that before comparing,
// matching the idiom used by the other contract tests in src/services/*.contract.test.mjs
// and src/redesign-v2/state/resourceState.contract.test.mjs that compare vm-constructed values.
const plain = (value) => JSON.parse(JSON.stringify(value));

test('retains only the actual well-formed IAM access revision without granting permissions', () => {
  const revision='a'.repeat(64); assert.equal(resolveAccess({accessRevision:revision}).accessRevision,revision);
  for (const bad of [undefined,'',revision.toUpperCase(),' '+revision,'x'.repeat(64),1]) assert.equal(resolveAccess({accessRevision:bad}).accessRevision,undefined);
  assert.equal(resolveAccess({accessRevision:revision,roles:['admin']}).can('operations.events.review','camera-a'),false);
});

test('irreversible can requires an exact current grant and never roles, wildcard, read or prefixed aliases', () => {
  for (const payload of [null, {}, { roles: ['admin'], permissions: ['*'] }, { permissions: ['recording.files.read'] }, { scopedPermissions: ['site-a:recording.files.delete'] }]) {
    assert.equal(resolveAccess(payload).can('recording.files.delete'), false);
  }
  assert.equal(resolveAccess({ permissions: ['recording.files.delete'] }).can('recording.files.delete'), true);
  assert.equal(resolveAccess({ scopedPermissions: ['recording.files.delete'] }).can('recording.files.delete'), true);
  assert.equal(resolveAccess({ permissions: [] }).can('recording.files.delete'), false);
});
test('resource actions require the current camera map and cannot inherit another scoped camera or an unknown old profile', () => {
  const access = resolveAccess({ permissions: [], scopedPermissions: ['recording.files.delete'], permissionCameraIds: { 'recording.files.delete': ['canonical-a'] } });
  assert.equal(access.can('recording.files.delete', 'canonical-a'), true);
  assert.equal(access.can('recording.files.delete', 'canonical-b'), false);
  assert.equal(resolveAccess({ permissions: ['recording.files.delete'] }).can('recording.files.delete', 'canonical-a'), false);
  assert.equal(resolveAccess({ permissions: [], scopedPermissions: [], permissionCameraIds: { 'recording.files.delete': ['canonical-a'] } }).can('recording.files.delete', 'canonical-a'), false);
  assert.equal(resolveAccess({ permissions: ['recording.files.delete'], permissionCameraIds: { 'recording.files.delete': [] } }).can('recording.files.delete', 'canonical-a'), false);
});

test('every capability is permission-gated; nothing is free', () => {
  const none = resolveAccess({ permissions: [], scopedPermissions: [], roles: [] });
  assert.deepEqual(plain(none.granted), []);
});

test('permission-gated capabilities fail closed', () => {
  // The /me fixture in veyvizPorts.contract.test.mjs returns exactly this.
  const access = resolveAccess({
    principalType: 'user',
    principalIds: ['user-1'],
    roles: ['viewer'],
    permissions: [],
    scopedPermissions: [],
  });
  for (const gated of [
    'live',
    'recordings',
    'analytics',
    'lnpr',
    'watchlist',
    'notifications',
    'reports',
  ]) {
    assert.equal(access.granted.includes(gated), false, gated);
  }
  assert.equal(access.canAcknowledge, false);
  assert.equal(access.canTriage, false);
});

test('a missing or malformed access payload grants nothing gated', () => {
  for (const payload of [null, { permissions: 'nope' }]) {
    const granted = resolveAccess(payload).granted;
    assert.equal(granted.includes('live'), false);
    assert.equal(granted.includes('watchlist'), false);
  }
});

test('capabilities are granted by the real permission strings', () => {
  // mobile-experience.client.ts:39-53 - the actual catalogue, not invented names.
  const access = resolveAccess({
    permissions: ['camera.streams.read', 'recording.files.read', 'analytics.kpis.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(access.granted.includes('live'));
  assert.ok(access.granted.includes('recordings'));
  assert.ok(access.granted.includes('analytics'));
  assert.equal(access.granted.includes('lnpr'), false);
});

test('the live tab is gated by camera.streams.read, not camera.registry.read', () => {
  // mobile-live.controller.ts:91,112,133 guard /live/cameras, /live/sessions and
  // /live/preview-tickets with camera.streams.read. camera.registry.read opens only
  // GET /mobile/cameras (mobile-read.controller.ts:343). Granting Live on the registry
  // read hands the user a tab that 403s on every stream.
  const registryOnly = resolveAccess({
    permissions: ['camera.registry.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(registryOnly.granted.includes('live'), false);

  const streams = resolveAccess({
    permissions: ['camera.streams.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(streams.granted.includes('live'));
});

test('a wildcard permission grants every capability', () => {
  // mobile-experience.service.ts:1419 and :1436 both test permission === '*'.
  // An administrator holds it, and without this branch boots into an app with
  // every tab disabled.
  const admin = resolveAccess({ permissions: ['*'], scopedPermissions: [], roles: ['admin'] });
  for (const name of [
    'live',
    'recordings',
    'analytics',
    'lnpr',
    'watchlist',
    'notifications',
    'reports',
  ]) {
    assert.ok(admin.granted.includes(name), name);
  }
  assert.equal(admin.canAcknowledge, true);
  assert.equal(admin.canTriage, true);
});

test('watchlist needs both the watchlist grant and the alert read', () => {
  // No mobile route enforces watchlist.matches.read; the screen reads getAlerts,
  // which needs alerts.alerts.read. Either one alone yields a screen that cannot load.
  const grantOnly = resolveAccess({
    permissions: ['watchlist.matches.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(grantOnly.granted.includes('watchlist'), false);

  const both = resolveAccess({
    permissions: ['watchlist.matches.read', 'alerts.alerts.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(both.granted.includes('watchlist'));
});

test('notifications and reports are gated by alerts.alerts.read', () => {
  // mobile-read.controller.ts:148,170,192,214 - /mobile/notifications requires it.
  const access = resolveAccess({
    permissions: ['alerts.alerts.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(access.granted.includes('notifications'));
  assert.ok(access.granted.includes('reports'));
});

test('a scoped permission grants the same capability as an unscoped one', () => {
  // resolveScopedPermissionsInAnyScope (permissions-resolver.service.ts:261-301)
  // returns a plain subset of the catalogue with no scope prefix. The prefix
  // stripping below is defensive only.
  const access = resolveAccess({
    permissions: [],
    scopedPermissions: ['recording.files.read'],
    roles: [],
  });
  assert.ok(access.granted.includes('recordings'));
});

test('writing is separate from reading', () => {
  const viewer = resolveAccess({
    permissions: ['alerts.alerts.read', 'analytics.lnpr.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(viewer.canAcknowledge, false);
  assert.equal(viewer.canTriage, false);

  const operator = resolveAccess({
    permissions: ['alerts.alerts.write', 'lpr.visits.annotate'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(operator.canAcknowledge, true);
  assert.equal(operator.canTriage, true);
});

test('matching is case-insensitive', () => {
  const access = resolveAccess({
    permissions: ['CAMERA.STREAMS.READ', 'Alerts.Alerts.Write'],
    scopedPermissions: [],
    roles: [],
  });
  assert.ok(access.granted.includes('live'));
  assert.equal(access.canAcknowledge, true);
});

test('an unrelated permission grants nothing by accident', () => {
  const access = resolveAccess({
    permissions: ['billing.invoices.read'],
    scopedPermissions: [],
    roles: [],
  });
  assert.equal(access.granted.includes('live'), false);
  assert.equal(access.granted.includes('analytics'), false);
});
