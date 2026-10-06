'use strict';
const assert = require('node:assert/strict'), mongoose = require('mongoose'), r = require('../ai-sync/runtime.cjs');
const files = ['camera-calibration', 'ai-rule-criteria', 'camera-calibration-readiness', 'ai-sync-report', 'topology-sync-event', 'sync-counter'];
async function snapshot(connection) { assert.match(connection.name, /^workflow_d21_[a-f0-9]{32}$/); const result = {}; for (const file of files) { const exports = r.product('topology', 'models/' + file + '.model.js'), schema = Object.entries(exports).find(([name]) => name.endsWith('Schema'))?.[1]; assert(schema); const model = connection.models['D21Cold' + file] ?? connection.model('D21Cold' + file, schema); const rows = await connection.db.collection(model.collection.name).find({}, { promoteValues: false, promoteLongs: false }).sort({ _id: 1 }).toArray(); result[file] = mongoose.mongo.BSON.EJSON.stringify(rows, null, 0, { relaxed: false }); } return result; }
module.exports = { snapshot };
