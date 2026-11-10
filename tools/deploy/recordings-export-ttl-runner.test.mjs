// Run in Cloud Build: preload only synthetic owner dependencies, then execute the actual CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const runner = path.resolve('deploy/helm/veyviz-hub/files/recordings/run-export-ttl.mjs');
const index = 'recording_export_purge_ttl';
const preload = `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const scenario = process.env.VEYVIZ_TTL_TEST_CASE;
const trace = {authority:0,secretReads:0,created:0,connects:0,databases:0,collections:0,indexReads:0,drops:0,closes:0};
process.on('exit', () => fs.writeFileSync(process.env.VEYVIZ_TTL_TEST_TRACE, JSON.stringify(trace)));
const readFileSync = fs.readFileSync;
fs.readFileSync = function(file, encoding) {
  if (file !== '/run/secrets/veyviz/MONGO_URI') return readFileSync.apply(this, arguments);
  assert.equal(encoding, 'utf8');
  trace.secretReads++;
  return 'synthetic-owner-binding';
};
Module.syncBuiltinESMExports();
let present = !['inspect-absent','close-error'].includes(scenario);
const collection = {
  listIndexes() { return {toArray: async () => {
    trace.indexReads++;
    return [{name:'_id_',key:{_id:1}}, ...(present ? [{name:'recording_export_purge_ttl',
      key:scenario === 'definition-error' ? {other:1} : {purgeAt:1},expireAfterSeconds:0}] : [])];
  }}; },
  async dropIndex(name) {
    assert.equal(name, 'recording_export_purge_ttl');
    assert(['apply-exact','readback-error'].includes(scenario));
    trace.drops++;
    if (scenario !== 'readback-error') present = false;
  },
};
class MongoClient {
  constructor(uri, options) {
    assert.equal(uri, 'synthetic-owner-binding');
    assert.deepEqual(options, {serverSelectionTimeoutMS:30000});
    trace.created++;
  }
  async connect() {
    trace.connects++;
    if (scenario === 'connect-error') throw Object.assign(new Error('synthetic-sensitive-marker'), {code:13});
  }
  db(name) {
    assert.equal(name, 'fixture_recordings');
    trace.databases++;
    return {collection(name) { assert.equal(name, 'recording_export_jobs'); trace.collections++; return collection; }};
  }
  async close() {
    trace.closes++;
    if (scenario === 'close-error') throw new Error('synthetic-sensitive-marker');
  }
}
const load = Module._load;
Module._load = function(name, parent, main) {
  if (name === 'mongoose') return {mongo:{MongoClient}};
  if (name === '@veyviz/shared/dist/config/service-mongo') return {resolveServiceMongoAuthority(options) {
    trace.authority++;
    assert.equal(options.serviceName, 'Recordings');
    assert.equal(options.envPrefix, 'RECORDINGS');
    assert.equal(options.defaultDatabase, 'fixture_recordings');
    assert.equal(options.env.NODE_ENV, 'production');
    assert.equal(options.env.RECORDINGS_MONGO_URI_FILE, '/run/secrets/veyviz/MONGO_URI');
    return {uri:options.readFile(options.env.RECORDINGS_MONGO_URI_FILE),dbName:options.defaultDatabase};
  }};
  return load.apply(this, arguments);
};
`;

for (const scenario of [
  {name:'inspect-present',status:2,result:{status:'would_drop',index},reads:1,drops:0},
  {name:'inspect-absent',status:0,result:{status:'already_absent'},reads:1,drops:0},
  {name:'apply-exact',apply:true,status:0,result:{status:'dropped',index},reads:2,drops:1},
  {name:'readback-error',apply:true,status:1,error:null,reads:2,drops:1},
  {name:'connect-error',status:1,error:13,reads:0,drops:0},
  {name:'definition-error',status:1,error:null,reads:1,drops:0},
  {name:'close-error',status:1,result:{status:'already_absent'},error:null,reads:1,drops:0},
]) test(`actual TTL runner ${scenario.name} preserves startup and cleanup gates`, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-ttl-runner-'));
  try {
    const fixture = path.join(dir, 'preload.cjs'), tracePath = path.join(dir, 'trace.json');
    fs.writeFileSync(fixture, preload);
    const result = spawnSync(process.execPath, ['--require',fixture,runner], {
      encoding:'utf8',timeout:30000,maxBuffer:64*1024,
      env:{PATH:process.env.PATH,RECORDING_EXPORT_TTL_APPLY:String(Boolean(scenario.apply)),
        RECORDINGS_MIGRATION_EXECUTION:'cloud-build',RECORDINGS_MIGRATION_BUILD_ID:'11111111-1111-4111-8111-111111111111',
        RECORDINGS_MONGO_DB:'fixture_recordings',VEYVIZ_TTL_TEST_CASE:scenario.name,VEYVIZ_TTL_TEST_TRACE:tracePath},
    });
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.equal(result.status, scenario.status, result.stderr + result.stdout);
    assert.equal(result.stdout, scenario.result ? JSON.stringify(scenario.result)+'\n' : '');
    assert.equal(result.stderr, 'error' in scenario ? JSON.stringify({status:'failed',code:scenario.error})+'\n' : '');
    assert(!result.stdout.includes('synthetic-sensitive-marker') && !result.stderr.includes('synthetic-sensitive-marker'));
    assert.deepEqual(JSON.parse(fs.readFileSync(tracePath, 'utf8')), {
      authority:1,secretReads:1,created:1,connects:1,databases:scenario.name === 'connect-error' ? 0 : 1,
      collections:scenario.name === 'connect-error' ? 0 : 1,indexReads:scenario.reads,drops:scenario.drops,closes:1,
    });
  } finally {
    fs.rmSync(dir, {recursive:true,force:true});
  }
});
