import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseAllowedTenants,
  resolveKeycloakVerificationTarget,
  resolveTenantId,
} from './keycloak-tenant-verifier.ts';

test('resolveKeycloakVerificationTarget selects the issuing tenant realm when it is allowed', () => {
  const target = resolveKeycloakVerificationTarget({
    primaryIssuer: 'https://hub.veyviz.com/keycloak/realms/kgf-studio',
    primaryJwksUrl: 'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
    keycloakBaseUrl: 'http://keycloak:8080/keycloak',
    allowedTenants: ['kgf-studio', 'pukalakkatt-builders'],
    unverifiedClaims: {
      iss: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    },
  });

  assert.deepEqual(target, {
    issuer: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    jwksUrl:
      'http://keycloak:8080/keycloak/realms/pukalakkatt-builders/protocol/openid-connect/certs',
  });
});

test('resolveKeycloakVerificationTarget falls back to primary realm when issuer is not allowed', () => {
  const target = resolveKeycloakVerificationTarget({
    primaryIssuer: 'https://hub.veyviz.com/keycloak/realms/kgf-studio',
    primaryJwksUrl: 'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
    keycloakBaseUrl: 'http://keycloak:8080/keycloak',
    allowedTenants: ['kgf-studio'],
    unverifiedClaims: {
      iss: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    },
  });

  assert.deepEqual(target, {
    issuer: 'https://hub.veyviz.com/keycloak/realms/kgf-studio',
    jwksUrl: 'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
  });
});

test('parseAllowedTenants rejects unsafe realm names', () => {
  assert.throws(
    () => parseAllowedTenants('kgf-studio,../master'),
    /KEYCLOAK_ALLOWED_TENANTS contains unsafe realm names/,
  );
});

test('resolveTenantId never invents a fallback tenant', () => {
  assert.equal(resolveTenantId({}), '');
  assert.equal(resolveTenantId({ tenant_id: '   ' }), '');
});

test('resolveTenantId derives tenant from explicit tenant_id or issuer realm only', () => {
  assert.equal(resolveTenantId({ tenant_id: 'kgf-studio' }), 'kgf-studio');
  assert.equal(
    resolveTenantId({
      iss: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    }),
    'pukalakkatt-builders',
  );
});
