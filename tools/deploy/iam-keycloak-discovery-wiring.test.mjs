import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const template = readFileSync(
  new URL('../../deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml', import.meta.url),
  'utf8',
);
const runtime = readFileSync(
  new URL('../../deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', import.meta.url),
  'utf8',
);
const costRuntime = readFileSync(
  new URL('../../deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml', import.meta.url),
  'utf8',
);
const tfvars = JSON.parse(
  readFileSync(
    new URL(
      '../../deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

test('IAM owns tenant discovery with CSI-mounted Keycloak credentials', () => {
  assert.match(template, /KEYCLOAK_BASE_URL: http:\/\/keycloak:8080\/keycloak/);
  assert.match(template, /path: "KEYCLOAK_ADMIN"/);
  assert.match(template, /path: "KEYCLOAK_ADMIN_PASSWORD"/);
  assert.match(template, /name: KEYCLOAK_ADMIN_FILE[\s\S]*KEYCLOAK_ADMIN_PASSWORD_FILE/);
  assert.match(template, /app\.kubernetes\.io\/name: keycloak[\s\S]*port: 8080/);
  for (const manifest of [runtime, costRuntime]) {
    assert.match(
      manifest,
      /app\.kubernetes\.io\/name: iam-service[\s\S]{0,160}port: 8080/,
      'Keycloak ingress must admit IAM tenant discovery',
    );
  }

  for (const suffix of ['keycloak-admin-username', 'keycloak-admin-password']) {
    assert.ok(
      tfvars.secret_access_bindings[`vevyiz-tenants-premium-cell-${suffix}`].includes(
        'iam-service',
      ),
    );
  }
});

test('Analytics receives same tenant workspace catalog as browser runtime', () => {
  assert.match(runtime, /name: analytics-service-config[\s\S]*TENANT_WORKSPACE_CATALOG_JSON/);
  assert.match(costRuntime, /name: analytics-service-config[\s\S]*TENANT_WORKSPACE_CATALOG_JSON/);
});
