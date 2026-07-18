import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('tenant-cell uses non-sensitive runtime secret names for for_each keys', () => {
  const source = readFileSync('deploy/terraform/modules/tenant-cell/main.tf', 'utf8');

  assert.match(source, /runtime_secret_version_names\s*=\s*toset\(\[/);
  assert.match(source, /keys\(nonsensitive\(local\.runtime_secret_values\)\)/);
  assert.match(source, /secret_data\s*=\s*local\.runtime_secret_values\[each\.key\]/);
  assert.match(source, /operator_runtime_secret_version_names\s*=\s*toset\(\[/);
  assert.match(source, /google_secret_manager_secret_version" "operator_runtime/);
  assert.match(source, /secret_data_wo\s*=\s*var\.runtime_secret_value_overrides\[each\.key\]/);
  assert.match(
    source,
    /secret_data_wo_version\s*=\s*lookup\(var\.runtime_secret_value_override_versions/,
  );
  assert.match(source, /deletion_policy\s*=\s*"ABANDON"/);
  assert.doesNotMatch(
    source,
    /google_secret_manager_secret_version" "operator_runtime"[\s\S]*?secret_data\s*=/,
  );
  for (const suffix of [
    'alerts-aisensy-api-campaign-key',
    'alerts-smtp-password',
    'alerts-twilio-auth-token',
    'forensics-processor-bearer-token',
    'keycloak-smtp-password',
    'reports-smtp-pass',
    'reports-smtp-user',
    'reports-summary-llm-api-key',
    'tailscale-oauth-client-id',
    'tailscale-oauth-client-secret',
  ]) {
    assert.match(source, new RegExp(`operator_owned_runtime_secret_names[\\s\\S]*${suffix}`));
  }
});

test('provider secret helper keeps operator values out of committed tfvars', () => {
  const source = readFileSync(
    'tools/deploy/run-terraform-vevyiz-tenants-provider-secrets.ps1',
    'utf8',
  );

  assert.match(source, /operator-owned in Secret Manager/);
  assert.match(source, /must not create\s+or replace provider credential secret versions/);
  assert.match(source, /Run normal Terraform without TF_VAR_runtime_secret_value_overrides/);
});

test('redis publisher secret helper creates matching gateway password and URL overrides', () => {
  const source = readFileSync(
    'tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-secrets.ps1',
    'utf8',
  );

  assert.match(source, /TF_VAR_runtime_secret_value_overrides/);
  assert.match(source, /VEYVIZ_REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD/);
  assert.match(source, /redis-publisher-gateway-admin-password/);
  assert.match(source, /redis-publisher-gateway-url/);
  assert.match(source, /EscapeDataString/);
  assert.match(
    source,
    /rediss:\/\/default:\$encodedPassword@redis-publisher-gateway\.vevyiz-tenants\.svc\.cluster\.local:6379\/0/,
  );
});

test('redis publisher repair helper targets only Redis publisher Terraform resources', () => {
  const source = readFileSync(
    'tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-repair.ps1',
    'utf8',
  );

  assert.match(source, /redis-publisher-gateway-admin-password/);
  assert.match(source, /redis-publisher-gateway-url/);
  assert.match(source, /redis-publisher-acl-fragment/);
  assert.match(source, /analytics-redis-url:redis-publisher-bridge/);
  assert.match(source, /topology-redis-url:redis-publisher-bridge/);
  assert.match(source, /google_service_account\.workload\[\\\"redis-publisher-bridge\\\"\]/);
  assert.match(source, /google_service_account\.workload\[\\\"redis-publisher-gateway\\\"\]/);
  assert.match(
    source,
    /google_service_account_iam_member\.workload_identity\[\\\"redis-publisher-bridge\\\"\]/,
  );
  assert.match(
    source,
    /google_service_account_iam_member\.workload_identity\[\\\"redis-publisher-gateway\\\"\]/,
  );
  assert.match(
    source,
    /google_secret_manager_secret_version\.runtime\[\\\"vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password\\\"\]/,
  );
  assert.match(
    source,
    /google_secret_manager_secret_version\.runtime\[\\\"vevyiz-tenants-premium-cell-redis-publisher-gateway-url\\\"\]/,
  );
  assert.doesNotMatch(source, /alerts-smtp-password/);
  assert.doesNotMatch(source, /alerts-twilio-auth-token/);
  assert.doesNotMatch(source, /reports-smtp-pass/);
  assert.doesNotMatch(source, /reports-smtp-user/);
});

test('reports bucket IAM repair helper targets only reports bucket access', () => {
  const source = readFileSync(
    'tools/deploy/run-terraform-vevyiz-tenants-reports-bucket-iam-repair.ps1',
    'utf8',
  );

  assert.match(source, /google_storage_bucket_iam_member\.workload_bucket_access/);
  assert.match(source, /vevyiz-tenants-reports:roles\/storage\.objectAdmin:reports-service/);
  assert.match(source, /vevyiz-tenants\.premium-shared-cost\.tfvars\.json/);
  assert.doesNotMatch(source, /google_secret_manager_secret_version/);
  assert.doesNotMatch(source, /alerts-smtp-password/);
  assert.doesNotMatch(source, /alerts-twilio-auth-token/);
  assert.doesNotMatch(source, /reports-smtp-pass/);
  assert.doesNotMatch(source, /reports-smtp-user/);
});
