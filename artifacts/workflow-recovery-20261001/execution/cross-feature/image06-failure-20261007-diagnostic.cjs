'use strict';
// Source-only diagnostic attachment: no owner, connection, or effect on import.
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const known = new Set(['There is no matching message handler defined in the remote service.', 'Internal server error', 'Connection closed', 'invalid internal token for policy-audit service', 'POLICY_AUDIT_DB configuration is required for policy-audit persistence.']);
function safeError(error) {
  const scalar = key => { try { const value = error?.[key]; return typeof value === 'string' ? value : undefined; } catch { return undefined; } };
  const text = typeof error === 'string' ? error : scalar('message');
  const rawCode = scalar('code'), code = /^(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|EADDRINUSE|ENOTFOUND|ERR_INVALID_ARG_TYPE|[0-9][0-9A-Z]{4})$/.test(rawCode ?? '') ? rawCode : undefined;
  const message = known.has(text) ? text : code ? 'transport-or-database-error:' + code : '[unrecognized-message-redacted]';
  const type = error === null ? 'null' : Array.isArray(error) ? 'array' : typeof error;
  const name = scalar('name');
  // Hash only this bounded safe representation, never an arbitrary error/payload/token.
  const result = { type, name: /^(?:Error|TypeError|AssertionError|TimeoutError|EmptyError|MongoServerError|ReplyError)$/.test(name ?? '') ? name : undefined, code, message };
  return { ...result, safeSHA256: sha(JSON.stringify(result)) };
}
async function prepare({ topology, fixture, receipt, save, auditOwner }) {
  assert.equal(typeof save, 'function');
  const diagnostic = receipt.image06FailureDiagnostic = { sourceOnlySuccessor: true, familyAccepted: false, events: [], auditOwnerPoolPresent: Boolean(auditOwner?.pool), policyAuditHostIsLoopback: process.env.POLICY_AUDIT_SERVICE_HOST === '127.0.0.1', policyAuditPort: Number(process.env.POLICY_AUDIT_SERVICE_PORT) };
  const restores = [], camera = topology.args[1];
  function trace(owner, method, label) {
    assert.equal(typeof owner?.[method], 'function', label);
    const own = Object.getOwnPropertyDescriptor(owner, method), original = owner[method];
    Object.defineProperty(owner, method, { configurable: true, writable: true, value: async function (...args) {
      const event = { boundary: label, state: 'entered' }; assert(diagnostic.events.length < 80); diagnostic.events.push(event); save();
      try { const result = await original.apply(this, args); event.state = 'returned'; save(); return result; }
      catch (error) { event.state = 'rejected'; event.error = safeError(error); diagnostic.firstFailure ??= { boundary: label, error: event.error }; save(); throw error; }
    } });
    restores.push(() => own ? Object.defineProperty(owner, method, own) : delete owner[method]);
  }
  try {
  trace(topology.sites, 'upsert', 'SitesService.upsert');
  trace(topology.args[0], 'create', 'AgentsService.create');
  trace(camera, 'upsert', 'CamerasService.upsert');
  trace(topology.outbox, 'withTransaction', 'TopologySyncOutboxService.withTransaction');
  trace(camera.policyAudit, 'record', 'Topology.PolicyAuditService.record');
  trace(camera.policyAudit, 'send', 'Topology.PolicyAuditService.send');
  trace(auditOwner, 'record', 'Candidate.PolicyAuditRuntimeService.record');
  trace(camera.aiRegistry, 'upsert', 'AiCameraRegistryService.upsert');
  trace(camera.runtimeConfigRefresh, 'requestRefresh', 'RuntimeConfigRefreshService.requestRefresh');
  trace(camera.runtimeConfigRefresh, 'publishTenantSnapshot', 'RuntimeConfigRefreshService.publishTenantSnapshot');
  save(); return await require('./C03-C05-native-topology-scope-20261006.cjs').prepare({ topology, fixture, receipt }); }
  catch (error) { diagnostic.firstFailure ??= { boundary: 'native-topology-scope', error: safeError(error) }; save(); throw error; }
  finally { for (const restore of restores.reverse()) restore(); }
}
async function check() {
  const noHandler = safeError('There is no matching message handler defined in the remote service.');
  assert.equal(noHandler.type, 'string'); assert.match(noHandler.message, /matching message handler/); assert.match(noHandler.safeSHA256, /^[a-f0-9]{64}$/);
  for (const error of [undefined, null, { secret: 'private', message: 'private', code: 'private' }, 'eyJprivate.secret', new Error('postgres://private:private@host/db')]) assert(!JSON.stringify(safeError(error)).includes('private'));
  assert.equal(safeError(Object.assign(new Error('private'), { code: 'ECONNREFUSED' })).code, 'ECONNREFUSED');
  const scopeKey = require.resolve('./C03-C05-native-topology-scope-20261006.cjs'), prior = require.cache[scopeKey], rejection = noHandler.message;
  const owner = { record: async () => { throw rejection; } }, audit = { record: async function () { return this.send(); }, send: async () => owner.record() }, camera = { policyAudit: audit, aiRegistry: { upsert: async () => {} }, runtimeConfigRefresh: { requestRefresh: async () => {}, publishTenantSnapshot: async () => {} }, upsert: async () => audit.record() }, topology = { sites: { upsert: async () => {} }, args: [{ create: async () => {} }, camera], outbox: { withTransaction: async () => {} } }, receipt = {}, original = owner.record;
  require.cache[scopeKey] = { exports: { prepare: async () => camera.upsert() } };
  try {
    await assert.rejects(prepare({ topology, fixture: {}, receipt, save: () => {}, auditOwner: owner }), error => error === rejection);
    assert.equal(receipt.image06FailureDiagnostic.firstFailure.boundary, 'Candidate.PolicyAuditRuntimeService.record'); assert.equal(owner.record, original);
    assert(receipt.image06FailureDiagnostic.events.every(event => event.state === 'rejected'));
  } finally { if (prior) require.cache[scopeKey] = prior; else delete require.cache[scopeKey]; }
  console.log(JSON.stringify({ sourceOnly: true, safeErrorChecksPassed: true, owners: 0, authFlows: 0, familyAccepted: false }));
}
module.exports = { safeError, prepare, check };
if (require.main === module) { assert.equal(process.argv[2], '--check'); check().catch(error => { console.error(safeError(error)); process.exitCode = 1; }); }
