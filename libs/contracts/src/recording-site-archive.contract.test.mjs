import test from 'node:test';
import assert from 'node:assert/strict';
import contracts from '../dist/index.js';
import commands from '../dist/api-gateway-commands.js';
import catalog from '../dist/generated/internal-command-catalog.js';

const { RECORDING_SITE_ARCHIVE_COMMAND: command, RecordingsSiteArchiveRequestSchema: request,
  RecordingsSiteArchiveReplySchema: reply } = contracts;
const scope = { tenantId: 'tenant-a', siteId: 'site-a' };
const authenticated = { ...scope, internalToken: 'contract-only-token' };

test('archive command is exported, registered and uses its authenticated payload schema', () => {
  assert.equal(command, 'recordings.site.archive');
  assert.equal(catalog.isInternalCommandName(command), true);
  assert.deepEqual(commands.parseApiGatewayCommandPayload(command, authenticated), authenticated);
  for (const input of [scope, { ...authenticated, internalToken: '' }, { ...authenticated, internalToken: ' ' }])
    assert.throws(() => commands.parseApiGatewayCommandPayload(command, input));
  const source = catalog.INTERNAL_COMMAND_SOURCES.find((entry) => entry.command === command);
  assert.deepEqual(source.handlers, ['services/recordings/src/domains/recordings/recordings.controller.ts']);
});

test('archive rejects noncanonical tenant/site identity instead of silently normalizing authority', () => {
  for (const key of ['tenantId', 'siteId']) {
    for (const value of ['', ' ', ' tenant-a', 'tenant-a ', null, 123, 'x'.repeat(257)]) {
      assert.throws(() => request.parse({ ...authenticated, [key]: value }));
      assert.throws(() => reply.parse({ ...scope, state: 'applied', uploadsExpireAt: 0, [key]: value }));
    }
  }
});

test('archive reply requires explicit scoped state and an exact safe absolute expiry', () => {
  for (const state of ['pending', 'applied'])
    for (const uploadsExpireAt of [0, 1780000000000, Number.MAX_SAFE_INTEGER])
      assert.deepEqual(reply.parse({ ...scope, state, uploadsExpireAt }), { ...scope, state, uploadsExpireAt });
  for (const uploadsExpireAt of [-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, '0', null, undefined])
    assert.throws(() => reply.parse({ ...scope, state: 'applied', uploadsExpireAt }));
  for (const input of [scope, { ...scope, state: 'stopped', uploadsExpireAt: 0 },
    { state: 'applied', uploadsExpireAt: 0 }, { ...scope, state: 'applied' }]) assert.throws(() => reply.parse(input));
});

test('archive payload and receipt do not accept caller state, tokens or storage capabilities', () => {
  for (const extra of [{ state: 'applied' }, { uploadsExpireAt: 0 }, { allowedCameraIds: ['camera-a'] }])
    assert.throws(() => request.parse({ ...authenticated, ...extra }));
  for (const extra of [{ internalToken: 'must-not-echo' }, { uploadUrl: 'private-capability' }, { objectKey: 'private' }])
    assert.throws(() => reply.parse({ ...scope, state: 'pending', uploadsExpireAt: 1, ...extra }));
  assert.deepEqual(reply.parse({ ...scope, state: 'pending', uploadsExpireAt: 1 }),
    { ...scope, state: 'pending', uploadsExpireAt: 1 });
});
