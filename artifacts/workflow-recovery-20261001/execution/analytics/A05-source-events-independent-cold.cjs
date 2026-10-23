'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const base = require('./A05-source-events-clone-tail.cjs');
const root = path.resolve(__dirname, '../../../..');
const mainPath = path.join(__dirname, 'A05-source-events-clone-resume-2026-10-03T19-32-48.755Z-15756858-a489-4ced-af47-81a00e8e313e.json');
const mainBytes = fs.readFileSync(mainPath), main = JSON.parse(mainBytes);
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
async function run() {
  const prefix = path.join(__dirname, `A05-source-events-independent-cold-${new Date().toISOString().replace(/:/g, '-')}-${crypto.randomUUID()}`);
  const receipt = { schemaVersion: 1, completed: false, checks: [], main: path.basename(mainPath),
    mainSHA: sha(mainBytes), helperSHA: sha(fs.readFileSync(__filename)), dbName: main.dbName,
    originalDbName: main.originalDbName, tenantId: main.tenantId,
    qualification: 'Independent fresh native ledger/Mongo reads of reconstructed isolated owner clone. No ingestion, publication, bootstrap, index creation or deletion. Original database read only.' };
  let clone, original;
  const save = () => fs.writeFileSync(`${prefix}.json`, JSON.stringify(receipt, null, 2));
  const check = async (name, action) => { receipt.stage = name; save(); const result = await action();
    receipt.checks.push({ name, pass: true, result }); save(); };
  try {
    assert.equal(main.completed, true); assert.equal(main.checks.length, 9);
    base.setCloneDatabase(main.dbName); clone = await base.connect(); original = await base.connectOriginalReadonly();
    const beforeClone = await base.snapshot(clone), beforeOriginal = await base.snapshot(original);
    fs.writeFileSync(`${prefix}-clone-before.ejson`, base.raw(beforeClone));
    fs.writeFileSync(`${prefix}-original-before.ejson`, base.raw(beforeOriginal));
    receipt.cloneBeforeRaw = `${path.basename(prefix)}-clone-before.ejson`;
    receipt.originalBeforeRaw = `${path.basename(prefix)}-original-before.ejson`;
    await check('independent-whole-clone-matches-completed-native-tail-final', async () => {
      assert.equal(base.raw(beforeClone), fs.readFileSync(path.join(__dirname, main.afterRaw), 'utf8'));
      assert.equal(sha(base.raw(beforeClone)), main.afterSHA);
      assert.equal(beforeClone.operator_first_exact_crossings.length, 2);
      return { SHA: main.afterSHA, collections: Object.keys(beforeClone).length, eventRows: 2 };
    });
    const ledger = base.ExactCrossingLedger.fromConnection(clone, main.dbName, base.limits);
    const assignment = main.config.assignments[0];
    const access = { tenantId: main.tenantId, publisherId: assignment.publisherId, activeProducerGeneration: '1',
      allowedContractVersions: [1], cameraId: assignment.canonicalCameraId, boundaryId: assignment.boundaryId };
    await check('fresh-native-frozen-interval-totals-and-both-immutable-receipts', async () => {
      const totals = await ledger.totals(base.readerAccess, main.range);
      assert.deepEqual(totals, { acceptedEvents: 2, entryCrossings: 10, exitCrossings: 2 });
      assert.deepEqual(await ledger.readReceipt(access, main.inputs.newer), main.newerReceipt);
      assert.deepEqual(await ledger.readReceipt(access, main.inputs.late), main.lateReceipt);
      assert.equal(sha(base.raw(beforeClone.operator_first_exact_crossings)), main.acceptedRowsSHA);
      return { totals, receipts: { newer: main.newerReceipt, late: main.lateReceipt }, rowsSHA: main.acceptedRowsSHA };
    });
    await check('native-retained-camera-site-line-and-permission-authority-exact', async () => {
      const camera = beforeClone.cameras.find(row => row.tenantId === main.tenantId && row.cameraId === assignment.canonicalCameraId);
      const site = beforeClone.sites.find(row => row.tenantId === main.tenantId && row.id === camera.siteId);
      const published = beforeClone.camera_calibrations.find(row => row.tenantId === main.tenantId && row.status === 'published');
      const binding = beforeClone.iam_principal_bindings.find(row => row.tenantId === main.tenantId && row.scope === 'site' && row.scopeId === site.id);
      assert(published.entranceLines.some(row => row.id === assignment.boundaryId && row.enabled));
      assert(beforeClone.iam_role_permissions.some(row => row.tenantId === main.tenantId && row.roleId === binding.roleId && row.permissionId === 'analytics.global_kpis.read'));
      const names = Object.keys(beforeClone).filter(name => name !== 'operator_first_exact_crossings');
      for (const name of names) assert.equal(base.raw(beforeClone[name]), base.raw(beforeOriginal[name].filter(row => row.tenantId === main.tenantId)));
      return { cameraId: camera.cameraId, registryId: camera.id, siteId: site.id, publicationId: published.id,
        principalId: binding.principalId, roleId: binding.roleId, permissionId: 'analytics.global_kpis.read', exactOwnedCollections: names.length };
    });
    await check('original-whole-graph-unchanged-from-pre-clone-through-current-cold', async () => {
      assert.equal(base.raw(beforeOriginal), fs.readFileSync(path.join(__dirname, main.originalBeforeRaw), 'utf8'));
      assert.equal(base.raw(beforeOriginal), fs.readFileSync(path.join(__dirname, main.originalAfterRaw), 'utf8'));
      return { SHA: main.originalBeforeSHA, collections: Object.keys(beforeOriginal).length,
        rows: Object.values(beforeOriginal).reduce((n, rows) => n + rows.length, 0) };
    });
    await check('whole-current-cold-readonly-and-source-helper-custody', async () => {
      const afterClone = await base.snapshot(clone), afterOriginal = await base.snapshot(original);
      assert.equal(base.raw(afterClone), base.raw(beforeClone)); assert.equal(base.raw(afterOriginal), base.raw(beforeOriginal));
      fs.writeFileSync(`${prefix}-clone-after.ejson`, base.raw(afterClone));
      fs.writeFileSync(`${prefix}-original-after.ejson`, base.raw(afterOriginal));
      receipt.cloneAfterRaw = `${path.basename(prefix)}-clone-after.ejson`;
      receipt.originalAfterRaw = `${path.basename(prefix)}-original-after.ejson`;
      const currentPins = base.pins(); assert.deepEqual(currentPins, main.sourceAfter);
      for (const [file, expected] of Object.entries(currentPins)) assert.equal(sha(fs.readFileSync(path.join(root, file))), expected);
      assert.equal(sha(fs.readFileSync(path.join(__dirname, 'A05-source-events-clone-resume.cjs'))), main.helperSHA);
      assert.equal(sha(fs.readFileSync(mainPath)), receipt.mainSHA);
      assert.equal(sha(fs.readFileSync(__filename)), receipt.helperSHA);
      receipt.currentPins = currentPins;
      return { cloneSHA: sha(base.raw(afterClone)), originalSHA: sha(base.raw(afterOriginal)), sourceFiles: Object.keys(currentPins).length,
        mainReceiptUnchanged: true, helpersUnchanged: true };
    });
    receipt.stage = 'complete'; receipt.completed = true;
  } catch (e) { receipt.failure = { name: e.name, code: e.code, message: String(e.message).slice(0, 240) }; process.exitCode = 1; }
  finally { await clone?.close(); await original?.close(); receipt.cleanup = { connectionsClosed: true, noListenersOrChildren: true };
    save(); console.log(JSON.stringify({ completed: receipt.completed, checks: receipt.checks.length, stage: receipt.stage, failure: receipt.failure, receipt: `${prefix}.json` })); }
}
run();
