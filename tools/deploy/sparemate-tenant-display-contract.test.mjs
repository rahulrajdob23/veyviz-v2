import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import yaml from 'js-yaml';

const valuesPath = 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml';

test('Sparemate display rename preserves the stable indian-oil-corp identity contract', () => {
  const values = yaml.load(fs.readFileSync(valuesPath, 'utf8')) ?? {};
  const tenantIds = (values.tenantCatalog?.tenants ?? []).map((tenant) => tenant.realm);
  const tenant = (values.tenantCatalog?.tenants ?? []).find(
    (candidate) => candidate.realm === 'indian-oil-corp',
  );
  const keycloakRealm = (values.keycloakBootstrap?.extraRealms ?? []).find(
    (candidate) => candidate.realm === 'indian-oil-corp',
  );

  assert.ok(tenant, 'the existing indian-oil-corp tenant identity must remain present');
  assert.equal(tenant.displayName, 'Sparemate');
  assert.deepEqual(tenant.discovery?.emails, ['indianoil@veyviz.com']);
  assert.equal(tenant.report?.siteLocation, 'indian-oil-corp-veyviz-product');
  assert.ok(keycloakRealm, 'the existing indian-oil-corp Keycloak realm must remain present');
  assert.equal(keycloakRealm.displayName, 'Sparemate');
  assert.equal(keycloakRealm.adminUsername, 'indianoilcorp-admin@veyviz.com');
  assert.equal(keycloakRealm.viewerUsername, 'indianoilcorp-viewer@veyviz.com');
  assert.equal(keycloakRealm.lnprDeniedUsername, 'indianoilcorp-lnpr-denied@veyviz.com');
  assert.ok(values.mobileApi?.allowedTenants?.includes('indian-oil-corp'));
  assert.ok(!tenantIds.includes('sparemate'), 'display name must not become a tenant ID');
  assert.ok(!values.mobileApi?.allowedTenants?.includes('sparemate'));
});
