import test from'node:test';import assert from'node:assert/strict';import {assertNoncredentialProof}from'./package-cloud-inputs.mjs';
test('Cloud packaging rejects credential documents and private keys before staging',()=>{
 assertNoncredentialProof(Buffer.from('{"id":"historical-build","scope":"original"}'),'native.actual.json');
 for(const document of [{type:'service_account',private_key:'secret'},{access_token:'secret'},{nested:{runtimeSecretValueOverrides:{secret:'value'}}}])assert.throws(()=>assertNoncredentialProof(Buffer.from(JSON.stringify(document)),'proof.json'));
 assert.throws(()=>assertNoncredentialProof(Buffer.from('-----BEGIN PRIVATE KEY-----'),'proof.pem'));
 assert.throws(()=>assertNoncredentialProof(Buffer.from('{}'),'runtime.private.json'));
});

test('Cloud packaging accepts retained compiled observer source',()=>{
 assertNoncredentialProof(Buffer.from('module.exports={};'),'keycloak-admin.service.js');
 assert.throws(()=>assertNoncredentialProof(Buffer.from('-----BEGIN PRIVATE KEY-----'),'observer.js'));
});
