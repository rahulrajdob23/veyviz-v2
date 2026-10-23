import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

test('a support reference belongs only to the session that observed its request', () => {
  const model = loadServiceModule('../redesign-v2/more/supportReference.ts');
  const session = { tenantId: 'tenant-1', principalId: 'user-1', sessionId: 'session-1' };
  model.setLastRequestId('request-1', session);
  assert.equal(model.getLastRequestId(session), 'request-1');
  for (const other of [undefined, {}, { ...session, tenantId: 'tenant-2' }, { ...session, principalId: 'user-2' }, { ...session, sessionId: 'session-2' }]) {
    assert.equal(model.getLastRequestId(other), null);
  }
  model.setLastRequestId('unscoped-request');
  assert.equal(model.getLastRequestId(session), 'request-1');
});
