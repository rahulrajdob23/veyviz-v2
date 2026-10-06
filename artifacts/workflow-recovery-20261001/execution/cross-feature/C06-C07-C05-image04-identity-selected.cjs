'use strict';
// New genuine native realm and code-flow humans; never repurpose machine credentials.
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const r = require('../ai-sync/runtime.cjs'), c = require('./Applying-human-common.cjs');
const readerActions = Object.freeze(['alerts.alerts.read', 'alerts.stats.read', 'camera.registry.read', 'topology.sites.read', 'topology.agents.read', 'topology.zones.read', 'topology.polygons.read', 'topology.ai_rule_criteria.read', 'ws.tickets.execute']);
const drawingActions = Object.freeze([...readerActions, 'topology.polygons.write', 'topology.ai_rule_criteria.write']);
async function provision({ keycloakBase, webUrl, cleanup, receipt, privateState, c06Foreign = false, existingWebSecret }) {
  assert.equal(receipt.tenantId, c06Foreign ? c.selected.tenantId + '-c06-foreign' : c.selected.tenantId); if (c06Foreign) assert(typeof existingWebSecret === 'string' && existingWebSecret.length >= 32, 'same native confidential web client secret required'); assert.equal(new URL(keycloakBase).hostname, '127.0.0.1'); assert.equal(new URL(webUrl).hostname, '127.0.0.1'); assert(webUrl.endsWith('/')); assert(privateState && Array.isArray(cleanup));
  const { KeycloakAdminService } = r.product('iam', 'clients/keycloak-admin.service.js'), { KeycloakProvisionerService } = r.product('iam', 'domain/keycloak-provisioner.service.js');
  const admin = new KeycloakAdminService(), provisioner = new KeycloakProvisionerService(admin), session = await admin.openAdminSession(), realm = receipt.tenantId, realmPath = 'realms/' + realm;
  assert.equal((await session.request(realmPath)).status, 404, 'owned applying realm must be absent before native creation');
  let created = false;
  cleanup.push(async () => { if (!created) return; const fresh = await admin.openAdminSession(), response = await fresh.request(realmPath, { method: 'DELETE' }); assert.equal(response.status, 204, 'owned realm delete'); const absent = await fresh.request(realmPath); assert.equal(absent.status, 404); receipt.applyingRealmRemoved = { deleteStatus: 204, readbackStatus: 404, freshNativeAdminSession: true }; });
  await provisioner.ensureRealm({ tenantId: realm, displayName: 'Applying isolated human proof' }); created = true;
  await provisioner.ensureRealmRoles({ tenantId: realm, roles: c06Foreign ? ['viewer'] : ['viewer', 'admin'] });
  const webSecret = c06Foreign ? existingWebSecret : crypto.randomBytes(32).toString('base64url'), representation = provisioner.clientRepresentation({ clientId: 'hub-web', confidential: true, secret: webSecret, options: { directAccessGrantsEnabled: false, serviceAccountsEnabled: false } }, '127.0.0.1');
  Object.assign(representation, { redirectUris: [webUrl + 'api/auth/callback/keycloak'], webOrigins: [webUrl.replace(/\/$/, '')], baseUrl: webUrl, rootUrl: webUrl });
  assert.equal((await session.request(realmPath + '/clients', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(representation) })).status, 201);
  const humans = [];
  for (const signedRole of (c06Foreign ? ['viewer'] : ['viewer', 'admin'])) {
    const human = { key: c06Foreign ? 'c06-foreign-viewer' : 'applying-' + signedRole, realm, signedRole, username: 'applying-' + signedRole + '-' + crypto.randomUUID(), password: crypto.randomBytes(32).toString('base64url') };
    assert.equal((await session.request(realmPath + '/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: human.username, email: human.username + '@workflow.invalid', enabled: true, emailVerified: true, firstName: 'Controlled', lastName: 'Applying', requiredActions: [], credentials: [{ type: 'password', value: human.password, temporary: false }] }) })).status, 201);
    const users = await (await session.request(realmPath + '/users?username=' + encodeURIComponent(human.username) + '&exact=true')).json(); assert.equal(users.length, 1); human.sub = users[0].id;
    assert.equal((await admin.setRealmRoles(realm, human.sub, [signedRole])).success, true); humans.push(human);
  }
  Object.assign(privateState, { humans, webSecret }); receipt.humanIdentity = { realm, humans: humans.map(({ key, sub, signedRole }) => ({ key, sub, signedRole })), clientId: 'hub-web', nativeWriters: ['KeycloakProvisionerService', 'KeycloakAdminService'], newRealms: 1, newHumans: humans.length, newHumanClients: 1, newMachineClients: 0, directAccessGrants: false, credentialsEmitted: false };
  return { humans, webSecret };
}
async function scope({ iam, humans, cleanup, receipt, extraActions = [], adminScope = 'camera' }) {
  receipt.humanScopes ??= [];
  for (const human of humans) {
    assert.equal(human.realm, c.selected.tenantId); assert(['viewer', 'admin'].includes(human.signedRole)); assert.match(human.sub, /^[a-f0-9-]{36}$/);
    assert(['camera', 'tenant'].includes(adminScope));
    assert(extraActions.every(value => value === 'camera.streams.read')); const actions = [...new Set([...(human.signedRole === 'admin' ? drawingActions : readerActions), ...extraActions])], roleId = 'applying-human-' + crypto.randomUUID(), bindingId = 'applying-human-binding-' + crypto.randomUUID(); let role, binding;
    cleanup.push(async () => { if (binding) await iam.deleteBinding(bindingId, human.realm, human.sub); if (role) await iam.deleteRole(roleId, human.realm, human.sub); receipt.humanScopesRestored ??= []; receipt.humanScopesRestored.push({ roleId, bindingId }); });
    await iam.ensurePermissionCatalogEntries(human.realm, actions); role = await iam.upsertRole({ id: roleId, name: 'Applying camera ' + human.signedRole, permissionIds: actions }, human.realm, human.sub);
    const scope = human.signedRole === 'admin' ? adminScope : 'camera', scopeId = scope === 'tenant' ? human.realm : c.selected.registryId;
    binding = await iam.upsertBinding({ id: bindingId, principalType: 'user', principalId: human.sub, roleId, scope, scopeId }, human.realm, human.sub);
    receipt.humanScopes.push({ roleId, bindingId, realm: human.realm, sub: human.sub, scope, scopeId, actions });
  }
  return receipt.humanScopes;
}
module.exports = { provision, scope, readerActions, drawingActions };
if (require.main === module) console.log(JSON.stringify({ selfCheck: true, runtimeCalls: 0, humanLeaseRequired: true, humans: ['viewer', 'admin'], freshAdminCleanup: true }));
