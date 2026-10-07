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


const crypto = require('node:crypto');
const completeJSONSHA256 = value => crypto.createHash('sha256').update(JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)).digest('hex');
function fingerprint(snapshot) {
  assert.equal(snapshot.realm, 'gated-community');
  assert.deepEqual(snapshot.clients.map(row => row.clientId), names);
  return { realm: snapshot.realm, clients: snapshot.clients.map(row => row.absent
    ? { clientId: row.clientId, absent: true, lookup: [] }
    : { clientId: row.clientId, id: row.id, representationSHA256: completeJSONSHA256(row.representation), mappersSHA256: completeJSONSHA256(row.mappers), defaultClientScopesSHA256: completeJSONSHA256(row.defaultClientScopes), optionalClientScopesSHA256: completeJSONSHA256(row.optionalClientScopes) }) };
}
function recoveryPayload(before, actualPost, provenance) {
  const operations = guardedOperations(before, actualPost, actualPost), expected = [fingerprint(actualPost)];
  let state = clone(actualPost);
  for (const operation of operations) { state = nextState(state, operation, before); expected.push(fingerprint(state)); }
  assert(isDeepStrictEqual(state, before));
  return { ...provenance, realm: 'gated-community', beforeFingerprint: fingerprint(before), expectedFingerprints: expected,
    operations: operations.map(({method,path,body}) => ({method,path,...(body ? {body} : {})})),
    endpointHashesIncludeAllFieldsValuesTypes: true, objectKeysOrdinal: true, arraysOrdered: true, clientSecretsCopied: false };
}
function validatePayload(packet) {
  assert.equal(packet.realm, 'gated-community');
  assert.equal(packet.clientSecretsCopied, false);
  assert.equal(packet.operations.length, 9); assert.equal(packet.expectedFingerprints.length, 10);
  const first = packet.expectedFingerprints[0], before = packet.beforeFingerprint;
  assert.equal(before.realm, 'gated-community'); assert.equal(first.realm, before.realm);
  assert.deepEqual(before.clients.map(c=>c.clientId), names);
  assert.deepEqual(first.clients.map(c=>c.clientId), names);
  assert.deepEqual(before.clients[4], {clientId:names[4],absent:true,lookup:[]});
  const oldIDs = new Set(), mapperIDs = new Set();
  for (let i=0;i<4;i++){ const row=before.clients[i]; assert(uuid.test(row.id)&&!oldIDs.has(row.id)); oldIDs.add(row.id); assert.equal(first.clients[i].id,row.id); }
  const created = first.clients[4]; assert(uuid.test(created.id)&&!oldIDs.has(created.id));
  for (const state of [before,...packet.expectedFingerprints]) {
    assert.deepEqual(state.clients.map(c=>c.clientId), names); assert.equal(state.realm,'gated-community');
    for(const row of state.clients) if(!row.absent) for(const key of ['representationSHA256','mappersSHA256','defaultClientScopesSHA256','optionalClientScopesSHA256']) assert(/^[a-f0-9]{64}$/.test(row[key]));
  }
  for(let i=0;i<8;i++){
    const operation=packet.operations[i], match=/^realms\/gated-community\/clients\/([a-f0-9-]{36})\/protocol-mappers\/models\/([a-f0-9-]{36})$/.exec(operation.path);
    assert.equal(operation.method,'PUT'); assert(match&&oldIDs.has(match[1]));
    assert(uuid.test(match[2])&&!mapperIDs.has(match[2])); mapperIDs.add(match[2]);
    assert.equal(operation.body.id,match[2]); assert(['realm-roles','hub-api-audience'].includes(operation.body.name));
    const after=clone(packet.expectedFingerprints[i]), target=after.clients.find(c=>c.id===match[1]); assert(target);
    target.mappersSHA256=packet.expectedFingerprints[i+1].clients.find(c=>c.id===match[1]).mappersSHA256;
    assert(isDeepStrictEqual(after,packet.expectedFingerprints[i+1]),'Unexpected per-step owner endpoint change');
  }
  for(const id of oldIDs){
    const owned=packet.operations.slice(0,8).filter(o=>o.path.startsWith('realms/gated-community/clients/'+id+'/'));
    assert.equal(owned.length,2); assert.deepEqual(owned.map(o=>o.body.name).sort(),['hub-api-audience','realm-roles']);
  }
  assert.deepEqual(packet.operations[8],{method:'DELETE',path:'realms/gated-community/clients/'+created.id});
  const deleted=clone(packet.expectedFingerprints[8]);deleted.clients[4]=clone(before.clients[4]);
  assert(isDeepStrictEqual(deleted,packet.expectedFingerprints[9]));
  assert(isDeepStrictEqual(packet.expectedFingerprints[9],before));
}
module.exports = { names, validate, guardedOperations, nextState, completeJSONSHA256, fingerprint, recoveryPayload, validatePayload };

