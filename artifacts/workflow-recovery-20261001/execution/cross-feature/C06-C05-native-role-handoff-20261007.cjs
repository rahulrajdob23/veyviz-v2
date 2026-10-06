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
  const privatePrefix = path.resolve(prefix) + '-c06-grants', file = path.join('C:/secure', 'veyviz-' + path.basename(privatePrefix) + '-graph-inverse-20261006.dpapi');
  const privateLease = { pins: freeze.pins, currentCheckpoint: null, runtimeDescriptor: { prefix: privatePrefix }, graphInverseCustody: { path: file, currentUserDPAPI: true } };
  const sealed = custody.seal({ lease: privateLease, before, originalAuth: {}, originalSource: { originalsBefore: receipt.originalsBefore, foreignRealm, scope: 'fresh C05 fixture database only' } });
  const record = receipt.c06GrantCustody = { ...sealed, foreignRealm, registeredBeforeIdentityAndGrant: true, roleId: 'c06-foreign-' + crypto.randomUUID(), bindingId: 'c06-foreign-' + crypto.randomUUID(), nativeInverse: 'deleteBinding then deleteRole; immediate exact postimages/reference checks; not atomic CAS', restored: false, familyAccepted: false };
  let roleWritten = false, bindingWritten = false, expectedRole, expectedBinding, expectedPermissions;
  const exact = (actual, expected) => assert.equal(raw(actual), raw(expected), 'C06 exact typed owned inverse postimage');
  cleanup.push(async () => {
    custody.read(privateLease, sealed);
    if (bindingWritten) {
      exact(await iam.models.binding.findOne({ id: record.bindingId, tenantId: foreignRealm }).lean(), expectedBinding);
      assert.equal(expectedBinding.principalId, record.subject); assert.equal(expectedBinding.roleId, record.roleId); assert.equal(expectedBinding.scope, 'global');
      await iam.iam.deleteBinding(record.bindingId, foreignRealm, record.subject);
      assert.equal(await iam.models.binding.countDocuments({ id: record.bindingId }), 0);
    }
    if (roleWritten) {
      exact(await iam.models.role.findOne({ id: record.roleId, tenantId: foreignRealm }).lean(), expectedRole);
      exact(await iam.models.rolePermission.find({ roleId: record.roleId, tenantId: foreignRealm }).sort({ _id: 1 }).lean(), expectedPermissions);
      assert.equal(await iam.models.binding.countDocuments({ roleId: record.roleId }), 0, 'C06 no foreign role references');
      await iam.iam.deleteRole(record.roleId, foreignRealm, record.subject);
    }
    for (const key of ['role', 'rolePermission', 'binding']) exact(await iam.models[key].find({}).sort({ _id: 1 }).lean(), before[key]);
    record.originalThreeIAMCollectionsExact = true;
    record.ownedForeignPermissionCatalog = (await iam.models.permission.find({ tenantId: foreignRealm }).sort({ _id: 1 }).lean()).map(row => ({ id: row.id, sha256: sha(raw(row)) }));
    record.ownedNativeCatalogAuditAndOutboxRetainedRequireRootQualification = true;
    record.restored = true; save();
  });
  save();
  const foreignReceipt = { tenantId: foreignRealm }, foreignPrivate = {};
  const provisioned = await identity.provision({ keycloakBase: auth.baseUrl, webUrl, cleanup, receipt: foreignReceipt, privateState: foreignPrivate, c06Foreign: true, existingWebSecret: auth.webSecret });
  assert.equal(provisioned.webSecret, auth.webSecret); assert.equal(provisioned.humans.length, 1);
  const human = provisioned.humans[0]; assert.equal(human.key, 'c06-foreign-viewer'); assert.equal(human.realm, foreignRealm); assert.equal(human.signedRole, 'viewer');
  record.subject = human.sub; receipt.c06ForeignIdentity = foreignReceipt;
  await iam.iam.ensurePermissionCatalogEntries(foreignRealm, readActions);
  await iam.iam.upsertRole({ id: record.roleId, name: 'C06 isolated foreign viewer', permissionIds: readActions }, foreignRealm, human.sub);
  roleWritten = true; expectedRole = await iam.models.role.findOne({ id: record.roleId, tenantId: foreignRealm }).lean();
  expectedPermissions = await iam.models.rolePermission.find({ roleId: record.roleId, tenantId: foreignRealm }).sort({ _id: 1 }).lean();
  await iam.iam.upsertBinding({ id: record.bindingId, principalType: 'user', principalId: human.sub, roleId: record.roleId, scope: 'global' }, foreignRealm, human.sub);
  bindingWritten = true; expectedBinding = await iam.models.binding.findOne({ id: record.bindingId, tenantId: foreignRealm }).lean();
  assert.equal(expectedBinding.principalId, human.sub); assert.equal(expectedBinding.scope, 'global');
  record.ownedPostimagesSHA256 = sha(raw({ expectedRole, expectedPermissions, expectedBinding })); record.actualActions = readActions;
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
module.exports = { prepare, login, readActions };
