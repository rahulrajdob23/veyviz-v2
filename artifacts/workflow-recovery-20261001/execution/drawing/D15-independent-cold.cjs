'use strict';
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { EJSON } = require('bson');
const { whole } = require('./D06-selected-copy-resume-browser.cjs');
const { deadline, safeError } = require('../ai-sync/runtime.cjs');

const root = path.resolve(__dirname, '../../../..');
const d06Path = path.join(__dirname, 'D06-selected-copy-resume-2026-10-03T16-16-40.168Z-0427f92c-2628-472e-a6dd-0df00703409e.json');
const resumedPath = path.join(__dirname, 'D15-D16-resumed-2026-10-03T16-30-24.670Z-8075725e-8e04-4187-bcdb-8f95ece22b76.json');
const d06 = JSON.parse(fs.readFileSync(d06Path, 'utf8'));
const resumed = JSON.parse(fs.readFileSync(resumedPath, 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const dbUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const receipt = {
  id: randomUUID(), scope: 'independent-cold-state-only', status: 'pending', checks: [],
  executionQualification: {
    d06BaselineReceipt: path.relative(root, d06Path),
    resumedReceipt: path.relative(root, resumedPath),
    resumedReceiptSha256: sha(fs.readFileSync(resumedPath)),
    helper: resumed.executedPrefixQualification?.originalHelper,
    helperSha256: resumed.executedPrefixQualification?.originalHelperSha,
    source: resumed.executedPrefixQualification?.overlaySource,
    sourceSha256: resumed.executedPrefixQualification?.overlaySourceSha,
    priorFailure: resumed.executedPrefixQualification?.failure,
    strictPrefixOnly: true,
    fullFamilyStatus: 'not_pass; original D15 runner timed out at navigation click; resumed runner reached postcommit D16 retry 409',
  },
  limits: ['Read-only native Mongo owner reads and raw snapshots only; no save, browser, retry, setup, publication, or source/build change.'],
};
const connections = {};
const load = (owner, file) => require(path.join(root, 'services', owner, 'dist', file + '.js'));

(async () => {
  try {
    assert.equal(d06.completed, true, 'passed_D06_baseline_required');
    assert.equal(d06.buildId, resumed.buildId, 'same_retained_web_build');
    assert.equal(d06.buildId, fs.readFileSync(path.join(root, 'apps/web/.next/BUILD_ID'), 'utf8').trim(), 'current_web_build_id');
    assert.equal(resumed.failureColdState.nativePublished.calibrationVersion, 4, 'D16_failure_receipt_published_v4');
    assert.equal(resumed.failureColdState.nativeDraft.drawingRuleSet.rules.find(r => r.ruleId === resumed.retainedOwnerSeam.selectedRuleId)?.name, 'D16 retry after postcommit response loss', 'late_D16_draft_name_declared');

    const currentSourceHashes = {};
    for (const [file, expected] of Object.entries(d06.hashes.web)) {
      const actual = sha(fs.readFileSync(path.join(root, 'apps/web', file)));
      assert.equal(actual, expected, `D06_web_source_custody:${file}`);
      assert.equal(actual, resumed.hashes.web[file], `resumed_web_source_custody:${file}`);
      currentSourceHashes[file] = actual;
    }
    receipt.sourceWeb = { buildId: d06.buildId, webFiles: currentSourceHashes, unchangedFromD06AndResumedRuns: true };

    for (const [owner, dbName] of Object.entries({ topology: d06.dbName, analytics: `${d06.dbName}_analytics` })) {
      connections[owner] = await deadline(mongoose.createConnection(dbUri, {
        dbName, serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000,
        maxPoolSize: 2, autoCreate: false, autoIndex: false,
      }).asPromise(), `cold_${owner}`);
    }
    receipt.wholeCurrentBefore = await whole(connections);

    const c = connections.topology;
    const { CameraCalibrationSchema } = load('topology', 'models/camera-calibration.model');
    const { CameraSchema } = load('topology', 'models/camera.model');
    const { CameraCalibrationsService } = load('topology', 'services/camera-calibrations.service');
    const calibration = c.model('D15IndependentColdCalibration', CameraCalibrationSchema);
    const camera = c.model('D15IndependentColdCamera', CameraSchema);
    const native = await new CameraCalibrationsService(calibration, camera, undefined, undefined, undefined).getForCamera(d06.tenantId, 'coordinate-camera');
    receipt.native = JSON.parse(JSON.stringify(native.data));
    assert.deepEqual(receipt.native.draft, resumed.failureColdState.nativeDraft, 'native_cold_draft_matches_actual_D16_failure_readback');
    assert.deepEqual(receipt.native.published, resumed.failureColdState.nativePublished, 'native_cold_publication_matches_actual_D16_failure_readback');
    assert.equal(receipt.native.published.calibrationVersion, 4);
    const selectedRuleId = resumed.retainedOwnerSeam.selectedRuleId;
    const rule = receipt.native.draft.drawingRuleSet.rules.find(r => r.ruleId === selectedRuleId);
    assert(rule && rule.geometryId === resumed.retainedOwnerSeam.copyGeometryId, 'same_existing_synthetic_rule_and_geometry');
    receipt.draftQualification = { ruleId: rule.ruleId, geometryId: rule.geometryId, currentName: rule.name ?? rule.ruleName, laterD16DraftEditsDeclared: ['D15 later dirty edit', 'D16 retry after precommit loss', 'D16 retry after postcommit response loss'] };
    receipt.checks.push({ name: 'independent_cold_native_draft_and_published_match_D16_failure_cold_readback_v4', passed: true });

    const calibrationCollection = calibration.collection.name;
    const currentPublished = EJSON.serialize(await c.collection(calibrationCollection).find({ tenantId: d06.tenantId, registryId: 'coordinate-camera', status: 'published' }).sort({ _id: 1 }).toArray(), { relaxed: false });
    const baselinePublished = d06.snapshots.final.topology[calibrationCollection].filter(row => row.tenantId === d06.tenantId && row.registryId === 'coordinate-camera' && row.status === 'published');
    assert.deepEqual(currentPublished, baselinePublished, 'published_calibration_rows_unchanged_since_D06_version4');
    receipt.publishedHistory = { rows: currentPublished.length, versions: currentPublished.map(row => row.calibrationVersion), sha256: sha(Buffer.from(JSON.stringify(currentPublished))), unchangedFromPassedD06Final: true };
    receipt.checks.push({ name: 'published_v4_and_all_published_history_rows_unchanged_since_D06', passed: true });

    receipt.wholeCurrentAfter = await whole(connections);
    assert.deepEqual(receipt.wholeCurrentAfter, receipt.wholeCurrentBefore, 'whole_current_topology_and_analytics_raw_stable_across_two_cold_reads');
    receipt.wholeCurrentSha256 = sha(Buffer.from(JSON.stringify(receipt.wholeCurrentBefore)));
    receipt.checks.push({ name: 'whole_current_topology_and_analytics_before_after_raw_equal', passed: true });
    receipt.status = 'cold_checks_pass';
  } catch (error) {
    receipt.error = safeError(error);
    receipt.status = 'cold_checks_failed';
    process.exitCode = 1;
  } finally {
    for (const connection of Object.values(connections)) {
      try { await connection.close(); }
      catch (error) { (receipt.cleanupErrors ??= []).push(safeError(error)); receipt.status = 'cold_checks_failed'; process.exitCode = 1; }
    }
    receipt.helperSha256 = sha(fs.readFileSync(__filename));
    const out = path.join(__dirname, `D15-independent-cold-${new Date().toISOString().replaceAll(':', '-')}-${receipt.id}.json`);
    fs.writeFileSync(out, JSON.stringify(receipt, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ receipt: path.basename(out), status: receipt.status, checks: receipt.checks.length, error: receipt.error }));
  }
})();
