'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
async function main() {
  assert.equal(process.env.R17_NATIVE_GATE_ADMISSION, 'granted', 'root resource admission required');
  const filename = process.argv[2]; assert(filename, 'exact completed native gate receipt required');
  const proof = JSON.parse(fs.readFileSync(filename)); assert.equal(proof.completed, true);
  assert.match(proof.tenantId, /^r17-checkpoint-[a-f0-9-]{36}$/);
  require('reflect-metadata'); const mongoose = require('mongoose');
  const load = file => require(path.join('E:/vw/wf-r17/services/alerts/dist', file));
  const { AlertSchema } = load('models/alert.model');
  const { AlertsIncidentChangeSchema, AlertsIncidentChangeCursorSchema } = load('models/alerts-incident-change.model');
  const { AlertsIncidentChangesService } = load('services/alerts-incident-changes.service');
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', {
    dbName: proof.dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const alerts = connection.model('AlertsCold', AlertSchema, 'alerts');
  const changes = connection.model('ChangesCold', AlertsIncidentChangeSchema, 'alerts_incident_changes');
  const cursors = connection.model('CursorsCold', AlertsIncidentChangeCursorSchema, 'alerts_incident_change_cursors');
  const service = new AlertsIncidentChangesService(changes, cursors, alerts);
  try {
    const before = await cursors.findOne({ tenantId: proof.tenantId }).lean();
    assert.equal(before.historyValid, false); assert.equal(before.historyCheckpointId, proof.checkpointId);
    const snapshot = await service.readSnapshot(proof.tenantId);
    assert.equal(snapshot.historyCoverage.valid, false); assert.equal(snapshot.throughRevision, 4);
    for (const [name, expected] of Object.entries(proof.custody)) {
      const rows = await connection.db.collection(name).find({ tenantId: proof.tenantId }).sort({ _id: 1 }).toArray();
      const sha256 = createHash('sha256').update(mongoose.mongo.BSON.EJSON.stringify(rows, { relaxed: false })).digest('hex');
      assert.equal(rows.length, expected.count, name); assert.equal(sha256, expected.sha256, name);
    }
    const output = `${filename.replace(/\.json$/, '')}-cold.json`;
    fs.writeFileSync(output, JSON.stringify({ completed: true, acceptedFamily: false, input: filename,
      tenantId: proof.tenantId, checkpointId: proof.checkpointId, throughRevision: snapshot.throughRevision,
      historyValid: false, custodyUnchanged: true,
      checks: ['Fresh process actual owner snapshot retains invalid durable checkpoint and byte-identical native collections'],
      limitations: ['Seasonal actual Reports generation/Web/PDF acceptance remains required'] }, null, 2), { flag: 'wx' });
    console.log(output);
  } finally { await connection.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
