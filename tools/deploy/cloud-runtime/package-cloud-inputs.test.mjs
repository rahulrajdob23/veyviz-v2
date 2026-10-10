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

test('only exact inspected historical source proof admits its original extension',()=>{
 const bytes=Buffer.from('cGFyYW0oW1BhcmFtZXRlcihNYW5kYXRvcnkpXVtWYWxpZGF0ZVBhdHRlcm4oJ152ZXl2aXotc3RhZ2luZy1wcmVtaXVtLWNlbGwtW0EtWmEtejAtOV8tXSskJyldW3N0cmluZ10kU2VjcmV0TmFtZSkKJEVycm9yQWN0aW9uUHJlZmVyZW5jZT0nQ29udGludWUnCmlmKCRQU1ZlcnNpb25UYWJsZS5QU1ZlcnNpb24uVG9TdHJpbmcoKSAtY25lICc3LjYuNScgLW9yIFtHbG9iYWxpemF0aW9uLkN1bHR1cmVJbmZvXTo6Q3VycmVudEN1bHR1cmUuTmFtZSAtY25lICdlbi1JTicpe3Rocm93ICduYXRpdmVfZW5naW5lX3JlcXVpcmVkJ30KJHRhc2tHY2xvdWQ9KEdldC1Db21tYW5kIGdjbG91ZCAtRXJyb3JBY3Rpb24gU3RvcCkuU291cmNlCiR0YXNrQXJndW1lbnRzPUAoJ3NlY3JldHMnLCd2ZXJzaW9ucycsJ2FjY2VzcycsJ2xhdGVzdCcsIi0tc2VjcmV0PSRTZWNyZXROYW1lIiwnLS1wcm9qZWN0PXZleXZpei1zdGFnaW5nJykKJiAkdGFza0djbG91ZCBAdGFza0FyZ3VtZW50cwpleGl0ICRMQVNURVhJVENPREUK','base64');
 const original='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-native-private-secret-read01.ps1';
 assertNoncredentialProof(bytes,'full38-admission-after-history-fix-20261007-native-private-secret-read01.ps1',original);
 assert.throws(()=>assertNoncredentialProof(bytes,'another.ps1',original+'-changed'));
 assert.throws(()=>assertNoncredentialProof(Buffer.concat([bytes,Buffer.from('changed')]),'original.ps1',original));
 assert.throws(()=>assertNoncredentialProof(Buffer.from('-----BEGIN PRIVATE KEY-----'),'original.ps1',original));
});