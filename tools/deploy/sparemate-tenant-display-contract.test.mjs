import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import yaml from 'js-yaml';

const valuesPath = 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml';

test('Sparemate is an independent tenant and Indian Oil is not active', () => {
  const values = yaml.load(fs.readFileSync(valuesPath, 'utf8')) ?? {};
  const tenantIds = (values.tenantCatalog?.tenants ?? []).map((tenant) => tenant.realm);
  const tenant = (values.tenantCatalog?.tenants ?? []).find(
    (candidate) => candidate.realm === 'sparemate',
  );
  const keycloakRealm = (values.keycloakBootstrap?.extraRealms ?? []).find(
    (candidate) => candidate.realm === 'sparemate',
  );

  assert.ok(tenant, 'Sparemate must be present as its own tenant');
  assert.equal(tenant.displayName, 'Sparemate');
  assert.deepEqual(tenant.discovery, {
    emails: ['sparemate-admin@veyviz.com', 'sparemate-viewer@veyviz.com'],
    emailDomains: [],
  });
  assert.equal(tenant.report?.siteName, 'Sparemate');
  assert.equal(tenant.report?.siteLocation, 'sparemate-veyviz-product');
  assert.equal(tenant.report?.preparedFor, 'Sparemate Operations');
  assert.equal(tenant.report?.siteScope, 'pre-onboarding');
  assert.deepEqual(tenant.keycloak, {
    adminUsername: 'sparemate-admin@veyviz.com',
    viewerUsername: 'sparemate-viewer@veyviz.com',
    adminPasswordSecret: 'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password',
    viewerPasswordSecret:
      'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-viewer-password',
    workloadServiceAccount: 'keycloak-bootstrap-sparemate',
  });

  assert.ok(keycloakRealm, 'Sparemate must have its own future bootstrap realm');
  assert.equal(keycloakRealm.displayName, 'Sparemate');
  assert.equal(keycloakRealm.adminUsername, 'sparemate-admin@veyviz.com');
  assert.equal(keycloakRealm.viewerUsername, 'sparemate-viewer@veyviz.com');
  assert.deepEqual(tenant.modules, {
    dashboard: true,
    alerts: true,
    watchlist: true,
    analytics: true,
    live: true,
    lnpr: true,
    recordings: true,
    operationsLedger: false,
    forensics: false,
    siteTopology: true,
    iam: true,
    settings: true,
  });
  assert.ok(values.mobileApi?.allowedTenants?.includes('sparemate'));
  assert.deepEqual([...values.mobileApi.nativeCredentialLoginAllowedTenants].sort(), [
    'kgf-studio',
    'pukalakkatt-builders',
    'sparemate',
  ]);
  assert.deepEqual([...tenantIds].sort(), [
    'bhive-workspace',
    'kgf-studio',
    'pukalakkatt-builders',
    'sparemate',
  ]);
  assert.ok(!tenantIds.includes('indian-oil-corp'));
  assert.ok(!values.mobileApi?.allowedTenants?.includes('indian-oil-corp'));
  assert.ok(
    values.workloadIdentity?.deriveGoogleServiceAccounts?.includes('keycloak-bootstrap-sparemate'),
  );
  const allowedOverlay = String(
    values.runtimePlaceholders?.['keycloak-allowed-tenants-overlay'] ?? '',
  ).split(',');
  assert.ok(allowedOverlay.includes('sparemate'));
  assert.ok(!allowedOverlay.includes('indian-oil-corp'));
  assert.ok(
    !(values.keycloakBootstrap?.extraRealms ?? []).some(
      (candidate) => candidate.realm === 'indian-oil-corp',
    ),
  );
});
