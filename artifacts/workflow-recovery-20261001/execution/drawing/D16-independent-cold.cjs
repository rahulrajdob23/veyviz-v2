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
const d16Path = path.join(__dirname, 'D16-postcommit-resume-2026-10-03T16-53-11.823Z-e6b274e0-4b16-4cb9-b8ef-f5d36f484d51.json');
const handoffPath = path.join(__dirname, 'D16-owner-noop-source-handoff.json');
const d06 = JSON.parse(fs.readFileSync(d06Path, 'utf8'));
const d16 = JSON.parse(fs.readFileSync(d16Path, 'utf8'));
const handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const dbUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const receipt = {
  id: randomUUID(), scope: 'independent-cold-state-only', status: 'pending', checks: [],
  qualification: {
    successfulD16Receipt: path.relative(root, d16Path),
    successfulD16ReceiptSha256: sha(fs.readFileSync(d16Path)),
    passedD06Receipt: path.relative(root, d06Path),
    sourceHandoff: path.relative(root, handoffPath),
    sourceHandoffSha256: sha(fs.readFileSync(handoffPath)),
  },
  limits: ['Fresh Mongo cold reads only; no PUT, browser, fence validation, retry, publication, build, or source mutation.'],
};
const connections = {};
const load = (owner, file) => require(path.join(root, 'services', owner, 'dist', file + '.js'));

(async () => {
  try {
    assert.equal(d06.completed, true, 'passed_D06_baseline');
    assert.equal(d16.completed, true, 'successful_D16_replay_receipt');
    assert.equal(d16.D16Postcommit.completed, true, 'D16_postcommit_helper_completed');
    assert.equal(d16.D16Postcommit.actualHttp.status, 200, 'D16_actual_BFF_retry_200');
    assert.equal(d16.buildId, fs.readFileSync(path.join(root, 'apps/web/.next/BUILD_ID'), 'utf8').trim(), 'current_web_build_id');

    const sourceHandoff = handoff.records.find(row => row.file === 'services/topology/src/services/camera-calibrations.service.ts');
    assert(sourceHandoff, 'current_owner_source_handoff_record');
    const ownerSourcePath = path.join(root, sourceHandoff.file);
    const ownerDistPath = path.join(root, 'services/topology/dist/services/camera-calibrations.service.js');
    const ownerSourceSha = sha(fs.readFileSync(ownerSourcePath));
    const ownerDistSha = sha(fs.readFileSync(ownerDistPath));
    assert.equal(ownerSourceSha, sourceHandoff.afterSha256, 'owner_source_matches_handoff');
    const ownerPin = d16.pins.find(row => row.source.replaceAll('\\', '/') === sourceHandoff.file);
    assert(ownerPin, 'D16_source_dist_pair_pin');
    assert.equal(ownerPin.sourceSha, ownerSourceSha, 'source_matches_executed_D16');
    assert.equal(ownerPin.distSha, ownerDistSha, 'dist_matches_executed_D16');
    assert(fs.statSync(ownerDistPath).mtimeMs >= fs.statSync(ownerSourcePath).mtimeMs, 'dist_not_stale');

    const sourceWeb = {};
    for (const [file, expected] of Object.entries(d16.hashes.web)) {
      const actual = sha(fs.readFileSync(path.join(root, 'apps/web', file)));
      assert.equal(actual, expected, `current_web_source_matches_D16:${file}`);
      assert.equal(actual, d06.hashes.web[file], `current_web_source_matches_D06:${file}`);
      sourceWeb[file] = actual;
    }
    receipt.sourceCustody = {
      topologySource: { file: sourceHandoff.file, sha256: ownerSourceSha },
      topologyDist: { file: path.relative(root, ownerDistPath), sha256: ownerDistSha },
      webBuildId: d16.buildId,
      webFiles: sourceWeb,
      sourceHandoffMatched: true,
    };
    receipt.checks.push({ name: 'D16_owner_source_dist_handoff_and_9_Web_files_build_custody', passed: true });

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
    const calibration = c.model('D16IndependentColdCalibration', CameraCalibrationSchema);
    const camera = c.model('D16IndependentColdCamera', CameraSchema);
    const native = await new CameraCalibrationsService(calibration, camera, undefined, undefined, undefined).getForCamera(d06.tenantId, 'coordinate-camera');
    receipt.native = JSON.parse(JSON.stringify(native.data));
    assert.deepEqual(receipt.native.draft, d16.seam.draft, 'current_native_draft_matches_successful_D16_before_after_noop_state');
    assert.deepEqual(receipt.native.published, d16.seam.published, 'current_native_publication_matches_successful_D16');
    assert.equal(receipt.native.published.calibrationVersion, 4);
    const selected = receipt.native.draft.drawingRuleSet.rules.find(row => row.ruleId === d16.retainedOwnerSeam.selectedRuleId);
    assert(selected, 'stable_selected_rule_exists');
    assert.equal(selected.geometryId, d16.retainedOwnerSeam.copyGeometryId);
    assert.equal(selected.name, 'D16 retry after postcommit response loss');
    assert.equal(receipt.native.draft.audit.updatedAt, d16.D16Postcommit.before.auditUpdatedAt, 'no_op_preserved_owner_audit');
    assert.equal(d16.D16Postcommit.after.auditUpdatedAt, receipt.native.draft.audit.updatedAt);
    receipt.checks.push({ name: 'independent_native_current_draft_publication_and_owner_audit_match_successful_D16', passed: true });

    const calibrationCollection = calibration.collection.name;
    const currentHistory = EJSON.serialize(await c.collection(calibrationCollection).find({ tenantId: d06.tenantId, registryId: 'coordinate-camera', status: 'published' }).sort({ _id: 1 }).toArray(), { relaxed: false });
    const baselineHistory = d06.snapshots.final.topology[calibrationCollection].filter(row => row.tenantId === d06.tenantId && row.registryId === 'coordinate-camera' && row.status === 'published');
    assert.deepEqual(currentHistory, baselineHistory, 'immutable_published_history_matches_D06');
    receipt.publishedHistory = { count: currentHistory.length, versions: currentHistory.map(row => row.calibrationVersion), sha256: sha(Buffer.from(JSON.stringify(currentHistory))) };
    receipt.checks.push({ name: 'immutable_published_calibration_history_matches_passed_D06', passed: true });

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
    const out = path.join(__dirname, `D16-independent-cold-${new Date().toISOString().replaceAll(':', '-')}-${receipt.id}.json`);
    fs.writeFileSync(out, JSON.stringify(receipt, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ receipt: path.basename(out), status: receipt.status, checks: receipt.checks.length, error: receipt.error }));
  }
})();
