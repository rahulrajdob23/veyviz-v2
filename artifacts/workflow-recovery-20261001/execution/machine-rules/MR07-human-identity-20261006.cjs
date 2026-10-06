'use strict';
// Same native Keycloak writers as W06; only one new realm/client/viewer in the held human graph.
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const r = require('../ai-sync/runtime.cjs');
async function provision({ keycloakBase, webUrl, cleanup, receipt, privateState }) {
  assert.equal(receipt.tenantId, 'applying-01e1801c');
  assert.equal(new URL(keycloakBase).hostname, '127.0.0.1');
  assert.equal(new URL(webUrl).hostname, '127.0.0.1');
  assert(privateState && Array.isArray(cleanup));
  const { KeycloakAdminService } = r.product('iam', 'clients/keycloak-admin.service.js');
  const { KeycloakProvisionerService } = r.product('iam', 'domain/keycloak-provisioner.service.js');
  const admin = new KeycloakAdminService(), provisioner = new KeycloakProvisionerService(admin), session = await admin.openAdminSession();
  const realm = receipt.tenantId, realmPath = 'realms/' + realm;
  const absent = await session.request(realmPath); assert.equal(absent.status, 404, 'new MR07 human realm must be absent');
  let created = false;
  cleanup.push(async () => {
    if (!created) return;
    const response = await session.request(realmPath, { method: 'DELETE' });
    assert.equal(response.status, 204); receipt.MR07HumanRealmDeleted = true;
  });
  await provisioner.ensureRealm({ tenantId: realm, displayName: 'MR07 isolated human' }); created = true;
  await provisioner.ensureRealmRoles({ tenantId: realm, roles: ['viewer'] });
  const webSecret = crypto.randomBytes(32).toString('base64url');
  const representation = provisioner.clientRepresentation({ clientId: 'hub-web', confidential: true, secret: webSecret,
    options: { directAccessGrantsEnabled: false, serviceAccountsEnabled: false } }, '127.0.0.1');
  Object.assign(representation, { redirectUris: [webUrl + 'api/auth/callback/keycloak'], webOrigins: [webUrl.replace(/\/$/, '')], baseUrl: webUrl, rootUrl: webUrl });
  const client = await session.request(realmPath + '/clients', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(representation) });
  assert.equal(client.status, 201);
  const human = { key: 'mr07-viewer', realm, username: 'mr07-reader-' + crypto.randomUUID(), password: crypto.randomBytes(32).toString('base64url') };
  const user = await session.request(realmPath + '/users', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: human.username, enabled: true, emailVerified: true, firstName: 'Controlled', lastName: 'MR07', requiredActions: [],
      credentials: [{ type: 'password', value: human.password, temporary: false }] }) });
  assert.equal(user.status, 201);
  const users = await (await session.request(realmPath + '/users?username=' + encodeURIComponent(human.username) + '&exact=true')).json();
  assert.equal(users.length, 1); human.sub = users[0].id;
  const enrolled = await admin.setRealmRoles(realm, human.sub, ['viewer']); assert.equal(enrolled.success, true);
  Object.assign(privateState, { human, webSecret });
  receipt.MR07HumanIdentity = { realm, sub: human.sub, clientId: 'hub-web', signedRole: 'viewer', nativeWriters: ['KeycloakProvisionerService', 'KeycloakAdminService'],
    newRealms: 1, newHumans: 1, newHumanClients: 1, newMachineClients: 0, directAccessGrants: false, credentialsEmitted: false };
  return { human, webSecret };
}
async function scope({ iam, human, cleanup, receipt }) {
  assert.equal(human.realm, 'applying-01e1801c'); assert.match(human.sub, /^[a-f0-9-]{36}$/);
  const actions = ['alerts.alerts.read', 'alerts.stats.read', 'camera.registry.read', 'topology.sites.read', 'topology.agents.read', 'topology.zones.read'];
  const roleId = 'mr07-human-' + crypto.randomUUID(), bindingId = 'mr07-binding-' + crypto.randomUUID();
  let role, binding;
  cleanup.push(async () => { if (binding) await iam.deleteBinding(bindingId, human.realm, human.sub); if (role) await iam.deleteRole(roleId, human.realm, human.sub); receipt.MR07HumanIamRestored = true; });
  await iam.ensurePermissionCatalogEntries(human.realm, actions);
  role = await iam.upsertRole({ id: roleId, name: 'MR07 camera reader', permissionIds: actions }, human.realm, human.sub);
  binding = await iam.upsertBinding({ id: bindingId, principalType: 'user', principalId: human.sub, roleId,
    scope: 'camera', scopeId: 'camera-neither' }, human.realm, human.sub);
  receipt.MR07HumanScope = { roleId, bindingId, realm: human.realm, sub: human.sub, scope: 'camera', scopeId: 'camera-neither', actions };
  return receipt.MR07HumanScope;
}
module.exports = { provision, scope };
if (require.main === module) console.log(JSON.stringify({ selfCheck: true, runtimeCalls: 0, humanLeaseRequired: true }));
