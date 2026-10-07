'use strict';
// A C05 successor seam, never another graph. Frozen C05 sources must explicitly admit it.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../..'), sha = value => crypto.createHash('sha256').update(value).digest('hex');
const rel = file => path.relative(root, file).replaceAll('\\', '/');
const IDENTITY = path.join(__dirname, '../applying-human/Applying-human-identity.cjs');
const CUSTODY = path.join(__dirname, '../permissions/P02-native-graph-inverse-custody20-20261006.cjs');
function admit(freeze) {
  assert.equal(process.env.C01_C02_RUNTIME_LEASE, 'exclusive');
  assert.equal(process.env.C01_C02_ROOT_SUPERVISED, 'admitted');
  for (const file of [__filename, IDENTITY, CUSTODY]) assert.equal(freeze.pins[rel(file)], sha(fs.readFileSync(file)), 'C06 explicitly reviewed successor pin');
}
const readActions = Object.freeze(['analytics.lnpr.read', 'lpr.policies.read', 'forensics.searches.read', 'watchlist.people.read', 'recording.files.read', 'report.summary.read', 'alerts.alerts.read']);
async function prepare({ auth, iam, webUrl, cleanup, receipt, privateState, freeze, prefix, save }) {
  admit(freeze); assert.equal(typeof save, 'function');
  const selected = require('../applying-human/Applying-human-common.cjs').selected;
  assert.deepEqual(auth.humans.map(h => h.signedRole).sort(), ['admin', 'viewer']);
  assert(auth.humans.every(h => h.realm === selected.tenantId));
  assert.equal(new URL(webUrl).hostname, '127.0.0.1');
  const identity = require(IDENTITY);
  assert(identity.provision.toString().includes('c06Foreign'), 'C06 reviewed identity successor required BEFORE effects');
  const { BSON } = require('mongodb'), custody = require(CUSTODY), raw = value => BSON.EJSON.stringify(value, { relaxed: false });
  const foreignRealm = selected.tenantId + '-c06-foreign', before = {};
  for (const key of ['role', 'rolePermission', 'binding', 'permission']) before[key] = await iam.models[key].find({}).sort({ _id: 1 }).lean();
  assert(Object.values(before).every(rows => rows.every(row => row.tenantId !== foreignRealm)), 'C06 foreign namespace must have no original IAM rows');
  assert(readActions.every(key => before.permission.some(row => row.key === key)), 'C06 all read catalog definitions must already exist from native C05 scope');
  const { Pool } = require('pg'), auditPool = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', password: process.env.FORENSICS_DB_PASSWORD, database: receipt.iam.auditDatabase, max: 1, connectionTimeoutMillis: 3000 }); cleanup.push(() => auditPool.end());
  before.policyAudit = (await auditPool.query('SELECT * FROM policy_audit_entries ORDER BY id')).rows; assert(before.policyAudit.length <= 512);
  before.securityOutbox = await iam.models.security.find({}).sort({ _id: 1 }).lean(); assert(before.securityOutbox.length <= 512);
  const privatePrefix = path.resolve(prefix) + '-c06-grants', file = path.join('C:/secure', 'veyviz-' + path.basename(privatePrefix) + '-graph-inverse-20261006.dpapi');
  const privateLease = { pins: freeze.pins, currentCheckpoint: null, runtimeDescriptor: { prefix: privatePrefix }, graphInverseCustody: { path: file, currentUserDPAPI: true } };
  const sealed = custody.seal({ lease: privateLease, before, originalAuth: {}, originalSource: { originalsBefore: receipt.originalsBefore, foreignRealm, scope: 'fresh C05 fixture database only' } });
  const record = receipt.c06GrantCustody = { ...sealed, foreignRealm, registeredBeforeIdentityAndGrant: true, ownedGrants: [], nativeInverse: 'deleteBinding then deleteRole; immediate exact postimages/reference checks; not atomic CAS', comparisonFidelity: 'same-driver canonical typed EJSON/model equality; not historical wire bytes', restored: false, familyAccepted: false };
  const exact = (actual, expected) => assert.equal(raw(actual), raw(expected), 'C06 exact typed owned inverse postimage');
  cleanup.push(async () => {
    custody.read(privateLease, sealed);
    for (const grant of [...record.ownedGrants].reverse()) {
      const binding = await iam.models.binding.findOne({ id: grant.bindingId, tenantId: grant.realm }).lean();
      if (binding) {
        assert(grant.bindingSHA256, 'C06 uncaptured committed binding requires root recovery'); assert.equal(sha(raw(binding)), grant.bindingSHA256);
        assert.equal(binding.principalId, grant.subject); assert.equal(binding.roleId, grant.roleId); assert.equal(binding.scope, 'global');
        receipt.assertBeforeInverseWrite();await iam.iam.deleteBinding(grant.bindingId, grant.realm, grant.subject); assert.equal(await iam.models.binding.countDocuments({ id: grant.bindingId }), 0); grant.bindingRemoved = true;
      }
      const role = await iam.models.role.findOne({ id: grant.roleId, tenantId: grant.realm }).lean();
      if (role) {
        assert(grant.roleSHA256, 'C06 uncaptured committed role requires root recovery'); assert.equal(sha(raw(role)), grant.roleSHA256);
        assert.equal(sha(raw(await iam.models.rolePermission.find({ roleId: grant.roleId, tenantId: grant.realm }).sort({ _id: 1 }).lean())), grant.rolePermissionsSHA256);
        assert.equal(await iam.models.binding.countDocuments({ roleId: grant.roleId }), 0, 'C06 no owned role references');
        receipt.assertBeforeInverseWrite();await iam.iam.deleteRole(grant.roleId, grant.realm, grant.subject); grant.roleRemoved = true;
      }
    }
    for (const key of ['role', 'rolePermission', 'binding', 'permission']) exact(await iam.models[key].find({}).sort({ _id: 1 }).lean(), before[key]);
    record.originalThreeIAMCollectionsExact = true;
    record.originalPermissionCatalogExact = true;
    const afterAudit = (await auditPool.query('SELECT * FROM policy_audit_entries ORDER BY id')).rows; assert(afterAudit.length <= 512);
    for (const original of before.policyAudit) exact(afterAudit.find(row => row.id === original.id), original);
    const expectedAudit = record.ownedGrants.flatMap(grant => [grant.roleSHA256 && [grant, 'iam.role.upsert'], grant.bindingSHA256 && [grant, 'iam.binding.upsert'], grant.bindingRemoved && [grant, 'iam.binding.delete'], grant.roleRemoved && [grant, 'iam.role.delete']].filter(Boolean));
    const addedAudit = afterAudit.filter(row => !before.policyAudit.some(original => original.id === row.id)), ownAudit=addedAudit.filter(row=>expectedAudit.some(([grant,action])=>row.tenant_id===grant.realm&&row.actor_id===grant.subject&&row.action===action&&(action.includes('binding')?row.context_json.bindingId===grant.bindingId:row.context_json.roleId===grant.roleId))); assert.equal(ownAudit.length, expectedAudit.length);if(receipt.completed)assert.equal(expectedAudit.length,8,'exact C06 two-grant action count');
    const extras=addedAudit.filter(row=>!ownAudit.some(grant=>grant.id===row.id));const actors=auth.humans.map(h=>({tenantId:h.realm,actorSHA256:sha(h.sub)}));record.nativeGatewayAuditAppends=require('./C06-C07-C05-C08-image10-policy-audit.cjs').classifyNativeAudit(extras,receipt.gatewayCleanup?.nativeAudit??{records:[],pending:0,overflow:false,errors:[]},actors);record.unknownNativeAuditRows=0;
    for (const [grant, action] of expectedAudit) {
      const rows = ownAudit.filter(row => row.tenant_id === grant.realm && row.actor_id === grant.subject && row.action === action && (action.includes('binding') ? row.context_json.bindingId === grant.bindingId : row.context_json.roleId === grant.roleId)); assert.equal(rows.length, 1);
      assert.equal(rows[0].write_source, 'iam-service'); assert.equal(rows[0].decision, 'allow');
      if (action === 'iam.binding.upsert') { assert.equal(rows[0].context_json.principalId, grant.subject); assert.equal(rows[0].context_json.scope, 'global'); assert.equal(rows[0].context_json.roleId, grant.roleId); }
      if (action === 'iam.role.upsert') assert.deepEqual([...rows[0].context_json.permissionIds].sort(), [...readActions].sort());
      if (action === 'iam.binding.delete') assert.equal(rows[0].context_json.deletedEquivalentBindings, 1);
    }
    const immutableEvent = row => Object.fromEntries(['_id', 'eventId', 'version', 'type', 'tenantId', 'occurredAt', 'authzVersion', 'reason', 'principalType', 'principalIdHash', 'sidHash', 'jtiHash', 'authorizationChange', 'cameraIds'].filter(key => row[key] !== undefined).map(key => [key, row[key]]));
    const afterEvents = await iam.models.security.find({}).sort({ _id: 1 }).lean(); assert(afterEvents.length <= 512);
    for (const original of before.securityOutbox) exact(immutableEvent(afterEvents.find(row => row.eventId === original.eventId)), immutableEvent(original));
    const expectedEvents = record.ownedGrants.flatMap(grant => [grant.bindingSHA256 && [grant, 'binding_created', 'expansion'], grant.bindingRemoved && [grant, 'binding_deleted', 'reduction']].filter(Boolean));
    const ownEvents = afterEvents.filter(row => !before.securityOutbox.some(original => original.eventId === row.eventId)); assert.equal(ownEvents.length, expectedEvents.length);
    const opaqueHash = require('../ai-sync/runtime.cjs').product('iam', 'domain/live-reader-security-event.js').opaqueSecurityHash;
    for (const [grant, reason, change] of expectedEvents) {
      const rows = ownEvents.filter(row => row.tenantId === grant.realm && row.principalIdHash === opaqueHash(grant.subject) && row.reason === reason); assert.equal(rows.length, 1); assert.equal(rows[0].principalType, 'user'); assert.equal(rows[0].type, 'iam.live-reader.principal-authorization-invalidated.v1'); assert.equal(rows[0].authorizationChange, change); assert.equal(rows[0].cameraIds, undefined);
    }
    record.nativeAuditAppends = ownAudit.map(row => ({ id: row.id, tenantId: row.tenant_id, actorSHA256: sha(row.actor_id), action: row.action, sha256: sha(raw(row)) })); record.nativeInvalidations = ownEvents.map(row => ({ eventId: row.eventId, tenantId: row.tenantId, reason: row.reason, sha256: sha(raw(row)) }));
    record.nativeAuditChains = [];
    for (const realm of new Set([...record.ownedGrants.map(grant => grant.realm),...record.nativeGatewayAuditAppends.map(row=>row.tenantId)])) { const proof = await iam.auditOwner.verifyChain({ tenantId: realm }); assert.equal(proof.invalidEntries, 0); record.nativeAuditChains.push({ realm, proof }); }
    record.sourceQualifiedNativeAuditAndOutboxRetained = true;
    record.restored = true; save();
  });
  save();
  const foreignReceipt = { tenantId: foreignRealm }, foreignPrivate = {};
  const provisioned = await identity.provision({ keycloakBase: auth.baseUrl, webUrl, cleanup, receipt: foreignReceipt, privateState: foreignPrivate, c06Foreign: true, existingWebSecret: auth.webSecret });
  assert.equal(provisioned.webSecret, auth.webSecret); assert.equal(provisioned.humans.length, 1);
  const human = provisioned.humans[0]; assert.equal(human.key, 'c06-foreign-viewer'); assert.equal(human.realm, foreignRealm); assert.equal(human.signedRole, 'viewer');
  receipt.c06ForeignIdentity = foreignReceipt;
  // These read-only grants cover only the one fresh test tenant and its isolated foreign peer; original P01/W06 grants stay unchanged.
  for (const actor of [auth.humans.find(value => value.signedRole === 'viewer'), human]) {
    const grant = { roleId: 'c06-reader-' + crypto.randomUUID(), bindingId: 'c06-reader-' + crypto.randomUUID(), realm: actor.realm, subject: actor.sub, actions: readActions, scope: 'global', registeredBeforeWrite: true }; record.ownedGrants.push(grant); save();
    await iam.iam.upsertRole({ id: grant.roleId, name: 'C06 isolated native reader', permissionIds: readActions }, actor.realm, actor.sub);
    grant.roleSHA256 = sha(raw(await iam.models.role.findOne({ id: grant.roleId, tenantId: actor.realm }).lean()));
    grant.rolePermissionsSHA256 = sha(raw(await iam.models.rolePermission.find({ roleId: grant.roleId, tenantId: actor.realm }).sort({ _id: 1 }).lean())); save();
    await iam.iam.upsertBinding({ id: grant.bindingId, principalType: 'user', principalId: actor.sub, roleId: grant.roleId, scope: 'global' }, actor.realm, actor.sub);
    const binding = await iam.models.binding.findOne({ id: grant.bindingId, tenantId: actor.realm }).lean(); assert.equal(binding.principalId, actor.sub); assert.equal(binding.scope, 'global'); grant.bindingSHA256 = sha(raw(binding)); save();
  }
  record.actualActions = readActions;
  auth.humans.push(human); auth.webEnv.KEYCLOAK_ALLOWED_TENANTS = [selected.tenantId, foreignRealm].join(',');
  privateState.c06Foreign = foreignPrivate; save(); return human;
}
async function login({ graph, browser, session, receipt, cleanup, save, freeze, prefix }) {
  admit(freeze); assert(receipt.c06GrantCustody?.registeredBeforeIdentityAndGrant);
  const humans = graph.auth.humans;
  assert.deepEqual(humans.map(h => h.signedRole).sort(), ['admin', 'viewer', 'viewer']); assert.equal(new Set(humans.map(h => h.realm)).size, 2);
  const rows = [{ human: graph.human, session }];
  for (const human of humans.filter(h => h.sub !== graph.human.sub)) {
    const current = await require('./C01-C02-native-auth-20261006.cjs').login({ browser, human, webUrl: graph.http.webUrl, keycloakBase: graph.auth.baseUrl, nextAuthSecret: graph.http.nextAuthSecret, authRedisUrl: graph.http.authRedisUrl, receipt, acceptLegal: true });
    cleanup.push(() => current.context.close()); rows.push({ human, session: current });
  }
  const states = [];
  for (const row of rows) {
    const response = await row.session.context.request.get(new URL('api/auth/session', graph.http.webUrl).href), actual = await response.json();
    assert.equal(response.status(), 200); assert.equal(actual.authMode, 'oidc'); assert.equal(actual.tenant, row.human.realm);
    assert(actual.roles.includes(row.human.signedRole)); assert(!actual.roles.includes(row.human.signedRole === 'admin' ? 'viewer' : 'admin'));
    assert(receipt.auth.some(p => p.sub === row.human.sub && p.realm === row.human.realm && p.signedRole === row.human.signedRole && p.sessionFromNativeCallback));
    states.push({ human: row.human, storageState: await row.session.context.storageState() });
  }
  const Redis = require('ioredis'), redis = new Redis(graph.http.authRedisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 }), originalAuth = {};
  try { await redis.connect(); const keys = (await redis.keys('auth:session:v1:*')).sort(); assert.equal(keys.length, 3); for (const key of keys) originalAuth[key] = await redis.get(key); } finally { await redis.quit(); }
  const custody = require(CUSTODY), privatePrefix = path.resolve(prefix) + '-c06-sessions';
  receipt.c06GenuineSessionCustody = custody.seal({ lease: { pins: freeze.pins, currentCheckpoint: null, runtimeDescriptor: { prefix: privatePrefix }, graphInverseCustody: { path: path.join('C:/secure', 'veyviz-' + path.basename(privatePrefix) + '-graph-inverse-20261006.dpapi'), currentUserDPAPI: true } }, before: { states, http: graph.http.webUrl, nextAuthSecret: graph.http.nextAuthSecret, authRedisUrl: graph.http.authRedisUrl, keycloakBase: graph.auth.baseUrl }, originalAuth, originalSource: { originalA02CheckpointReadOrWritten: false, genuineCallbacks: 3 } });
  receipt.c06GenuineSessionCustody.sealedBeforeAdditionalBusiness = true; receipt.c06GenuineSessionCustody.adminNotReusedAsViewer = true; save(); return rows;
}
function routes({ cameraId, visitId, alertId, personId, recordingId, searchId, reportId }) {
  for (const value of [cameraId, visitId, alertId, personId, recordingId, searchId, reportId]) assert(typeof value === 'string' && value);
  const native = require('../permissions/P-real-role-readonly.cjs').nativeRoutes();
  // P01 selects the LPR list. C06 needs the actual same-owner detail decorator, not list membership.
  const source = 'services/api-gateway/src/api/lpr/lpr.controller.ts', bytes = fs.readFileSync(path.join(root, source)), ts = require('typescript'), tree = ts.createSourceFile(source, bytes.toString(), ts.ScriptTarget.Latest, true);
  const cls = tree.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'LprController'), member = cls.members.find(node => node.name?.getText(tree) === 'getVisitSession'); assert(member);
  const decorators = (ts.getDecorators(member) ?? []).map(node => node.expression).filter(ts.isCallExpression), args = name => { const value = decorators.find(node => node.expression.getText(tree) === name); assert(value); return value.arguments.map(node => { assert(ts.isStringLiteral(node)); return node.text; }); };
  assert.deepEqual(args('Get'), ['visit-sessions/:id']); native.push({ discipline: 'lnprDetail', method: 'GET', route: 'lpr/visit-sessions/:id', permissions: args('RequirePermission'), roles: args('Roles'), source, sourceSHA256: sha(bytes) });
  const pick = discipline => { const value = native.find(row => row.discipline === discipline && row.method === 'GET'); assert(value); return value; };
  return [
    ['C01', 'drawings', cameraId], ['C02', 'alerts', alertId], ['C03', 'lnpr', visitId],
    ['C04', 'watchlist', personId], ['C05', 'recordings', recordingId], ['C05', 'forensics', searchId],
    ['C01-C05', 'reports', reportId]
  ].map(([workflow, discipline, ownerObjectId]) => {
    const spec = discipline === 'reports' ? native.find(row => row.route === 'reports/:reportId/artifact' && row.method === 'GET') : discipline === 'lnpr' ? pick('lnprDetail') : pick(discipline);
    const route = spec.route.replace(/:([A-Za-z]+)/g, () => encodeURIComponent(ownerObjectId));
    return { ...spec, discipline, workflow, ownerObjectId, route };
  });
}
async function run({ graph, sessions, c03, c05, receipt, freeze, guard, save }) {
  admit(freeze); assert(receipt.c06GenuineSessionCustody?.sealedBeforeAdditionalBusiness);
  assert.equal(c03.chain, 'C03'); assert.equal(c03.completed, true); assert.equal(c05.chain, 'C05'); assert.equal(c05.completed, true);
  assert.equal(receipt.c01?.connectedPrefixComplete, true, 'C06 actual admin Drawing prefix required');
  assert.equal(c03.tenantId, graph.fixture.scope.tenantId); assert.equal(c05.tenantId, c03.tenantId);
  const f = { cameraId: graph.fixture.camera.id, visitId: c03.visitId, alertId: c03.effect.durableAlertIDs[0], personId: c05.personIDs[0], recordingId: c05.recording.id, searchId: c05.firstSearch.id, reportId: c05.report.id };
  const checks = require('../permissions/P02-native-attached-checks-20261006.cjs'), permission = require('../permissions/P-real-role-readonly.cjs'), plan = routes(f);
  const snapshot = () => checks.snapshot(graph.connection, graph.forensics.db), before = await snapshot();
  const out = receipt.c06 = { kind: 'C06-C05-genuine-role-tenant-owner-attachment', completed: false, familyAccepted: false, actors: [], reads: [], deniedWrites: [], ownerObjects: f, permittedAdminAnchors: { drawing: 'c01.connectedPrefixComplete', lpr: c03.decisions.map(row => row.actionId), profiles: c05.personIDs, forensics: c05.sourceIDs, report: c05.report.id }, phoneArabic: { executed: false, responsiveWebIsNotPhoneProof: true } }; save();
  assert.equal(sessions.length, 3); assert.equal(new Set(sessions.map(row => row.human.sub)).size, 3);
  for (const row of sessions) {
    guard.assert(); const foreign = row.human.realm !== graph.fixture.scope.tenantId;
    const me = await checks.request(row.session, graph.http.webUrl, { route: 'iam/me' }); assert.equal(me.status, 200);
    const summary = JSON.parse(me.bytes); assert.equal(summary.principalType, 'user'); assert(summary.principalIds.includes(row.human.sub));
    assert(summary.roles.includes(row.human.signedRole)); assert(!summary.roles.includes(row.human.signedRole === 'admin' ? 'viewer' : 'admin'));
    out.actors.push({ subjectSHA256: sha(row.human.sub), realm: row.human.realm, actualSignedRole: row.human.signedRole, IAMSHA256: sha(me.bytes), nativeSummary: summary }); save();
    for (const spec of plan) {
      const granted = permission.permitted(spec, summary), expected = !granted ? 403 : foreign && spec.discipline !== 'watchlist' ? 404 : 200;
      const response = await checks.request(row.session, graph.http.webUrl, spec);
      const observed = { workflow: spec.workflow, human: row.human.key, route: spec.route, exactOwnerId: spec.ownerObjectId, expectedStatus: expected, status: response.status, sha256: sha(response.bytes), bytes: response.bytes.length, passed: false }; out.reads.push(observed); save();
      assert.equal(response.status, expected, 'C06 native role and exact second-tenant owner denial:' + spec.discipline);
      if (expected >= 400) checks.denyOracle(response, { ...spec, id: 'C06-' + spec.discipline, expectedDenial: expected }, Object.values(f));
      else if (spec.discipline === 'reports') { assert.equal(sha(response.bytes), c05.report.pdfSHA); assert.equal(response.bytes.subarray(0, 5).toString(), '%PDF-'); }
      else {
        const body = JSON.parse(response.bytes), data = body.data ?? body;
        if (spec.discipline === 'watchlist') { assert(Array.isArray(body.data)); assert.equal(body.data.some(value => value.id === f.personId), !foreign); }
        else if (spec.discipline === 'alerts') checks.positiveOracle(response, { id: 'C06-deliveries', kind: 'deliveries' });
        else if (spec.discipline === 'drawings') { assert(data.published); assert.equal(data.published.registryId, f.cameraId); assert.equal(data.published.cameraId, graph.fixture.camera.cameraId); }
        else { assert.equal(data.id, spec.ownerObjectId); if (spec.discipline === 'recordings') assert.equal(data.cameraId, f.cameraId); }
      }
      observed.passed = true; save();
    }
    if (row.human.signedRole === 'viewer') {
      for (const probe of [
        { discipline: 'watchlist', method: 'PATCH', route: 'watchlist/' + encodeURIComponent(f.personId), body: { name: 'C06 refused ' + crypto.randomUUID() } },
        { discipline: 'forensics', method: 'POST', route: 'forensics/searches', body: { personIds: c05.personIDs, source: { type: 'recording', recordingId: f.recordingId } } },
        { discipline: 'lnpr', method: 'POST', route: 'lpr/visit-sessions/' + encodeURIComponent(f.visitId) + '/decision', body: { decision: 'escalated', approvalNote: 'C06 refused ' + crypto.randomUUID() } }
      ]) {
        const spec = require('../permissions/P-real-role-readonly.cjs').nativeRoutes().find(value => value.discipline === probe.discipline && value.method !== 'GET'); assert(spec); assert.equal(permission.permitted(spec, summary), false);
        const ownerBefore = await snapshot(), response = await checks.request(row.session, graph.http.webUrl, probe);
        out.deniedWrites.push({ human: row.human.key, method: probe.method, route: probe.route, status: response.status, sha256: sha(response.bytes), nativeOwnerBeforeSHA256: sha(JSON.stringify(ownerBefore)) }); save();
        assert.equal(response.status, 403); checks.denyOracle(response, { ...probe, id: 'C06-write-' + probe.discipline, expectedDenial: 403 }, Object.values(f));
        assert.deepEqual(await snapshot(), ownerBefore, 'C06 denied write changed native owner');
      }
    }
  }
  out.privateClipReads=[];
  for(const row of sessions){
    guard.assert();const actor=out.actors.find(x=>x.subjectSHA256===sha(row.human.sub));assert(actor);
    const spec=plan.find(x=>x.discipline==='recordings');assert(spec);
    const foreign=row.human.realm!==graph.fixture.scope.tenantId,expected=!permission.permitted(spec,actor.nativeSummary)?403:foreign?404:200,route='media/recordings/'+encodeURIComponent(f.recordingId)+'/clip';
    const response=await checks.request(row.session,graph.http.webUrl,{route});assert.equal(response.status,expected,'C06 actual native private recording proxy');
    if(expected===200)assert.equal(sha(response.bytes),graph.media.clipSha256);else checks.denyOracle(response,{id:'C06-private-clip',route,expectedDenial:expected},Object.values(f));
    out.privateClipReads.push({human:row.human.key,route,recordingId:f.recordingId,expectedStatus:expected,status:response.status,sha256:sha(response.bytes),passed:true});save();
  }
  assert.deepEqual(await snapshot(), before); out.protectedOwnerSnapshotExact = true;
  out.permittedAdminNativeWorkflowAnchorsReusedWithoutDuplicateWrites = true; out.completed = true;
  out.limitations = ['C06 physical phone/Arabic remain unexecuted; no full family award.', 'C01/C02 Drawing prefix and C03/C04/C05 affected owner portions are explicit; complete C01/C02 failure schedules remain their separate families.', 'Native IAM/Legal/Forensics audit rows require source-qualified root closure; read-owner equality is not a zero-effect claim.']; save(); return out;
}
function selfCheck() {
  const f = { cameraId: 'owned-camera', visitId: 'owned-visit', alertId: 'owned-alert', personId: 'owned-person', recordingId: 'owned-recording', searchId: 'owned-search', reportId: 'owned-report' }, plan = routes(f);
  assert.equal(plan.length, 7); assert.equal(plan[2].route, 'lpr/visit-sessions/owned-visit'); assert.equal(plan[6].route, 'reports/owned-report/artifact');
  assert.throws(() => routes({ ...f, searchId: '' }));
  const source = fs.readFileSync(__filename, 'utf8'); assert(source.indexOf('custody.seal({ lease: privateLease') < source.indexOf('await identity.provision(')); assert(source.includes("await iam.iam.deleteBinding(grant.bindingId")); assert(source.includes("assert.equal(await iam.models.binding.countDocuments({ roleId: grant.roleId }), 0"));
  return { sourceOnly: true, nativeRouteSources: 7, emptyOwnerRefused: true, privateInverseBeforeEffects: true, exactNativeReferenceGuard: true, actors: 0, owners: 0, writes: 0, familyAccepted: false };
}
async function runChains({ graph, browser, session, receipt, cleanup, guard, save, freeze, prefix }) {
  admit(freeze); assert.equal(process.env.C03_C05_CHAIN, 'C05');
  const sessions = await login({ graph, browser, session, receipt, cleanup, guard, save, freeze, prefix });
  await require('./C01-C02-full-drawing-20261006.cjs').run({ graph, session, receipt, guard, save });
  const effects = require('./C06-C07-C05-C08-image06-effects.cjs');
  const c03 = await effects.run({ graph, session, receipt, guard, save, cleanup, chain: 'C03' }); assert.equal(c03.completed, true);
  receipt.c06PredecessorC03 = c03; save();
  const c05 = await effects.run({ graph, session, receipt, guard, save, cleanup, chain: 'C05' }); assert.equal(c05.completed, true);
  await run({ graph, sessions, c03, c05, receipt, freeze, guard, save });
  await require('./C06-C07-C05-C08-image06-crash-attach.cjs').run({ graph, session, c03, c05, receipt, freeze, cleanup, guard, save, prefix });
  return c05; // Original independent C05 cold uses the same proof/owners; no cold claim for C06/phone.
}
module.exports = { prepare, login, run, runChains, routes, readActions, selfCheck };
if (require.main === module) { assert.equal(process.argv[2], '--self-check'); console.log(JSON.stringify(selfCheck())); }
