'use strict';
// Independent source-count/backtest readback. Never creates owners, data or forecasts.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto'), mongoose = require('mongoose');
const hash = value => createHash('sha256').update(mongoose.mongo.BSON.EJSON.stringify(value, { relaxed: false })).digest('hex');
const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
async function main() {
  const prior = JSON.parse(fs.readFileSync(path.join(__dirname, 'r3-r4-real-owner.json'), 'utf8'));
  assert.equal(prior.status, 'passed'); assert.match(prior.dbName, /^workflow_reports_forecast_[a-f0-9]{32}$/);
  const mode = process.argv[2]; assert(['main', 'cold'].includes(mode));
  const original = mode === 'cold' ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : null;
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', {
    dbName: prior.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const proof = { mode, at: new Date().toISOString(), completed: false, acceptedFamily: false,
    dbName: prior.dbName, reportRunId: prior.runId, missing: ['Actual seasonal golden owner history',
      'Actual ReportsService history authority/provider and generated available forecast', 'Authenticated Web display/cold and PDF forecast method check'], checks: [] };
  const output = path.join(__dirname, `R17-retained-forecast-${mode}-${Date.now()}.json`);
  try {
    const runs = connection.db.collection('reportRuns');
    const predicate = { tenantId: prior.scope.tenantId, reportRunId: prior.runId };
    const row = await runs.findOne(predicate); assert(row); const before = hash(row);
    const forecast = row.snapshot.template.forecast;
    assert.equal(forecast.status, 'available'); assert.equal(forecast.scope.watermark, String(prior.throughRevision));
    assert.equal(forecast.scope.sourceRevision, `alerts.incidents.changes.page.v2@${prior.throughRevision}`);
    assert.equal(row.snapshot.fixtureCoverageManifest.provenance.kind, 'synthetic_fixture_manifest');
    const changes = await connection.db.collection('alerts_incident_changes').find({
      tenantId: prior.scope.tenantId, revision: { $lte: prior.throughRevision } }).sort({ revision: 1 }).toArray();
    assert.equal(changes.length, prior.throughRevision);
    const state = new Map();
    for (const [index, change] of changes.entries()) {
      assert.equal(change.revision, index + 1);
      if (change.after) state.set(change.sourceEventId, change.after); else state.delete(change.sourceEventId);
    }
    const source = [...state.values()].filter(x => prior.scope.cameraIds.includes(x.cameraId) && x.siteId === prior.scope.siteId && x.occurredAt >= prior.scope.from && x.occurredAt < prior.scope.to);
    const days = Array.from({ length: 84 }, (_, index) => new Date(prior.scope.from + index * 86400000).toISOString().slice(0, 10));
    const values = days.map(day => source.filter(x => new Date(x.occurredAt).toISOString().startsWith(day)).length);
    assert.equal(source.length, 168); assert.deepEqual(values, Array(84).fill(2));
    assert.deepEqual(row.snapshot.template.incidentFacts.daily.map(x => x.detectionCount), values);
    assert.deepEqual(forecast.trainingRange, { fromDay: days[0], throughDay: days[55] });
    assert.deepEqual(forecast.method.heldOutOrigins, [56, 63, 70, 77]);
    const prediction = (origin, horizon) => ({
      candidate: mean(values.slice(0, origin).filter((_, index) => index % 7 === (origin + horizon - 1) % 7)),
      lag7: values[origin + horizon - 8], trailing7: mean(values.slice(origin - 7, origin)) });
    const errors = { candidate: [], lag7: [], trailing7: [] };
    for (let horizon = 1; horizon <= 7; horizon++) {
      const candidateErrors = [];
      for (const origin of [56, 63, 70, 77]) {
        assert(origin + horizon - 1 < values.length);
        const predictions = prediction(origin, horizon), actual = values[origin + horizon - 1];
        for (const key of Object.keys(errors)) errors[key].push(Math.abs(predictions[key] - actual));
        candidateErrors.push(Math.abs(predictions.candidate - actual));
      }
      assert.equal(forecast.quality.perHorizon[horizon - 1].candidateMae, mean(candidateErrors));
      const trainingErrors = [];
      for (let origin = 7; origin + horizon - 1 < 56; origin++) trainingErrors.push(Math.abs(prediction(origin, horizon).candidate - values[origin + horizon - 1]));
      trainingErrors.sort((a, b) => a - b); const rank = Math.ceil(.9 * (trainingErrors.length + 1));
      assert.deepEqual(forecast.calibration[horizon - 1], { horizon, sampleCount: trainingErrors.length, rank, radius: trainingErrors[rank - 1] });
      assert.deepEqual(forecast.forecast[horizon - 1], { horizon, day: new Date(prior.scope.to + (horizon - 1) * 86400000).toISOString().slice(0, 10), point: prediction(84, horizon).candidate, lower: 2, upper: 2 });
    }
    const numeric = { candidateMae: mean(errors.candidate), lag7Mae: mean(errors.lag7), trailing7MeanMae: mean(errors.trailing7) };
    for (const [key, value] of Object.entries(numeric)) assert.equal(forecast.quality[key], value);
    assert.equal(forecast.quality.accepted, numeric.candidateMae <= numeric.lag7Mae && numeric.candidateMae <= numeric.trailing7MeanMae);
    const renderFile = path.join(process.cwd(), 'services/reports/dist/services/reports/src/services/report-enterprise-html.renderer.js');
    const { renderEnterpriseReportHtml } = require(renderFile);
    const html = renderEnterpriseReportHtml({ data: row.snapshot.template });
    assert(html.includes('Held-out mean absolute error')); assert(html.includes(forecast.forecast[0].day));
    assert(html.includes('Four held-out observations per horizon cannot establish 90% coverage'));
    const unavailable = await runs.findOne({ tenantId: prior.scope.tenantId, 'snapshot.template.forecast.status': 'unavailable' });
    assert(unavailable); assert.equal(unavailable.snapshot.template.forecast.forecast.length, 0);
    assert.equal(unavailable.snapshot.template.forecast.reason, 'history_owner_unavailable');
    assert.equal(hash(await runs.findOne(predicate)), before);
    proof.custody = { frozenRowSHA256: before, sourceRowsSHA256: hash(changes), htmlSHA256: hash(html) };
    if (original) { assert.equal(original.completed, true); assert.equal(original.mode, 'main'); assert.deepEqual(proof.custody, original.custody); }
    fs.writeFileSync(output.replace('.json', '.html'), html, { flag: 'wx' });
    proof.numeric = numeric; proof.seasonalGolden = false; proof.authority = 'synthetic fixture only';
    proof.checks = ['Actual 168 revision-limited source changes independently derive84 constant daily counts',
      'Stored method/training range/held-out errors/baselines/horizon/bands independently agree',
      'Current native renderer displays stored forecast methodology and interval warning',
      'Actual unavailable native frozen snapshot retains reason and no points', 'Original stored row unchanged'];
    proof.completed = true;
  } catch (error) { proof.error = error.message; throw error; }
  finally { await connection.close(); fs.writeFileSync(output, JSON.stringify(proof, null, 2), { flag: 'wx' }); console.log(output); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
