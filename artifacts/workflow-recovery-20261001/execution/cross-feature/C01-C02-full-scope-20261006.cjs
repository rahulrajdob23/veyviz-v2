'use strict';
// Native global binding is global WITHIN the fresh owned applying tenant, never platform scope.
const assert = require('node:assert/strict'), crypto = require('node:crypto'), c = require('../applying-human/Applying-human-common.cjs'), identity = require('../applying-human/Applying-human-identity.cjs');
async function scope({ iam, humans, cleanup, receipt }) {
  receipt.humanScopes ??= [];
  for (const human of humans) {
    assert.equal(human.realm, c.selected.tenantId); assert(['viewer', 'admin'].includes(human.signedRole)); assert.match(human.sub, /^[a-f0-9-]{36}$/); const actions = [...new Set([...(human.signedRole === 'admin' ? identity.drawingActions : identity.readerActions), 'camera.streams.read','alerts.alerts.read','recording.files.read','analytics.infrastructure.read','analytics.global_kpis.read','analytics.history.read','analytics.kpis.read','analytics.trends.read','analytics.directory.read','report.summary.read','report.template_data.read', ...(human.signedRole==='admin'?['alerts.types.configure']:[])])], roleId = 'applying-D21-' + crypto.randomUUID(), bindingId = 'applying-D21-binding-' + crypto.randomUUID(); let role, binding;
    cleanup.push(async () => { if (binding) await iam.deleteBinding(bindingId, human.realm, human.sub); if (role) await iam.deleteRole(roleId, human.realm, human.sub); receipt.humanScopesRestored ??= []; receipt.humanScopesRestored.push({ roleId, bindingId }); }); await iam.ensurePermissionCatalogEntries(human.realm, actions); role = await iam.upsertRole({ id: roleId, name: 'Owned D21 ' + human.signedRole, permissionIds: actions }, human.realm, human.sub); const nativeScope = human.signedRole === 'admin' ? 'global' : 'camera', scopeId = nativeScope === 'camera' ? c.selected.registryId : undefined; binding = await iam.upsertBinding({ id: bindingId, principalType: 'user', principalId: human.sub, roleId, scope: nativeScope, ...(scopeId ? { scopeId } : {}) }, human.realm, human.sub); assert.equal(binding.data?.scope ?? binding.scope, nativeScope); receipt.humanScopes.push({ roleId, bindingId, realm: human.realm, sub: human.sub, scope: nativeScope, scopeId, actions, boundary: 'native binding tenantId applies only to fresh owned D21 namespace; no platform/global-tenant permission' });
  }
  return receipt.humanScopes;
}
module.exports = { scope };
