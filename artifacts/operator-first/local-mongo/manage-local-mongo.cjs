const { readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { createRequire } = require('node:module');
const requireAnalytics = createRequire(resolve(__dirname, '../../../services/analytics/package.json'));
const { mongo } = requireAnalytics('mongoose');
const run = JSON.parse(readFileSync(join(__dirname, 'active-run.json'), 'utf8').replace(/^\uFEFF/, ''));
if (!Number.isInteger(run.port) || run.port < 1024 || run.port > 65535 || run.replicaSet !== 'operatorFirstLocalProof') {
  throw new Error('Unexpected local test target');
}
const client = new mongo.MongoClient(`mongodb://127.0.0.1:${run.port}/admin?directConnection=true`, {
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 3000,
  socketTimeoutMS: 10000,
});
(async () => {
  try {
    await client.connect();
    const admin = client.db('admin');
    if (process.argv[2] === 'cleanup-failed-proof') {
      const previous = JSON.parse(readFileSync(join(__dirname, 'initial-restart-harness-failure.json'), 'utf8').replace(/^\uFEFF/, ''));
      const hello = await admin.command({ hello: 1 });
      if (previous.status !== 'FAIL' || previous.uri !== run.uri || hello.setName !== run.replicaSet || !/^operator_first_exact_test_[a-f0-9]{32}$/.test(previous.databaseName)) {
        throw new Error('Refusing cleanup outside this harness-recorded failed test database');
      }
      await client.db(previous.databaseName).dropDatabase();
      const evidence = { databaseName: previous.databaseName, dropped: true, recordedAt: new Date().toISOString() };
      writeFileSync(join(__dirname, 'initial-failed-test-cleanup.json'), JSON.stringify(evidence, null, 2) + '\n');
      console.log(JSON.stringify(evidence));
      return;
    }
    if (process.argv[2] === 'shutdown') {
      const hello = await admin.command({ hello: 1 });
      if (hello.setName !== run.replicaSet) throw new Error('Unexpected replica set at recorded local port');
      try { await admin.command({ shutdown: 1, force: true, timeoutSecs: 0 }); }
      catch (error) {
        if (!['MongoNetworkError', 'MongoServerSelectionError'].includes(error.name)) throw error;
      }
      console.log('Shutdown requested for recorded task-owned loopback instance');
      return;
    }
    const initial = await admin.command({ hello: 1 });
    if (!initial.setName) {
      await admin.command({ replSetInitiate: { _id: run.replicaSet, members: [{ _id: 0, host: `127.0.0.1:${run.port}` }] } });
    } else if (initial.setName !== run.replicaSet) {
      throw new Error('Unexpected replica set at recorded local port');
    }
    const deadline = Date.now() + 30000;
    let hello;
    while (Date.now() < deadline) {
      hello = await admin.command({ hello: 1 });
      if (hello.isWritablePrimary) break;
      await new Promise((done) => setTimeout(done, 250));
    }
    if (!hello?.isWritablePrimary || hello.setName !== run.replicaSet) throw new Error('Local replica set did not become writable primary');
    const build = await admin.command({ buildInfo: 1 });
    const status = await admin.command({ replSetGetStatus: 1 });
    const config = await admin.command({ replSetGetConfig: 1 });
    const evidence = {
      engine: 'MongoDB Community', version: build.version, gitVersion: build.gitVersion,
      setName: hello.setName, isWritablePrimary: hello.isWritablePrimary,
      members: status.members.map(({ name, stateStr, health }) => ({ name, stateStr, health })),
      writeConcernMajorityJournalDefault: config.config.writeConcernMajorityJournalDefault,
      uri: run.uri, recordedAt: new Date().toISOString(),
      limitation: 'Single-member isolated loopback engine observation; restart proof is recorded separately; no failover or capacity proof',
    };
    writeFileSync(join(__dirname, 'engine-proof.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(JSON.stringify(evidence, null, 2));
  } finally { await client.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
