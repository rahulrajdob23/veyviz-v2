'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const r = require('./runtime.cjs');
const retained = [
  'escalation-autonomous-real-mongo-2026-10-02T09-56-06.720Z-4ecc6e45-9a83-4010-a00b-28a4c7a403f2.json',
  'recovery-conflicts-real-mongo-2026-10-02T10-03-40.288Z-88e92c54-b76c-4746-b539-8838713f843f.json',
];
const hash = value => createHash('sha256').update(value).digest('hex');
function canonical(value) {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value._bsontype) return JSON.stringify(value.toString());
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
function pins() {
  const files = new Set([__filename, path.join(__dirname, 'runtime.cjs'), ...retained.map(name => path.join(__dirname, name))]);
  for (const file of Object.keys(require.cache)) {
    const relative = path.relative(r.root, file).replaceAll('\\', '/');
    if (!/^(services|libs)\/.+\/dist\/.+\.js$/.test(relative)) continue;
    files.add(file);
    const source = file.replace(/([\\/])dist([\\/])/, '$1src$2').replace(/\.js$/, '.ts');
    if (fs.existsSync(source)) files.add(source);
  }
  for (const name of fs.readdirSync(__dirname).filter(name => /^LP06-.*\.(cjs|ps1)$/.test(name))) files.add(path.join(__dirname, name));
  return Object.fromEntries([...files].sort().map(file => [path.relative(r.root, file).replaceAll('\\', '/'), hash(fs.readFileSync(file))]));
}
function verifyPins(expected) { for (const [file, digest] of Object.entries(expected)) assert.equal(hash(fs.readFileSync(path.join(r.root, file))), digest, 'custody:' + file); }
async function whole(conn) {
  const result = {};
  for (const { name } of (await conn.db.listCollections().toArray()).sort((a,b) => a.name.localeCompare(b.name))) {
    const docs = (await conn.collection(name).find({}).toArray()).map(canonical).sort();
    result[name] = { count: docs.length, sha256: hash('[' + docs.join(',') + ']') };
  }
  return result;
}
async function originals() {
  const results = {};
  for (const name of retained) {
    const receipt = JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
    const conn = await r.connection(receipt.dbName);
    try { results[receipt.dbName] = await whole(conn); } finally { await conn.close(); }
  }
  return results;
}
function write(prefix, value) {
  const name = `${prefix}-${new Date().toISOString().replaceAll(':','-')}-${r.randomUUID()}.json`;
  fs.writeFileSync(path.join(__dirname, name), JSON.stringify(value, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ artifact: name, completed: value.completed, stage: value.stage, error: value.error }));
  return name;
}
async function state(conn, fixture) {
  const session = await conn.collection('lpr_visit_sessions').findOne({ tenantId: fixture.tenantId, id: fixture.visitId });
  assert.ok(session, 'owned native visit exists');
  const action = session.operatorActions.find(item => item.id === fixture.actionId);
  assert.ok(action, 'owned native action exists');
  const alertId = action.notificationIntent.alertId;
  return { session, action,
    alerts: await conn.collection('alerts').find({ tenantId: fixture.tenantId, id: alertId }).toArray(),
    workflows: await conn.collection('alerts_workflow_outbox').find({ tenantId: fixture.tenantId, eventType: 'alerts.alert.created.v1', aggregateId: alertId }).toArray(),
    commands: await conn.collection('lpr_outbox_events').find({ tenantId: fixture.tenantId, eventType: 'lpr.visit-session.decision.requested' }).toArray(),
    summaries: await conn.collection('lpr_outbox_events').find({ tenantId: fixture.tenantId, eventType: 'lpr.analytics-summary-fact.v1', 'payload.summary.decision': 'escalated' }).toArray(),
    facts: await conn.collection('lpr_analytics_summary_facts').find({ tenantId: fixture.tenantId, 'summary.decision': 'escalated' }).toArray() };
}
function assertRecovered(value, initial, claim) {
  assert.equal(value.session.operatorActions.length, 1);
  assert.equal(value.action.principalId, 'LP06-owned-human');
  assert.equal(value.action.createdBySubject, 'LP06-owned-human');
  assert.equal(value.action.createdAt, initial.action.createdAt);
  assert.equal(value.action.notificationIntent.status, 'emitted');
  assert.ok(value.action.notificationIntent.emittedAt >= claim.claimedAt + 30000, 'real native lease elapsed before completion');
  assert.equal(value.alerts.length, 1); assert.equal(value.workflows.length, 1);
  assert.equal(value.commands.length, 1); assert.equal(value.summaries.length, 1); assert.equal(value.facts.length, 1);
  assert.equal(value.summaries[0].status, 'published');
  const fact = value.facts[0], payload = value.summaries[0].payload;
  for (const key of ['factId','factType','schemaVersion','sourceService','consumerService','tenantId','occurredAt','causationEventId','idempotencyKey','aggregate','summary']) assert.equal(canonical(fact[key]), canonical(payload[key]), 'native Analytics field:' + key);
  assert.equal(fact.causationEventId, value.commands[0].eventId);
}
module.exports = { r, fs, path, assert, hash, canonical, pins, verifyPins, whole, originals, write, state, assertRecovered, retained };
