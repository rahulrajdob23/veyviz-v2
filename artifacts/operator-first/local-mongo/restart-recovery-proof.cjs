const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join, resolve, dirname } = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');
const repo = resolve(__dirname, '../../..');
const requireAnalytics = Module.createRequire(join(repo, 'services/analytics/package.json'));
const { createConnection } = requireAnalytics('mongoose');
const ts = requireAnalytics('typescript');
const sourcePath = join(repo, 'services/analytics/src/operator-first/exact-crossing-ledger.ts');
const source = readFileSync(sourcePath, 'utf8');
// The focused ts-jest suite typechecks this source; this opt-in harness executes that exact source.
const core = new Module(sourcePath, module);
core.filename = sourcePath;
core.paths = Module._nodeModulePaths(dirname(sourcePath));
core._compile(ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText, sourcePath);
const { ExactCrossingLedger, EXACT_CROSSING_FORMAT } = core.exports;
const run = JSON.parse(readFileSync(join(__dirname, 'active-run.json'), 'utf8').replace(/^\uFEFF/, ''));
assert.match(run.uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=operatorFirstLocalProof$/);
const databaseName = `operator_first_exact_test_${randomUUID().replace(/-/g, '')}`;
const access = {
  tenantId: 'isolated-test-customer', publisherId: 'fixture-publisher', activeProducerGeneration: 'boot-1',
  allowedContractVersions: [1], cameraId: 'fixture-camera', boundaryId: 'test-exterior-boundary',
};
const assignments = [{ cameraId: access.cameraId, boundaryId: access.boundaryId }];
const reader = { tenantId: access.tenantId, allowedAssignments: assignments };
const range = { tenantId: access.tenantId, assignments, fromInclusive: '2026-09-05T00:00:00Z', toExclusive: '2026-09-06T00:00:00Z' };
const limits = { maxIdentityBytes: 256, maxAssignments: 10, maxRangeMs: 86400000, maxPageSize: 100, maxAggregateEvents: 2000, queryTimeoutMs: 3000 };
const fixtureBytes = readFileSync(join(repo, 'services/analytics/src/operator-first/fixtures/crossing-1000-deliveries.json'));
const inputs = JSON.parse(fixtureBytes.toString('utf8')).deliveries.map(({ offsetMs, ...delta }) => ({
  ...delta, publisherId: access.publisherId, producerGeneration: access.activeProducerGeneration,
  cameraId: access.cameraId, eventFamily: 'crossing', contractVersion: 1,
  observedAt: new Date(Date.parse('2026-09-05T10:00:00Z') + offsetMs).toISOString(),
}));
const expected = { acceptedEvents: 950, entryCrossings: 600, exitCrossings: 350 };
let connection;
const report = { command: 'node artifacts/operator-first/local-mongo/restart-recovery-proof.cjs',
  sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8', windowsHide: true }).trim(),
  sourceFileSha256: createHash('sha256').update(source).digest('hex'), format: EXACT_CROSSING_FORMAT,
  fixtureSha256: createHash('sha256').update(fixtureBytes).digest('hex'),
  databaseName, uri: run.uri, startedAt: new Date().toISOString(),
  limitation: 'Single-member loopback process crash/restart; not replica failover, load capacity, provider or retention proof',
};
async function open() {
  connection = await createConnection(run.uri, { dbName: databaseName, serverSelectionTimeoutMS: 15000 }).asPromise();
  return ExactCrossingLedger.fromConnection(connection, databaseName, limits);
}
async function deliver(ledger, events) {
  for (let i = 0; i < events.length; i += 10) {
    await Promise.all(events.slice(i, i + 10).map((event) => ledger.accept(access, event)));
  }
}
(async () => {
  try {
    let ledger = await open();
    await ledger.ensureQueryIndex();
    await deliver(ledger, inputs.slice(0, 500));
    const partialUnique = [...new Map(inputs.slice(0, 500).map((event) => [event.sourceEventId, event])).values()];
    const partialExpected = {
      acceptedEvents: partialUnique.length,
      entryCrossings: partialUnique.reduce((sum, event) => sum + event.entryDelta, 0),
      exitCrossings: partialUnique.reduce((sum, event) => sum + event.exitDelta, 0),
    };
    report.beforeRestart = await ledger.totals(reader, range);
    assert.deepEqual(report.beforeRestart, partialExpected);
    const originalReceipt = (await ledger.accept(access, inputs[0])).receipt;
    await connection.close();
    connection = undefined;
    console.log(execFileSync('pwsh.exe', ['-NoProfile', '-File', join(__dirname, 'restart-local-mongo.ps1')], { encoding: 'utf8', windowsHide: true, timeout: 30000 }));
    console.log(execFileSync(process.execPath, [join(__dirname, 'manage-local-mongo.cjs')], { encoding: 'utf8', windowsHide: true, timeout: 45000 }));
    ledger = await open();
    report.afterRestartBeforeReplay = await ledger.totals(reader, range);
    assert.deepEqual(report.afterRestartBeforeReplay, partialExpected);
    assert.deepEqual((await ledger.accept(access, inputs[0])).receipt, originalReceipt);
    await deliver(ledger, inputs);
    report.afterFullDelivery = await ledger.totals(reader, range);
    assert.deepEqual(report.afterFullDelivery, expected);
    for (const input of inputs) assert.equal((await ledger.accept(access, input)).status, 'replayed');
    report.afterWholeReplay = await ledger.totals(reader, range);
    assert.deepEqual(report.afterWholeReplay, expected);
    await assert.rejects(ledger.totals({ ...reader, tenantId: 'other-tenant' }, range), { code: 'forbidden' });
    await assert.rejects(ledger.accept({ ...access, tenantId: 'other-tenant' }, inputs[0]), { code: 'forbidden' });
    report.crossTenantReadAndWrite = 'DENIED';
    report.originalReceiptPreserved = true;
    report.status = 'PASS';
  } catch (error) {
    report.status = 'FAIL';
    report.failure = { name: error.name, message: error.message };
    process.exitCode = 1;
  } finally {
    if (!connection && report.beforeRestart) {
      try {
        connection = await createConnection(run.uri, { dbName: databaseName, serverSelectionTimeoutMS: 3000 }).asPromise();
      } catch { report.testDatabaseDropped = false; }
    }
    if (connection) {
      try {
        if (connection.db?.databaseName === databaseName && /^operator_first_exact_test_[a-f0-9]{32}$/.test(databaseName)) {
          await connection.dropDatabase();
          report.testDatabaseDropped = true;
        }
      } finally { await connection.close(); }
    }
    report.finishedAt = new Date().toISOString();
    writeFileSync(join(__dirname, 'restart-recovery-result.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  }
})();
