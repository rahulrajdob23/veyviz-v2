import fs from 'node:fs';import crypto from 'node:crypto';import assert from 'node:assert/strict';import test from 'node:test';
import {sealOriginals,sealCurrentPrerequisiteOriginals} from './seal-runtime-originals.mjs';
test('Cloud evidence seals originals without uploading private config and refuses ciphertext tampering',(t)=>{
 const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
 const root='/run/veyviz-private/controller-stg133-20261010-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';fs.mkdirSync(root,{recursive:true,mode:0o700});
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(root+'/original.actual.json',JSON.stringify({privateOwnerDetail:'synthetic-sensitive-proof'}),{mode:0o600});
 fs.writeFileSync(root+'/runtime.private.json','SECRET_PRIVATE_CONFIG',{mode:0o600});fs.writeFileSync(root+'/KEYCLOAK_ADMIN_PASSWORD.value','SECRET_PASSWORD',{mode:0o600});
 const sealed=sealOriginals({roots:[root],publicKey,buildId:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',attempt:'stg133-20261010-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'});
 assert.equal(sealed.inventory.length,1);assert(!JSON.stringify(sealed).includes('synthetic-sensitive-proof'));assert(!JSON.stringify(sealed).includes('SECRET_PRIVATE_CONFIG'));
 const key=crypto.privateDecrypt({key:privateKey,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(sealed.wrappedKey,'base64'));
 const decrypt=bytes=>{const decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(sealed.iv,'base64'));decipher.setAAD(Buffer.from(sealed.aad,'base64'));decipher.setAuthTag(Buffer.from(sealed.tag,'base64'));return Buffer.concat([decipher.update(bytes),decipher.final()]);};
 const ciphertext=Buffer.from(sealed.ciphertext,'base64'),plain=JSON.parse(decrypt(ciphertext));
 assert.deepEqual(JSON.parse(Buffer.from(plain.files[0].base64,'base64')),{privateOwnerDetail:'synthetic-sensitive-proof'});
 ciphertext[0]^=1;assert.throws(()=>decrypt(ciphertext));
 fs.writeFileSync(root+'/forbidden.actual.json',JSON.stringify({private_key:'synthetic-private-key'}),{mode:0o600});
 assert.throws(()=>sealOriginals({roots:[root],publicKey,buildId:sealed.buildId,attempt:sealed.attempt}));
});

test('current prerequisite seal requires exact final roots, run and nine members',(t)=>{
 const {publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
 const buildId='cccccccc-cccc-4ccc-8ccc-cccccccccccc',runId='i5-prerequisite-'+'a'.repeat(32),root='/run/veyviz-private/capture-final-'+buildId,proof='/run/veyviz-private/capture-final-proof-'+buildId;
 assert(!fs.existsSync(root)&&!fs.existsSync(proof));fs.mkdirSync(root,{recursive:true,mode:0o700});fs.mkdirSync(proof,{mode:0o700});t.after(()=>{fs.rmSync(root,{recursive:true});fs.rmSync(proof,{recursive:true});});
 const members=['history.before.json','history.after.json','values.before.json','manifest.before.yaml','hooks.before.yaml','workloads.before.json','runtime.before.private.json','stored-release.before.private.json'];for(const n of members)fs.writeFileSync(root+'/'+n,n.endsWith('.json')?'{}':'fixture',{mode:0o600});fs.writeFileSync(proof+'/complete-capture-binding.json','{}',{mode:0o600});
 const input={roots:[root,proof],publicKey,buildId,runId},valid=()=>sealCurrentPrerequisiteOriginals(input);assert.equal(valid().inventory.length,9);
 assert.throws(()=>sealCurrentPrerequisiteOriginals({...input,runId:'i5-prerequisite-invalid'}));assert.equal(valid().inventory.length,9);
 assert.throws(()=>sealCurrentPrerequisiteOriginals({...input,roots:[root,root]}));assert.equal(valid().inventory.length,9);
 fs.unlinkSync(root+'/hooks.before.yaml');assert.throws(valid);fs.writeFileSync(root+'/hooks.before.yaml','fixture');assert.equal(valid().inventory.length,9);
});
