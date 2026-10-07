'use strict';
// Finite recovery contract. No API or live execution entry point in this module.
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const names = ['hub-api', 'hub-web', 'hub-mobile', 'hub-bridge', 'hub-mobile-native-direct'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const clone = value => structuredClone(value);
function validate(before, after) {
  assert.equal(before.realm, 'gated-community');
  assert.equal(after.realm, before.realm);
  assert.deepEqual(before.clients.map(c => c.clientId), names);
  assert.deepEqual(after.clients.map(c => c.clientId), names);
  assert.equal(before.clients[4].absent, true);
  assert.deepEqual(before.clients[4].lookup, []);
  const ids = new Set(), operations = [];
  for (let i = 0; i < 4; i++) {
    const old = before.clients[i], post = after.clients[i], expected = clone(old);
    assert(uuid.test(old.id) && !ids.has(old.id)); ids.add(old.id);
    assert.equal(old.representation.id, old.id);
    assert.equal(old.representation.clientId, old.clientId);
    assert.equal(old.mappers.length, 2);
    assert.deepEqual(old.mappers.map(m => m.name).sort(), ['hub-api-audience', 'realm-roles']);
    for (const mapper of expected.mappers) {
      assert(uuid.test(mapper.id) && !ids.has(mapper.id)); ids.add(mapper.id);
      assert.equal(mapper.config['introspection.token.claim'], 'true');
      delete mapper.config['introspection.token.claim'];
      if (mapper.name === 'hub-api-audience') {
        assert.equal(mapper.config['userinfo.token.claim'], 'false');
        delete mapper.config['userinfo.token.claim'];
      }
      const embedded = expected.representation.protocolMappers.find(m => m.id === mapper.id);
      assert(embedded); Object.assign(embedded, clone(mapper));
      const original = old.mappers.find(m => m.id === mapper.id);
      operations.push({ method: 'PUT', path: `realms/gated-community/clients/${old.id}/protocol-mappers/models/${mapper.id}`, body: clone(original), clientId: old.clientId, mapperId: mapper.id });
    }
    assert(isDeepStrictEqual(expected, post), 'Existing client post-state contains unreviewed drift');
  }
  const created = after.clients[4];
  assert(!created.absent && uuid.test(created.id) && !ids.has(created.id));
  assert.equal(created.representation.id, created.id);
  assert.equal(created.representation.clientId, names[4]);
  // The new client full DTO/scopes/mappers must be bound to ROOT-reviewed actual post-state;
  // the create is never inferred from a name or simulated UUID.
  assert(Array.isArray(created.mappers) && created.mappers.length === 2);
  assert.deepEqual(created.mappers.map(m => m.name).sort(), ['hub-api-audience', 'realm-roles']);
  ids.add(created.id);
  for (const mapper of created.mappers) { assert(uuid.test(mapper.id) && !ids.has(mapper.id)); ids.add(mapper.id); }
  assert(Array.isArray(created.defaultClientScopes) && Array.isArray(created.optionalClientScopes));
  operations.push({ method: 'DELETE', path: `realms/gated-community/clients/${created.id}`, clientId: names[4], createdId: created.id });
  assert.equal(operations.length, 9);
  return operations;
}
function nextState(current, operation, before) {
  const next = clone(current), index = names.indexOf(operation.clientId);
  assert(index >= 0);
  if (operation.method === 'DELETE') next.clients[index] = clone(before.clients[index]);
  else {
    for (const array of [next.clients[index].mappers, next.clients[index].representation.protocolMappers]) {
      const at = array.findIndex(m => m.id === operation.mapperId); assert(at >= 0);
      // Keycloak's client GET embeds the mapper without endpoint-expanded defaults;
      // preserve both genuine endpoint DTOs independently, never project them together.
      array[at] = clone(array === next.clients[index].mappers ? operation.body : before.clients[index].representation.protocolMappers.find(m => m.id === operation.mapperId));
    }
  }
  return next;
}
function guardedOperations(before, admittedPost, current) {
  const operations = validate(before, admittedPost);
  assert(isDeepStrictEqual(current, admittedPost), 'Current full owner snapshot differs from ROOT-pinned post-state');
  return operations;
}
module.exports = { names, validate, guardedOperations, nextState };
