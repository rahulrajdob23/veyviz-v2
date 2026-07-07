import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('tenant-cell uses non-sensitive runtime secret names for for_each keys', () => {
  const source = readFileSync('deploy/terraform/modules/tenant-cell/main.tf', 'utf8');

  assert.match(source, /runtime_secret_version_names\s*=\s*toset\(\[/);
  assert.match(source, /keys\(nonsensitive\(local\.runtime_secret_values\)\)/);
  assert.match(source, /secret_data\s*=\s*local\.runtime_secret_values\[each\.key\]/);
});

test('provider secret helper keeps operator values out of committed tfvars', () => {
  const source = readFileSync(
    'tools/deploy/run-terraform-vevyiz-tenants-provider-secrets.ps1',
    'utf8',
  );

  assert.match(source, /TF_VAR_runtime_secret_value_overrides/);
  assert.match(source, /VEYVIZ_ALERTS_SMTP_PASSWORD/);
  assert.match(source, /VEYVIZ_ALERTS_TWILIO_AUTH_TOKEN/);
  assert.match(source, /VEYVIZ_REPORTS_SMTP_USER/);
  assert.match(source, /VEYVIZ_REPORTS_SMTP_PASS/);
  assert.match(source, /VEYVIZ_REPORTS_SMTP_PASSWORD/);
  assert.match(source, /Get-ProcessEnvValue/);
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
