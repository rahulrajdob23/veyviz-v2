import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const TENANT_CELL_MAIN = 'deploy/terraform/modules/tenant-cell/main.tf';
const PROD_MAIN = 'deploy/terraform/envs/prod/main.tf';
const COST_CELL_TFVARS = 'deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json';
const PREMIUM_CELL_TFVARS = 'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json';
const VEVYIZ_TENANTS_TFVARS =
  'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json';
const EXTERNAL_SECRET_PLACEHOLDERS =
  'deploy/k8s/base/security/secret-delivery/external-secret-placeholders.yaml';
const MQTT_BRIDGE_WORKLOAD = 'deploy/k8s/base/live-video/mqtt-bridge/workload.yaml';
const UAT_GOLDEN_DATA_JOB = 'deploy/helm/veyviz-hub/templates/uat-golden-data-job.yaml';
const PROD_KEYCLOAK_BOOTSTRAP = 'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml';

test('tenant cell MQTT server certificate includes configurable external SANs', async () => {
  const tenantCellMain = await fs.readFile(TENANT_CELL_MAIN, 'utf8');
  const prodMain = await fs.readFile(PROD_MAIN, 'utf8');
  const costCell = JSON.parse(await fs.readFile(COST_CELL_TFVARS, 'utf8'));

  assert.match(tenantCellMain, /mqtt_server_dns_names\s*=\s*distinct\(concat\(/);
  assert.match(tenantCellMain, /"vernemq\.\$\{var\.kubernetes_namespace\}\.svc\.cluster\.local"/);
  assert.match(tenantCellMain, /var\.mqtt_server_additional_dns_names/);
  assert.match(tenantCellMain, /ip_addresses\s*=\s*local\.mqtt_server_ip_addresses/);
  assert.match(
    prodMain,
    /mqtt_server_additional_dns_names\s*=\s*var\.mqtt_server_additional_dns_names/,
  );
  assert.match(
    prodMain,
    /mqtt_server_additional_ip_addresses\s*=\s*var\.mqtt_server_additional_ip_addresses/,
  );
  assert.deepEqual(costCell.mqtt_server_additional_dns_names, [
    'veyviz-machine-ingress-prod.tail4507f4.ts.net',
  ]);

  const vevyizTenants = JSON.parse(await fs.readFile(VEVYIZ_TENANTS_TFVARS, 'utf8'));
  assert.deepEqual(vevyizTenants.mqtt_server_additional_dns_names, [
    'veyviz-tenants-machine-ingress.tail4507f4.ts.net',
  ]);
});

test('mqtt bridge uses dedicated Keycloak service-account client secret', async () => {
  const tenantCellMain = await fs.readFile(TENANT_CELL_MAIN, 'utf8');
  const premiumCell = JSON.parse(await fs.readFile(PREMIUM_CELL_TFVARS, 'utf8'));
  const externalSecret = await fs.readFile(EXTERNAL_SECRET_PLACEHOLDERS, 'utf8');
  const mqttBridge = await fs.readFile(MQTT_BRIDGE_WORKLOAD, 'utf8');
  const uatJob = await fs.readFile(UAT_GOLDEN_DATA_JOB, 'utf8');
  const prodBootstrap = await fs.readFile(PROD_KEYCLOAK_BOOTSTRAP, 'utf8');

  assert.match(tenantCellMain, /"\$\{local\.secret_prefix\}-keycloak-bridge-client-secret"/);
  assert.ok(
    premiumCell.secret_names.includes('veyviz-prod-premium-cell-keycloak-bridge-client-secret'),
  );
  assert.deepEqual(
    premiumCell.secret_access_bindings['veyviz-prod-premium-cell-keycloak-bridge-client-secret'],
    ['external-secrets', 'keycloak'],
  );
  assert.match(externalSecret, /secretKey:\s+KEYCLOAK_CLIENT_SECRET_BRIDGE/);
  assert.match(externalSecret, /key:\s+veyviz-<env>-<cell-or-tier>-keycloak-bridge-client-secret/);
  assert.match(mqttBridge, /BRIDGE_CLIENT_ID:\s+hub-bridge/);
  assert.match(mqttBridge, /key:\s+KEYCLOAK_CLIENT_SECRET_BRIDGE/);
  assert.match(
    uatJob,
    /ensureClient\(tenant\.id, 'hub-bridge', bridgeClientSecret, \{ serviceAccountsEnabled: true \}\)/,
  );
  assert.match(
    prodBootstrap,
    /ensureClient\('hub-bridge', bridgeClientSecret, \{ serviceAccountsEnabled: true \}\)/,
  );
  assert.match(prodBootstrap, /key:\s+KEYCLOAK_CLIENT_SECRET_BRIDGE/);
});
