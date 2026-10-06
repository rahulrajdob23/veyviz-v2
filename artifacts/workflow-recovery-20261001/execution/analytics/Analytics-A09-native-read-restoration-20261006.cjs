'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process'), mongoose = require('mongoose');
const effects = require('./Analytics-golden-connected-execute-20261005.cjs'), common = require('../lpr-watchlist/W06-runtime-common.cjs');
const r = require('../ai-sync/runtime.cjs'), root = common.root;
const load = name => JSON.parse(fs.readFileSync(path.join(__dirname, name)));
const baselineName = 'Analytics-A09-current-security-before-retained-ui-1791248106523.json';
const packet = load('Analytics-golden-connected-approval-packet-20261005.json'), baseline = load(baselineName).security;
const prior = load('Analytics-A09-retained-actual-2026-10-06T00-55-53.635Z.json');
const monitorPath = path.join(__dirname, '../lpr-watchlist/Analytics-A09-startup-04-main.monitor.json');
const monitor = JSON.parse(fs.readFileSync(monitorPath, 'utf8').replace(/^\uFEFF/, ''));
const receipt = { kind: 'Analytics-A09-native-read-restoration', completed: false,
  baseline: { file: baselineName, sha256: effects.sha(fs.readFileSync(path.join(__dirname, baselineName))) },
  monitor: { file: path.relative(root, monitorPath), sha256: effects.sha(fs.readFileSync(monitorPath)), nativeExit: monitor.nativeExit,
    abortReason: monitor.abortReason, lastCompletedNativeLog: monitor.runnerSummary, remainingOwnedPids: monitor.remainingOwnedPids },
  database: packet.target.mongoDatabase, authenticationFlows: 0, fixtureSeeds: 0, productChanges: 0, grantsRestored: [] };
const docker = args => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 262144 });
const containerName = 'workflow-w06-keycloak-26ad8a14';
const inspect = () => JSON.parse(docker(['inspect', containerName]))[0];
function viewContainer(value) { return { id: value.Id, running: value.State.Running, image: value.Image,
  configSHA256: effects.digest(value.Config), mountsSHA256: effects.digest(value.Mounts), portBindingsSHA256: effects.digest(value.HostConfig.PortBindings) }; }
async function guard(connection) {
  const source = await common.whole(connection.client.db(common.packet().clone.sourceDb));
  assert.deepEqual(source, common.packet().wholeAfter, 'original_Mongo_whole_changed');
  const dataset = load('Analytics-golden-connected-dataset-20261005.json');
  const fixed=load('Analytics-A03-A07-closed-pane-actual-2026-10-05T21-56-16.335Z.json').rawPeriodBaseline;assert(fixed);const measurement={from:fixed.from,to:fixed.to,anchor:fixed.to};
  const prefix = await require('./Analytics-A02-ca3e0df5d-session-resume-admission-20261005.cjs').prefixGate({ connection, dataset, measurement });
  const eventIds = [7, 8, 9].map(index => dataset.scope.prefix + '-measurement-' + index);
  const retainedEvents = await connection.db.collection('perimeter_events').find({ tenantId: dataset.scope.tenantId,
    $or: [{ sourceEventId: { $in: eventIds } }, { eventId: { $in: eventIds } }] }).sort({_id:1}).toArray();
  assert.equal(retainedEvents.length,3,'retained_native_events_7_8_9_required');
  return { originalMongoWholeSHA256: effects.digest(source), business: prefix.proof, nativeEvents789: retainedEvents.length, nativeEvents789SHA256: effects.digest(retainedEvents) };
}
async function main() {
  assert.equal(process.argv[2], '--execute');
  assert.equal(receipt.database, 'workflow_w06_26ad8a1446c443b1aafeb17999870e63');
  assert.equal(monitor.nativeExit,1);assert.equal(prior.auth.length,0);assert.equal(prior.permissionEffects.committed.length,3);assert(!prior.privateSessionCheckpoint); assert.equal(monitor.closed, true); assert.deepEqual(monitor.remainingOwnedPids, []);
  process.env.ROOT_A02_CANDIDATE_LEASE='ready';process.env.W06_RUNTIME_GATE='ready';process.env.ANALYTICS_RUN_PACKET=path.join(__dirname,'Analytics-A09-startup-run-packet-20261006.json');
  require('./Analytics-A09-retained-browser-20261006.cjs');const currentAdmission=require('./LP09-LP10-scoped-annotation-build-admission-20261006.cjs');currentAdmission.install();assert.equal(require('./Analytics-A02-candidate-admission-20261005.cjs').admitPins,currentAdmission.admitPins);effects.admit({directHumanApproval:true,packetSha256:load('Analytics-A09-startup-run-packet-20261006.json').analyticsPacket.sha256});receipt.composedBrowserImportsCurrentAdmission=true;
  const secure = require('dotenv').parse(fs.readFileSync('E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm'));
  assert(secure.INTERNAL_SERVICE_TOKEN && secure.FORENSICS_DB_PASSWORD);
  for (const key of Object.keys(process.env)) if (/REDIS|INTERNAL_SERVICE.*TOKEN_FILE|POLICY_AUDIT_DB_|DEVICE_IDENTITY_DB_/.test(key)) delete process.env[key];
  Object.assign(process.env, { NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: secure.INTERNAL_SERVICE_TOKEN, POLICY_AUDIT_INTERNAL_SERVICE_TOKEN: secure.INTERNAL_SERVICE_TOKEN,
    FORENSICS_DB_PASSWORD: secure.FORENSICS_DB_PASSWORD, PGPASSWORD: secure.FORENSICS_DB_PASSWORD,
    INTERNAL_SERVICE_TLS_ENABLED: 'false', POLICY_AUDIT_SERVICE_TLS_ENABLED: 'false',
    POLICY_AUDIT_DB_HOST: '127.0.0.1', POLICY_AUDIT_DB_PORT: '51470', POLICY_AUDIT_DB_USER: 'workflow_forensics',
    POLICY_AUDIT_DB_NAME: 'workflow_w06_audit_26ad8a1446c443b1aafeb17999870e63', POLICY_AUDIT_DB_PASSWORD: secure.FORENSICS_DB_PASSWORD, POLICY_AUDIT_DB_SSLMODE: 'disable' });
  let connection, auditApp, audit, references;
  const beforeContainer=inspect();assert.equal(beforeContainer.State.Running,false,'root_stopped_preserved_Keycloak_required');receipt.keycloakBefore=viewContainer(beforeContainer);const cipherFile='C:/secure/veyviz-A02-ca3e0df5d-session-20261005.dpapi';receipt.cipherBeforeSHA256=effects.sha(fs.readFileSync(cipherFile));assert.equal(receipt.cipherBeforeSHA256,'41593ecbb89590f18c54e00db82b3e80808e0f91d572f123558eac5e7f3b984f');
  try {
    connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',
      { dbName: receipt.database, maxPoolSize: 2, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 4000 }).asPromise();
    receipt.beforeGuard = await guard(connection);
    let expected = await effects.securitySnapshot(connection.db, packet);
    for (const key of ['iam_principal_bindings', 'iam_permissions']) effects.assertSnapshot({ [key]: expected[key] }, { [key]: baseline[key] });
    const changed = [];
    for (const change of packet.requestedSiteRoleUpdates) {
      const permissions = expected.iam_role_permissions.filter(row => row.roleId === change.roleId && row.tenantId === change.tenantId).map(row => row.permissionId).sort();
      const original = baseline.iam_role_permissions.filter(row => row.roleId === change.roleId && row.tenantId === change.tenantId).map(row => row.permissionId).sort();
      assert.deepEqual(original, change.existingPermissions, 'exact_new_baseline_original_role_' + change.roleId);
      if (effects.digest(permissions) === effects.digest(original)) continue;
      assert.deepEqual(permissions, change.plannedPermissions, 'CAS_unknown_permission_set_' + change.roleId); changed.push(change);
    }
    const changedIds = new Set(changed.map(row => row.roleId));
    for (const role of baseline.iam_roles) {
      const current = expected.iam_roles.find(row => row.id === role.id && row.tenantId === role.tenantId); assert(current);
      const strip = row => { const copy = { ...row }; delete copy.updatedAt; return JSON.parse(JSON.stringify(copy)); };
      assert.deepEqual(strip(current), strip(role), 'CAS_role_metadata_changed_' + role.id);
      if (!changedIds.has(role.id)) assert.equal(effects.digest(current), effects.digest(role), 'CAS_untargeted_role_changed_' + role.id);
    }
    receipt.observedTemporaryRoles = changed.map(row => ({ roleId: row.roleId, tenantId: row.tenantId, additions: row.addPermissions.length }));
    const native = file => r.product('iam', file + '.js');
    const definitions = [['permission', 'iam-permission', 'IamPermissionSchema'], ['role', 'iam-role', 'IamRoleSchema'], ['rolePermission', 'iam-role-permission', 'IamRolePermissionSchema'],
      ['binding', 'iam-principal-binding', 'IamPrincipalBindingSchema'], ['destroyed', 'iam-destroyed-principal', 'IamDestroyedPrincipalSchema'], ['security', 'live-reader-security-outbox', 'LiveReaderSecurityOutboxSchema']];
    const models = Object.fromEntries(definitions.map(([key, file, schema]) => [key, connection.model('A09ReadRecovery' + key, native('models/' + file + '.model')[schema])]));
    const Audit = r.product('policy-audit', 'policy-audit-runtime.service.js').PolicyAuditRuntimeService;
    const AuditController = r.product('policy-audit', 'policy-audit.controller.js').PolicyAuditController;
    const port = await r.freePort(); auditApp = await r.tcpOwner([AuditController], [{ provide: Audit, useValue: new Audit() }], port);
    Object.assign(process.env, { POLICY_AUDIT_SERVICE_HOST: '127.0.0.1', POLICY_AUDIT_SERVICE_PORT: String(port) });
    audit = new (native('clients/policy-audit.client').PolicyAuditClient)();
    references = new (native('clients/topology-camera-references.client').TopologyCameraReferencesClient)();
    const security = new (native('domain/live-reader-security-outbox.service').LiveReaderSecurityOutboxService)(models.security);
    const iam = new (native('domain/iam.service').IamService)(models.permission, models.role, models.rolePermission, models.binding, models.destroyed, audit, security, references);
    const actor = baseline.iam_principal_bindings.find(row => row.id === packet.requestedSiteRoleUpdates.find(change => change.human === 'operator').bindingId).principalId;
    for (const change of [...changed].reverse()) {
      const before = baseline.iam_roles.find(row => row.id === change.roleId && row.tenantId === change.tenantId);
      await effects.withRoleCAS(iam, async session => effects.assertSnapshot(await effects.securitySnapshot(connection.db, packet, session), expected),
        () => iam.upsertRole({ id: before.id, name: before.name, description: before.description, status: before.status, permissionIds: change.existingPermissions }, change.tenantId, actor, change.roleId));
      expected = await effects.securitySnapshot(connection.db, packet);
      receipt.grantsRestored.push({ roleId: change.roleId, tenantId: change.tenantId, removedTemporaryReads: change.addPermissions.length, nativeTransactionalCAS: true });
    }
    for (const role of baseline.iam_roles) {
      const permissions = rows => rows.filter(row => row.roleId === role.id && row.tenantId === role.tenantId).map(row => row.permissionId).sort();
      assert.deepEqual(permissions(expected.iam_role_permissions), permissions(baseline.iam_role_permissions), 'all_preexisting_grants_restored_' + role.id);
    }
    effects.assertSnapshot({ iam_principal_bindings: expected.iam_principal_bindings, iam_permissions: expected.iam_permissions },
      { iam_principal_bindings: baseline.iam_principal_bindings, iam_permissions: baseline.iam_permissions });
    receipt.permissionRestoration = { semanticRestored: true, roles: baseline.iam_roles.length, preexistingGrantsPreserved: true,
      rawDiff: Object.fromEntries(Object.keys(baseline).map(key => [key, { baselineSHA256: effects.digest(baseline[key]), restoredSHA256: effects.digest(expected[key]), rawExact: effects.digest(baseline[key]) === effects.digest(expected[key]) }])) };
    receipt.afterGuard = await guard(connection); assert.deepEqual(receipt.afterGuard, receipt.beforeGuard);
    receipt.cipherAfterSHA256=effects.sha(fs.readFileSync(cipherFile));assert.equal(receipt.cipherAfterSHA256,receipt.cipherBeforeSHA256);receipt.nativeRssMiB=Math.ceil(process.memoryUsage().rss/1048576);receipt.completed=true;
  } catch (error) { receipt.error = { name: error.name, code: error.code, message: String(error.message).split('\n')[0].slice(0, 300),
    location: String(error.stack).split('\n').find(line => line.includes(' at ') && line.includes('recovery-'))?.trim() }; process.exitCode = 1; }
  finally {
    audit?.onModuleDestroy(); references?.onModuleDestroy(); await auditApp?.close(); await connection?.close();
    try {
      if (beforeContainer.State.Running) docker(['stop', '--time', '10', containerName]);
      const after = inspect(); receipt.keycloakAfter = viewContainer(after);
      assert.equal(after.State.Running, false); assert.equal(after.Id, beforeContainer.Id);
      for (const key of ['configSHA256', 'mountsSHA256', 'portBindingsSHA256']) assert.equal(receipt.keycloakAfter[key], receipt.keycloakBefore[key]);
      receipt.keycloakStoppedPreserved = true;
    } catch (error) { receipt.keycloakCleanupError = { name: error.name, code: error.code }; receipt.completed = false; process.exitCode = 1; }
    receipt.resourcesClosed = true;
    const file = path.join(__dirname, 'Analytics-A09-native-read-restoration-' + Date.now() + '.json'); fs.writeFileSync(file, JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ artifact: file, completed: receipt.completed, restoredRoles: receipt.grantsRestored.length, keycloakStoppedPreserved: receipt.keycloakStoppedPreserved, error: receipt.error }));
  }
}
if (require.main === module) main().catch(error => { console.log(JSON.stringify({ failed: true, name: error.name, code: error.code })); process.exitCode = 1; });
