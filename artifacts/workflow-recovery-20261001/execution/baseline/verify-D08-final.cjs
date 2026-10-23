const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const root = process.cwd();
const base = 'artifacts/workflow-recovery-20261001/execution/';
const mainPath = base + 'drawing/D08-history-each-2026-10-03T19-25-27.670Z-fbafc979-ddde-4cb8-9ce4-313b35fc64e7.json';
const coldPath = base + 'drawing/D08-history-each-independent-cold-2026-10-03T19-26-58.147Z-0f24d62d-6a74-42d8-9800-cb9a3c070285.json';
const priorPath = base + 'drawing/D08-history-connected-2026-10-03T17-06-35.544Z-4bc58bf0-79c4-4e6f-bfbc-647056132845.json';
const undoPrefixPath = base + 'drawing/D08-history-each-2026-10-03T19-12-46.849Z-d44432a1-9470-4c55-b6fa-5df6e8ecc72f.json';
const undoPhasesPath = undoPrefixPath.replace('.json', '-phases.json');
const load = file => JSON.parse(fs.readFileSync(file));
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const main = load(mainPath), cold = load(coldPath), prior = load(priorPath);
const history = main.D08HistoryEach;
const report = { status: 'running', mainPath, coldPath, priorPath, checks: [] };
function check(name, fn) { fn(); report.checks.push({ name, passed: true }); }
try {
  check('retained_actual_delete_history_and_save_prefix_complete', () => {
    assert.equal(prior.completed, true);
    assert.ok(prior.checks.every(check => check.passed));
    assert.equal(prior.D08.browserClosed, true);
    assert.equal(prior.tenantId, main.tenantId);
    assert.equal(prior.dbName, main.dbName);
    assert.ok(prior.D08.deleteDialog && prior.D08.save);
  });
  check('actual_four_edit_undo_redo_dirty_selection_geometry_and_new_branch', () => {
    assert.equal(main.completed, true);
    assert.ok(main.checks.every(check => check.passed));
    assert.equal(history.initial.dirty, false);
    const undo = history.resumedMissingUndoCreate[0];
    assert.equal(undo.dirty, false);
    assert.equal(undo.selectedRuleId, history.initial.selectedRuleId);
    assert.equal(undo.saveDraftDisabled, history.initial.saveDraftDisabled);
    assert.deepEqual(undo.geometry, history.initial.canvasGeometry);
    assert.ok(main.canvasGeometryOracleSeam.passed);
    assert.ok(main.canvasGeometryOracleSeam.movedVertexChangesOrderedPaths);
    const originalStates = [history.drawCreate, history.drag, history.rename, history.threshold];
    assert.equal(history.redoEach.length, 4);
    history.redoEach.forEach((redo, index) => {
      const expected = originalStates[index];
      assert.equal(redo.dirty, true);
      for (const field of ['selectedRuleId', 'geometryId', 'ruleName', 'shapeName', 'threshold']) assert.equal(redo[field], expected[field], field);
      assert.deepEqual(redo.canvasGeometry, expected.canvasGeometry);
    });
    assert.equal(history.newEditBranch.redoEnabled, false);
    assert.equal(history.newEditBranch.threshold, '27');
    assert.deepEqual(history.noBusinessWriteRequests, []);
    for (const field of ['sourceNativeUnchanged', 'publicationUnchanged', 'wholeNativeRawUnchanged', 'browserClosed']) assert.equal(history[field], true, field);
  });
  check('retained_current_build_individual_undo_prefix_qualified_only_before_rgb_failure', () => {
    const prefix = load(undoPrefixPath), phases = load(undoPhasesPath);
    assert.equal(prefix.completed, false);
    assert.equal(prefix.buildId, cold.sourceCustody.buildId);
    assert.match(prefix.error.message, /undo_create_restores_initial_geometry/);
    const passed = new Set(phases.steps.filter(step => step.state === 'passed').map(step => step.name));
    for (const name of ['undo_threshold_restores_value', 'undo_threshold_keeps_rename', 'undo_threshold_keeps_dragged_geometry', 'undo_rename_restores_name', 'undo_rename_keeps_threshold', 'undo_rename_keeps_dragged_geometry', 'undo_drag_restores_pre_drag_rendered_geometry', 'undo_drag_keeps_name', 'undo_drag_keeps_threshold', 'undo_create_restores_actual_initial_dirty_state']) assert.ok(passed.has('assert:' + name), name);
    const failed = phases.steps.filter(step => step.state === 'failed');
    assert.equal(failed.length, 1);
    assert.equal(failed[0].name, 'assert:undo_create_restores_initial_geometry');
  });
  check('independent_cold_whole_state_and_exact_receipt_custody', () => {
    assert.equal(cold.status, 'cold_checks_pass');
    assert.equal(cold.checks.length, 4);
    assert.ok(cold.checks.every(check => check.passed));
    assert.equal(sha(mainPath), cold.lineage.tailSha256);
    assert.deepEqual(cold.wholeCurrentBefore, cold.wholeCurrentAfter);
    assert.equal(crypto.createHash('sha256').update(Buffer.from(JSON.stringify(cold.wholeCurrentAfter))).digest('hex'), cold.wholeCurrentSha256);
  });
  check('named_web_revision_and_native_source_dist_current', () => {
    assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID', 'utf8').trim(), cold.sourceCustody.buildId);
    assert.equal(cold.sourceCustody.buildId, 'PHv4HRyfDblV6aSF3A27o');
    for (const [file, digest] of Object.entries(cold.sourceCustody.webFiles)) assert.equal(sha(path.join('apps/web', file)), digest, file);
    assert.equal(main.pins.length, 70);
    for (const pair of main.pins) {
      assert.equal(sha(pair.source), pair.sourceSha, pair.source);
      assert.equal(sha(pair.dist), pair.distSha, pair.dist);
    }
  });
  report.status = 'pass';
} catch (error) { report.status = 'fail'; report.error = { message: error.message, stack: error.stack }; process.exitCode = 1; }
report.receipts = [mainPath, coldPath, priorPath, undoPrefixPath, undoPhasesPath].map(file => ({ file, sha256: sha(file) }));
fs.writeFileSync(base + 'baseline/D08-final-independent-verification.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify({ status: report.status, checks: report.checks, error: report.error?.message }));
