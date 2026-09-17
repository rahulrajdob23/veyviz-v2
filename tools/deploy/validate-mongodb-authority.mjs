#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tfvarsPath = path.join(
  root,
  'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
);
const terraformPath = path.join(root, 'deploy/terraform/modules/tenant-cell/main.tf');
const helmDir = path.join(root, 'deploy/helm/veyviz-hub');
const prodValues = path.join(helmDir, 'vevyiz-tenants-premium-shared-cost.yaml');

const mongoServices = [
  'alerts',
  'analytics',
  'integrations',
  'iam',
  'legal',
  'lpr',
  'mobile-experience',
  'operations-ledger',
  'recordings',
  'reports',
  'redis-publisher-lifecycle',
  'runtime-config',
  'topology',
  'watchlist',
];

const operatorOwnedProviderSecrets = [
  'alerts-aisensy-api-campaign-key',
  'alerts-smtp-password',
  'alerts-twilio-auth-token',
  'reports-smtp-pass',
  'reports-smtp-user',
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function renderHelm(phase) {
  return execFileSync(
    'helm',
    [
      'template',
      'vevyiz-tenants',
      helmDir,
      '-f',
      path.join(helmDir, 'values.yaml'),
      '-f',
      path.join(helmDir, 'values-premium-cell.yaml'),
      '-f',
      prodValues,
      '--set-string',
      `mongodb.auth.phase=${phase}`,
      '--set-string',
      'mongodb.backup.proofJob.enabled=true',
      '--set-string',
      'operationsLedgerAuthorityMigration.enabled=true',
      '--namespace',
      'vevyiz-tenants',
    ],
    { cwd: root, encoding: 'utf8' },
  );
}

export function validateMongoAuthority() {
  const tfvars = JSON.parse(readFileSync(tfvarsPath, 'utf8'));
  const terraform = readFileSync(terraformPath, 'utf8');
  const enforced = renderHelm('enforced');
  const bootstrap = renderHelm('bootstrap');

  assert(tfvars.gcp_project_id === 'vevyiz-tenants', 'approved GCP project must be vevyiz-tenants');
  assert(tfvars.mongodb_authority_enabled === true, 'Mongo authority generation must be enabled');
  assert(
    tfvars.mongodb_authority_publish_service_uris === true,
    'final service URI promotion must be enabled',
  );
  assert(
    tfvars.workload_service_accounts.includes('mongodb'),
    'Mongo Workload Identity service account is missing',
  );
  assert(
    tfvars.workload_service_accounts.includes('operations-ledger-migration'),
    'dedicated Operations Ledger migration identity is missing',
  );
  assert(
    tfvars.bucket_names.includes('vevyiz-tenants-mongodb-backups'),
    'dedicated Mongo backup bucket is missing',
  );
  assert(
    JSON.stringify(tfvars.bucket_iam_bindings['vevyiz-tenants-mongodb-backups']) ===
      JSON.stringify({ 'roles/storage.objectAdmin': ['mongodb'] }),
    'Mongo backup bucket must be writable only by the Mongo authority identity',
  );

  for (const service of mongoServices) {
    const liveSecret = `vevyiz-tenants-premium-cell-${service}-mongo-uri`;
    const bootstrapSecret = `vevyiz-tenants-premium-cell-mongodb-bootstrap-${service}-uri`;
    assert(tfvars.secret_names.includes(liveSecret), `missing live URI secret: ${liveSecret}`);
    assert(
      tfvars.secret_names.includes(bootstrapSecret),
      `missing bootstrap URI secret: ${bootstrapSecret}`,
    );
    assert(
      tfvars.secret_access_bindings[bootstrapSecret]?.length === 1,
      `${bootstrapSecret} must be Mongo-only`,
    );
    assert(
      tfvars.secret_access_bindings[bootstrapSecret][0] === 'mongodb',
      `${bootstrapSecret} leaked outside Mongo owner`,
    );
    assert(terraform.includes(`${service} = {`), `Terraform authority catalog missing ${service}`);
  }

  assert(!terraform.includes('device-identity = {'), 'device-identity must remain Cloud SQL-owned');
  assert(!terraform.includes('policy-audit = {'), 'policy-audit must remain Cloud SQL-owned');
  assert(
    terraform.includes('mongodb_authority_publish_service_uris'),
    'safe URI promotion gate is missing',
  );
  assert(
    terraform.includes('mongo_bootstrap_service_secret_values'),
    'bootstrap-only URI material is missing',
  );
  assert(
    terraform.includes('deletion_policy = "DISABLE"'),
    'replaced generated versions must be disabled, not destroyed',
  );

  for (const suffix of operatorOwnedProviderSecrets) {
    const secret = `vevyiz-tenants-premium-cell-${suffix}`;
    const bindings = tfvars.secret_access_bindings[secret] || [];
    assert(!bindings.includes('mongodb'), `${secret} must remain operator/provider-owned`);
  }

  assert(enforced.includes('--auth'), 'enforced Mongo StatefulSet is missing --auth');
  assert(
    enforced.includes(
      "iam.gke.io/gcp-service-account: 'vevyiz-mongodb-7f1c98@vevyiz-tenants.iam.gserviceaccount.com'",
    ),
    'Mongo Kubernetes service account must resolve to its Terraform-managed GSA',
  );
  assert(
    enforced.includes('--keyFile=/run/mongodb-auth/keyfile'),
    'enforced Mongo keyfile is missing',
  );
  assert(
    enforced.includes('secretProviderClass: mongodb-authority-secret-manager'),
    'Mongo CSI authority mount is missing',
  );
  assert(enforced.includes('mongo-root-reconciled'), 'root/user reconcile job is missing');
  assert(
    enforced.includes('name: mongodb-authority-proof'),
    'enforced authority proof Job is missing',
  );
  assert(
    enforced.includes(`expected ${mongoServices.length} service authorities`),
    'authority proof does not cover all Mongo service owners',
  );
  assert(
    enforced.includes('uri.pathname = "/"') &&
      enforced.includes('mongodump --uri "$MONGO_SERVER_URI"') &&
      enforced.includes('mongorestore --uri "$MONGO_SERVER_URI"'),
    'authenticated backup/restore must use a server-wide URI rather than the admin database URI',
  );
  assert(
    enforced.includes('mongodb-operations-ledger-migration-uri'),
    'authenticated Ledger migration identity is missing',
  );
  assert(
    enforced.includes('\\"role\\":\\"dbAdminAnyDatabase\\"'),
    'backup authority must be able to clean up disposable restore-proof databases',
  );
  assert(
    enforced.includes('removed stale disposable restore database') &&
      enforced.includes('prefixes.some(prefix => name.startsWith(prefix))'),
    'restore proof must clean and globally verify disposable restore databases',
  );
  assert(
    enforced.includes('serviceAccountName: operations-ledger-migration'),
    'Ledger migration must not reuse the long-lived runtime identity',
  );
  assert(
    JSON.stringify(
      tfvars.secret_access_bindings[
        'vevyiz-tenants-premium-cell-mongodb-operations-ledger-migration-uri'
      ],
    ) === JSON.stringify(['mongodb', 'operations-ledger-migration']),
    'Ledger migration secret must be limited to Mongo bootstrap and the dedicated migration identity',
  );
  assert(
    enforced.includes('name: runtime-config-controller-secret-manager-owner-v2'),
    'Runtime Config owner URI CSI mount is missing',
  );
  assert(
    !enforced.includes('value: mongodb://mongodb-0.mongodb'),
    'rendered workloads still contain a hard-coded Mongo URI',
  );
  assert(
    (enforced.match(/db\.veyviz\.com\/authority-rollout: [\"\']mongodb-authority-v1[\"\']/g) || [])
      .length === 14,
    'all 14 Mongo-owned workloads must roll when service URI authority is promoted',
  );

  assert(
    !bootstrap.includes('--keyFile=/run/mongodb-auth/keyfile'),
    'bootstrap phase must not enforce keyfile auth',
  );
  assert(!bootstrap.includes('\n            - --auth\n'), 'bootstrap phase must not enable --auth');
  assert(
    bootstrap.includes('mongodb-bootstrap-alerts-uri'),
    'bootstrap credentials were not rendered',
  );
  assert(
    /MONGO_AUTH_PHASE\r?\n\s+value: "bootstrap"/u.test(bootstrap),
    'bootstrap reconcile phase marker is missing',
  );
  assert(
    bootstrap.includes('db.hello().isWritablePrimary'),
    'bootstrap must wait for a writable replica-set primary before creating users',
  );
  assert(
    !bootstrap.includes('touch /run/mongodb-auth/users-ready'),
    'bootstrap user reconciliation must not run in the Mongo container lifecycle',
  );
  assert(
    bootstrap.includes('name: mongodb-user-reconcile'),
    'bootstrap user reconciliation must run as a Helm-managed Job',
  );

  return {
    ok: true,
    project: tfvars.gcp_project_id,
    mongoServiceAuthorities: mongoServices.length,
    operatorOwnedProviderSecrets: operatorOwnedProviderSecrets.length,
    phasesValidated: ['bootstrap', 'enforced'],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(validateMongoAuthority(), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
