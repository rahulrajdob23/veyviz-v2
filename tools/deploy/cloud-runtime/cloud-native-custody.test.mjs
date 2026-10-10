import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import {identity,sameBirth,clockTicks,listeners,listenerEvidence,privateDirectory,exclusiveLease,probeLease,runOwned,writeJSON,readPin} from './linux-custody.mjs';
import {assertLinuxIdentity,assertCloudAuthTransport} from './cloud-native-validation.mjs';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';

assert.equal(process.platform,'linux','Tests execute in Cloud Build only');
const root='/run/veyviz-private';fs.mkdirSync(root,{recursive:true,mode:0o700});fs.chmodSync(root,0o700);
const directory=root+'/capture-'+crypto.randomUUID().replaceAll('-','');fs.mkdirSync(directory,{mode:0o700});
process.env.ROOT_CLOUD_REPOSITORY=process.cwd();
const ownerReader=createRequire(import.meta.url)('./initialized-auth-cloud01.cjs');

test('real Linux kernel PID/birth has authoritative start ticks and boot id',()=>{
  const self=identity(process.pid);assert(clockTicks()>0);assert(sameBirth(self));assert.match(self.kernelStartTicks,/^\d+$/);assert.match(self.bootId,/^[a-f0-9-]{36}$/);
  assert.equal(sameBirth({...self,kernelStartTicks:String(BigInt(self.kernelStartTicks)+1n)}),false);
  assert.equal(sameBirth({...self,bootId:'00000000-0000-0000-0000-000000000000'}),false);
  assert.throws(()=>assertLinuxIdentity({...self,bootId:'00000000-0000-0000-0000-000000000000'}),/boot lineage/);
  assert.throws(()=>assertLinuxIdentity({...self,currentAbsent:true}),/still present/);
});
test('actual Linux directory lease and protected path refuse reuse and symlink',()=>{
  assert.equal(privateDirectory(directory),directory);const lease=path.join(directory,'.test-lease'),release=exclusiveLease(lease);
  assert.equal(probeLease(lease),false);release();assert.equal(probeLease(lease),true);
  const link=path.join(directory,'linked');fs.symlinkSync(directory,link);assert.throws(()=>privateDirectory(link),/link/);fs.unlinkSync(link);
  const loose=path.join(directory,'loose');fs.mkdirSync(loose,{mode:0o755});assert.throws(()=>privateDirectory(loose),/mode/);
});
test('actual loopback socket is tied to the current kernel birth and closes',async()=>{
  assert.equal(listeners().length,0);const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(18080,'127.0.0.1',resolve);});
  assert.equal(listeners().length,1);assert.equal(listenerEvidence(identity(process.pid)).length,1);
  assert.throws(()=>listenerEvidence({...identity(process.pid),kernelStartTicks:'1'}),/birth changed/);
  await new Promise(resolve=>server.close(resolve));assert.equal(listeners().length,0);
});
test('real child process output, exact birth and independent exit closure',async()=>{
  const record=await runOwned(process.execPath,['-e','setTimeout(()=>{process.stdout.write(JSON.stringify({actual:true,pid:process.pid}))},250)'],directory,'real-child');
  assert.equal(record.exitCode,0);assert(record.identities.length>0);assert(record.identities.every(row=>!sameBirth(row)));record.identities.forEach(assertLinuxIdentity);
  assert.equal(JSON.parse(readPin(record.stdout)).actual,true);assert.equal(record.independentlyAbsent,true);assert.equal(record.historicalDescendantCensusComplete,false);
});
test('actual fast child, executable-start failure and timeout preserve terminal facts',async()=>{
  const fast=await runOwned(process.execPath,['-e','process.exit(0)'],directory,'fast-child');assert(fast.independentlyAbsent);
  await assert.rejects(runOwned('/veyviz-does-not-exist',[],directory,'spawn-error'),error=>error.record.identities.length===0&&error.record.exitCode!==0);
  await assert.rejects(runOwned(process.execPath,['-e','setInterval(()=>{},1000)'],directory,'timeout-child',{timeout:150}),error=>error.record.timedOut&&error.record.identities.length>0&&error.record.identities.every(row=>!sameBirth(row)));
});
test('immutable raw-body pins reject changed bytes',()=>{
  const file=path.join(directory,'body.json'),ref=writeJSON(file,{nativeBody:true});assert.equal(JSON.parse(readPin(ref)).nativeBody,true);
  fs.appendFileSync(file,' ');assert.throws(()=>readPin(ref),/changed/);assert.throws(()=>writeJSON(file,{}),/EEXIST/);
});
test('Cloud auth validator refuses relabeled Windows evidence before any native effects',()=>{
  assert.throws(()=>assertCloudAuthTransport({},{platform:'win32'},{platform:'win32'}),/Windows/);
});
test('retained owner reader exact GET graph denies foreign subject, write and route drift',()=>{
  const base='https://existing-admin.ts.net/keycloak',allowed=new Map([['sparemate',new Set(['configured','configured@veyviz.com'])]]);
  const url=route=>new URL(base+'/admin/realms/sparemate/'+route);
  assert.equal(ownerReader.validateOwnerURL(url('clients?clientId=hub-api'),'GET',base,allowed),'owner-get');
  assert.equal(ownerReader.validateOwnerURL(url('users?username=configured&exact=true&max=2'),'GET',base,allowed),'owner-get');
  assert.throws(()=>ownerReader.validateOwnerURL(url('users?username=new-subject&exact=true&max=2'),'GET',base,allowed),/configured_user_only/);
  assert.throws(()=>ownerReader.validateOwnerURL(url('users?username=configured&exact=true&max=3'),'GET',base,allowed));
  assert.throws(()=>ownerReader.validateOwnerURL(url('users'),'DELETE',base,allowed),/non_get/);
  assert.throws(()=>ownerReader.validateOwnerURL(url('roles/administrator'),'GET',base,allowed),/surface/);
  const actual=ownerReader.transportURL(url('clients?clientId=hub-api'),base,{actualOrigin:'http://127.0.0.1:18080'});
  assert.equal(actual,'http://127.0.0.1:18080/keycloak/admin/realms/sparemate/clients?clientId=hub-api');
});

test('actual owner CLI loads its parser and refuses missing admission before native effects',()=>{
  const reader=path.join(process.cwd(),'tools/deploy/cloud-runtime/initialized-auth-cloud01.cjs');
  const result=spawnSync(process.execPath,[reader],{env:{...process.env,ROOT_CLOUD_REPOSITORY:process.cwd()},encoding:'utf8',timeout:10000});
  assert.equal(result.error,undefined);
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr.trim(),'AUTH_OWNER_READ_ADMISSION_REFUSED');
  assert(!result.stderr.includes('MODULE_NOT_FOUND'));
});
