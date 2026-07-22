import assert from 'node:assert/strict';
import test from 'node:test';

import {
  validateDisabledModuleAuthorizationSources,
  validateSparemateTenantProfile,
  validateWrongTenantRegressionSources,
} from './check-sparemate-tenant-isolation.mjs';

function profile() {
  return {
    mobileApi: { allowedTenants: ['tenant-a', 'sparemate'] },
    runtimePlaceholders: { 'keycloak-allowed-tenants-overlay': 'sparemate,tenant-a' },
    tenantCatalog: {
      tenants: [
        { realm: 'tenant-a', displayName: 'Tenant A', modules: {} },
        {
          realm: 'sparemate',
          displayName: 'Sparemate',
          discovery: {
            emails: ['sparemate-admin@veyviz.com', 'sparemate-viewer@veyviz.com'],
            emailDomains: [],
          },
          report: {
            siteName: 'Sparemate',
            siteLocation: 'sparemate-veyviz-product',
            preparedFor: 'Sparemate Operations',
          },
          modules: { operationsLedger: false, forensics: false },
        },
      ],
    },
    keycloakBootstrap: {
      extraRealms: [
        {
          realm: 'sparemate',
          displayName: 'Sparemate',
          adminUsername: 'sparemate-admin@veyviz.com',
          viewerUsername: 'sparemate-viewer@veyviz.com',
        },
      ],
    },
  };
}

test('accepts a separate Sparemate tenant with disabled premium modules', () => {
  assert.deepEqual(validateSparemateTenantProfile(profile()), []);
});
test('rejects an Indian Oil alias or discovery/allowlist residue', () => {
  const values = profile();
  values.tenantCatalog.tenants[1].realm = 'indian-oil-corp';
  values.mobileApi.allowedTenants = ['tenant-a', 'indian-oil-corp'];
  values.runtimePlaceholders['keycloak-allowed-tenants-overlay'] = 'tenant-a,indian-oil-corp';
  values.keycloakBootstrap.extraRealms[0].realm = 'indian-oil-corp';
  assert.match(
    validateSparemateTenantProfile(values).join('\n'),
    /sparemate must be an independent|indian-oil-corp must be absent/i,
  );
});
test('rejects false module availability and tenant-set drift', () => {
  const values = profile();
  values.tenantCatalog.tenants[1].modules.forensics = true;
  values.mobileApi.allowedTenants = ['sparemate'];
  const errors = validateSparemateTenantProfile(values).join('\n');
  assert.match(errors, /forensics must be explicitly disabled/i);
  assert.match(errors, /Mobile allowed tenants must exactly match/i);
});
test('requires direct API authorization guards for disabled modules', () => {
  assert.deepEqual(
    validateDisabledModuleAuthorizationSources({
      operationsLedger:
        'ForbiddenException resolveTenantOperationsLedgerConfig Operations Ledger is disabled for this tenant',
      forensics:
        'ForbiddenException resolveTenantForensicsConfig Forensics is disabled for this tenant',
    }),
    [],
  );
  assert.match(
    validateDisabledModuleAuthorizationSources({
      operationsLedger:
        'ForbiddenException resolveTenantOperationsLedgerConfig Operations Ledger is disabled for this tenant',
      forensics: 'menu-only hiding',
    }).join('\n'),
    /Forensics API must reject/i,
  );
});
test('requires generic wrong-tenant regression evidence', () => {
  assert.deepEqual(
    validateWrongTenantRegressionSources({
      iam: 'without deleting the same id from another tenant',
      topology: 'rejects a request when tenantId does not match',
      forensics: 'cross-tenant tenantId is denied',
    }),
    [],
  );
  assert.equal(
    validateWrongTenantRegressionSources({ iam: '', topology: '', forensics: '' }).length,
    3,
  );
});
