import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONNECTOR_PEER_READ_PERMISSION,
  resolveConnectorJoin,
  resolveConnectorPeer,
} from './connector-peer-authority.ts';

const base = {
  authorizedResourceId: 'cam-01',
  tenantId: 'kgf-studio',
  cameraId: 'cam-01',
  principalPermissions: ['camera.streams.read'],
};

test('the permission asked for is the one in the canonical catalog', () => {
  // libs/shared/src/domain/permission-catalog.ts spells this camera.streams.read.
  // A permission this service invents on its own can never be granted, so the
  // door would be permanently shut with no error naming why.
  assert.equal(CONNECTOR_PEER_READ_PERMISSION, 'camera.streams.read');
});

test('introduces a principal who may read live streams', () => {
  assert.deepEqual(resolveConnectorPeer(base), {
    allowed: true,
    room: 'connector:kgf-studio:cam-01',
  });
});

test('tenant permission alone never grants a camera introduction', () => {
  assert.equal(resolveConnectorPeer({ ...base, authorizedResourceId: undefined }).allowed, false);
  assert.equal(
    resolveConnectorPeer({ ...base, authorizedResourceId: 'other-camera' }).allowed,
    false,
  );
});

test('refuses a principal without the permission', () => {
  assert.deepEqual(resolveConnectorPeer({ ...base, principalPermissions: [] }), {
    allowed: false,
    reason: 'permission_denied',
  });
});

test('refuses a principal holding some other permission', () => {
  assert.deepEqual(
    resolveConnectorPeer({ ...base, principalPermissions: ['camera.registry.read'] }),
    { allowed: false, reason: 'permission_denied' },
  );
});

test('refuses when the tenant is missing', () => {
  // A blank tenant would build the room name "connector::cam-01", which two
  // different tenants could both land in.
  assert.deepEqual(resolveConnectorPeer({ ...base, tenantId: '  ' }), {
    allowed: false,
    reason: 'tenant_required',
  });
});

test('refuses when the camera is missing', () => {
  assert.deepEqual(resolveConnectorPeer({ ...base, cameraId: '' }), {
    allowed: false,
    reason: 'camera_required',
  });
});

test('refuses a camera id that would escape the room namespace', () => {
  assert.deepEqual(resolveConnectorPeer({ ...base, cameraId: 'cam-01:*' }), {
    allowed: false,
    reason: 'camera_invalid',
  });
});

test('refuses a tenant id that would escape the room namespace', () => {
  assert.deepEqual(resolveConnectorPeer({ ...base, tenantId: 'kgf-studio:*' }), {
    allowed: false,
    reason: 'tenant_invalid',
  });
});

test('refuses when the permission list is not a list', () => {
  // An absent or malformed permission claim must read as "no permissions", not
  // as "check skipped". This is the shape a missing ticket claim arrives in.
  assert.deepEqual(
    resolveConnectorPeer({ ...base, principalPermissions: undefined as unknown as string[] }),
    { allowed: false, reason: 'permission_denied' },
  );
});

const joinBase = {
  authorizedResourceId: 'cam-01',
  tenantId: 'kgf-studio',
  principalPermissions: ['camera.streams.read'],
};

test('an ordinary room join is not a connector join and is left alone', () => {
  assert.deepEqual(
    resolveConnectorJoin({ ...joinBase, room: 'cam-01', peerType: undefined, cameraId: undefined }),
    { connector: false },
  );
});

test('a peerType of connector is authorised against the camera it names', () => {
  assert.deepEqual(
    resolveConnectorJoin({
      ...joinBase,
      room: 'anything',
      peerType: 'connector',
      cameraId: 'cam-01',
    }),
    { connector: true, decision: { allowed: true, room: 'connector:kgf-studio:cam-01' } },
  );
});

test('a connector room name is authorised even when peerType is omitted', () => {
  // Otherwise the check is opt-in: a client that simply leaves peerType out
  // joins the connector room unchecked, which is the whole hole this closes.
  assert.deepEqual(
    resolveConnectorJoin({
      ...joinBase,
      room: 'connector:kgf-studio:cam-01',
      peerType: undefined,
      cameraId: undefined,
    }),
    { connector: true, decision: { allowed: true, room: 'connector:kgf-studio:cam-01' } },
  );
});

test('a connector room join without the permission is refused', () => {
  assert.deepEqual(
    resolveConnectorJoin({
      tenantId: 'kgf-studio',
      principalPermissions: [],
      room: 'connector:kgf-studio:cam-01',
      peerType: undefined,
      cameraId: undefined,
    }),
    { connector: true, decision: { allowed: false, reason: 'permission_denied' } },
  );
});

test('a connector room naming another tenant is refused, never silently rewritten', () => {
  assert.deepEqual(
    resolveConnectorJoin({
      ...joinBase,
      room: 'connector:other-tenant:cam-01',
      peerType: undefined,
      cameraId: undefined,
    }),
    { connector: true, decision: { allowed: false, reason: 'tenant_mismatch' } },
  );
});

test('a malformed connector room is refused rather than parsed loosely', () => {
  // "connector:cam-01" has no tenant segment. Reading it as a tenant-less room
  // would put two tenants' cameras in one place.
  assert.deepEqual(
    resolveConnectorJoin({
      ...joinBase,
      room: 'connector:cam-01',
      peerType: undefined,
      cameraId: undefined,
    }),
    { connector: true, decision: { allowed: false, reason: 'camera_required' } },
  );
});

test('a peerType of connector with no camera id is refused', () => {
  assert.deepEqual(
    resolveConnectorJoin({ ...joinBase, room: 'cam-01', peerType: 'connector', cameraId: '' }),
    { connector: true, decision: { allowed: false, reason: 'camera_required' } },
  );
});

test('an authorised connector join is pinned to the room the authority computed', () => {
  // The client asks for one room and names another camera. It gets the room its
  // permission actually covers, not the one it asked for.
  const outcome = resolveConnectorJoin({
    ...joinBase,
    room: 'connector:kgf-studio:cam-99',
    peerType: 'connector',
    cameraId: 'cam-01',
  });
  assert.deepEqual(outcome, {
    connector: true,
    decision: { allowed: false, reason: 'camera_mismatch' },
  });
});
