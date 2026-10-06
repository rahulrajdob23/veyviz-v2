'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../..');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const selected = Object.freeze({ ...JSON.parse(fs.readFileSync(path.join(__dirname, '../machine-rules/MR07-native-main-cold-partial-20261006.json'))).selected, siteId: 'site-neither', agentId: 'fixture-floor' });
function save(label, value) { const file = path.join(__dirname, 'Applying-human-' + label + '-' + new Date().toISOString().replaceAll(':', '-') + '.json'); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); return file; }
async function whole(connection) { const graph = {}; for (const name of (await connection.db.listCollections().toArray()).map(row => row.name).sort()) graph[name] = await connection.db.collection(name).find({}, { promoteValues: false, promoteLongs: false }).sort({ _id: 1 }).toArray(); return sha(require('mongoose').mongo.BSON.EJSON.stringify(graph, null, 2, { relaxed: false })); }
function publicError(error) { return require('../ai-sync/runtime.cjs').safeError(error); }
module.exports = { root, sha, selected, save, whole, publicError };
