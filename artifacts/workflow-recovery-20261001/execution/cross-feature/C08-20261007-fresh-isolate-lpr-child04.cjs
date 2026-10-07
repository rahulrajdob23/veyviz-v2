'use strict';
// Test-only process boundary around the existing native LPR owner composition.
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

function installNativeBinding() {require('./C08-20261007-fresh-isolate-selectors05.cjs').installPreload();
  const file = path.resolve(__dirname, '../lpr-effects/LP-d148-compiled-binding-20261007.cjs');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), '362885c96717b2fcfc5dabf590308d0e581357079c3e66340f23d99ff03665bd', 'exact signed LPR child loader');
  return require(file);
}

function input(value) {
  assert.match(value.database, /^workflow_d21_[a-f0-9]{32}$/);
  for (const key of ['port', 'alertsPort']) assert(Number.isInteger(value[key]) && value[key] > 1024 && value[key] < 65536);
  assert.notEqual(value.port, value.alertsPort);
}

async function start({ database, port, alertsPort, cleanup, guard, receipt, save }) {
  input({ database, port, alertsPort });
  assert.equal(typeof save, 'function');
  assert(Array.isArray(cleanup));
  guard.assert();
  let child, closed = false, fullyClosed;
  const owner = { database, port, alertsPort, nativeComposition: 'C03-C05-native-lpr-20261006.cjs', pid: null, closed: false };
  receipt.c07LprProcesses ??= [];
  receipt.c07LprProcesses.push(owner);
  const exited = () => new Promise(resolve => {
    if (!child || closed || child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', resolve);
  });
  // Register process inverse before starting: a killed owner is not allowed to orphan its replacement.
  const stop=async () => {
    if (child && !closed && child.exitCode === null && child.signalCode === null) {
      const done = exited(); child.kill(); await done;
    }
    if(fullyClosed)await fullyClosed;owner.closed = true; save();return{settled:true,pending:0};
  };cleanup.push(stop);
  save();
  child = fork(__filename, ['--native-owner'], {
    env: { ...process.env }, windowsHide: true,
    execArgv: ['--max-old-space-size=256'], stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  fullyClosed=new Promise(resolve=>child.once('close',resolve));owner.pid = child.pid; owner.parentPid = process.pid; owner.spawnedAt = new Date().toISOString();
  guard.addPid(child.pid); save();
  child.once('exit', (code, signal) => { closed = true; owner.exit = { code, signal }; owner.closed = true; save(); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(Error('C07 native owner startup timeout')), 30000);
    function finish(error) { clearTimeout(timer); child.off('message', message); child.off('error', fault); child.off('exit', earlyExit); error ? reject(error) : resolve(); }
    const fault = () => finish(Error('C07 native owner process error'));
    const earlyExit = () => finish(Error('C07 native owner exited before admission'));
    function message(value) {
      if (value.kind === 'fault') return finish(Error('C07 native owner preparation failed: ' + value.error));
      if (value.kind !== 'ready') return;
      try { assert.equal(value.pid, child.pid); assert.equal(value.database, database); assert.equal(value.port, port); assert.equal(value.nativeAuthorityPoller, true); owner.ready = value; save(); finish(); } catch (error) { finish(error); }
    }
    child.on('message', message); child.once('error', fault); child.once('exit', earlyExit);
    child.send({ kind: 'start', database, port, alertsPort });
  });
  return {
    pid: child.pid,stop,
    async crash() {
      assert(!closed && child.exitCode === null && child.signalCode === null);
      const done = exited(); owner.crashRequestedAt = new Date().toISOString(); save();
      assert(child.kill('SIGKILL')); await done;
      assert(owner.exit && (owner.exit.signal || owner.exit.code !== 0), 'actual abrupt process exit required');
      owner.abruptExitObserved = true; save();
    }
  };
}

if (require.main === module && process.argv.includes('--native-owner')) {
  assert(process.send, 'owned child IPC required');
  process.once('message', async value => {
    try {
      assert.equal(value.kind, 'start'); input(value);
      assert.equal(process.env.APPLYING_HUMAN_RUNTIME_GATE, 'ready');
      assert.equal(process.env.APPLYING_HUMAN_KEYCLOAK_LEASE, 'exclusive');
      assert(require('node:os').freemem() / 1048576 >= 1800);
      Object.assign(process.env, { ALERTS_SERVICE_HOST: '127.0.0.1', ALERTS_SERVICE_PORT: String(value.alertsPort) });
      const binding = installNativeBinding();
      const mongoose = require('mongoose'), cleanup = [], receipt = {};
      const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: value.database, autoCreate: false, autoIndex: false, maxPoolSize: 2 }).asPromise();
      cleanup.push(() => connection.close());
      await require('./C03-C05-native-lpr-20261006.cjs').prepare({ connection, cleanup, receipt, port: value.port });
      const { imageRef, sourceCommit, extraction, security, nativeConsumedBytePins } = binding.proof();
      process.send({ kind: 'ready', pid: process.pid, database: value.database, port: value.port, nativeAuthorityPoller: receipt.c35Lpr.nativeAuthorityPoller, nativeBinding: { imageRef, sourceCommit, extraction, security, nativeConsumedBytePins } });
      process.once('disconnect', () => process.exit(1));
    } catch (error) {
      let detail = String(error.message).slice(0, 1000);
      for (const [key, value] of Object.entries(process.env)) if (/password|secret|token/i.test(key) && value) detail = detail.split(value).join('[redacted]');
      detail = detail.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted-token]');
      process.send({ kind: 'fault', error: detail }, () => process.exit(1));
    }
  });
}

if (require.main === module && process.argv.includes('--contract-check')) {
  const valid = { database: 'workflow_d21_' + 'a'.repeat(32), port: 55001, alertsPort: 55002 };
  input(valid);
  for (const patch of [{ database: 'workflow_w06_existing' }, { database: 'admin' }, { port: 0 }, { alertsPort: valid.port }]) assert.throws(() => input({ ...valid, ...patch }));
  console.log(JSON.stringify({ sourceControlOnly: true, exactOwnedDatabaseAndDistinctPorts: true, nativeOwnerStarts: 0, businessEffects: 0, processCrashes: 0 }));
}

if(require.main===module&&process.argv.includes('--measurement-preload-admission')){const binding=installNativeBinding();const authority=require(path.resolve(__dirname,'../../../../services/lpr/dist/domains/lpr-authority.service.js')).LprAuthorityService;assert.equal(typeof authority,'function');const pure=require('./C08-20261007-fresh-isolate-selectors05.cjs').purePreloadAdmission('replacement-child'),proof=binding.proof();assert(Object.entries(proof.nativeConsumedBytePins).some(([file,pin])=>file.replaceAll('\\','/').endsWith('/domains/lpr-authority.service.js')&&pin==='ac5c962614b3375aa48313f59abdf18006370f9ca84b2b18df3741d8399524be'));console.log(JSON.stringify({...pure,signedNativeBinding:true}));}
module.exports = { start, installNativeBinding };
