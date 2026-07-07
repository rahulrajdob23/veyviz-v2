#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const DEFAULT_PLAN = 'tmp/tfplan-veyviz-qa.json';
const PLAN_PATH = process.argv[2] ?? DEFAULT_PLAN;
const PROJECT_ID = 'veyviz-qa';

const EXPECTED_SUMMARY = {
  total: 0,
  create: 0,
  update: 0,
  replace: 0,
  destroy: 0,
};

const REQUIRED_CLASSIFICATIONS = new Map();

const BUCKET_RE =
  /^module\.tenant_cell\.google_storage_bucket\.tenant\["veyviz-qa-(alerts|forensics|recordings|reports|watchlist)"\]$/;
const SECRET_IAM_RE =
  /^module\.tenant_cell\.google_secret_manager_secret_iam_member\.secret_accessor\[/;
const SECRET_VERSION_RE = /^module\.tenant_cell\.google_secret_manager_secret_version\./;
const RANDOM_RE = /^module\.tenant_cell\.random_password\./;
const TLS_RE =
  /^module\.tenant_cell\.tls_(private_key|cert_request|self_signed_cert|locally_signed_cert)\./;

function action(change) {
  return (change.actions ?? []).join(',');
}

function classify(change) {
  const address = change.address;
  const actions = action(change.change);
  const type = change.type;

  if (actions.includes('delete')) return 'dangerous change';
  if (actions === 'update') return 'safe metadata/IAM update';
  if (REQUIRED_CLASSIFICATIONS.has(address)) return REQUIRED_CLASSIFICATIONS.get(address);
  if (BUCKET_RE.test(address)) return 'expected production-candidate create';
  if (SECRET_IAM_RE.test(address)) return 'expected production-candidate create';
  if (SECRET_VERSION_RE.test(address)) return 'controlled secret material create';
  if (RANDOM_RE.test(address)) return 'controlled secret material create';
  if (TLS_RE.test(address)) return 'controlled secret material create';

  if (
    actions === 'create' &&
    [
      'google_project_iam_member',
      'google_project_service',
      'google_redis_instance',
      'google_service_account_iam_member',
      'google_service_networking_connection',
      'google_compute_address',
      'google_compute_backend_service',
      'google_compute_firewall',
      'google_compute_health_check',
      'google_compute_router',
      'google_compute_router_nat',
      'google_sql_database',
      'google_sql_user',
      'google_storage_bucket',
    ].includes(type)
  ) {
    return 'expected production-candidate create';
  }

  return 'source bug';
}

function main() {
  const resolved = path.resolve(PLAN_PATH);
  if (!existsSync(resolved)) {
    console.error(`Terraform plan JSON not found: ${PLAN_PATH}`);
    process.exit(1);
  }

  const plan = JSON.parse(readFileSync(resolved, 'utf8'));
  const summary = {
    total: 0,
    create: 0,
    update: 0,
    replace: 0,
    destroy: 0,
    dangerous: 0,
    credentialMaterialCreates: 0,
    classifications: {},
  };
  const errors = [];

  for (const change of plan.resource_changes ?? []) {
    const actions = action(change.change);
    if (actions === 'no-op' || actions === 'read') continue;
    summary.total += 1;
    if (actions === 'create') summary.create += 1;
    if (actions === 'update') summary.update += 1;
    if (actions.includes('delete')) summary.destroy += 1;
    if (actions === 'delete,create' || actions === 'create,delete') summary.replace += 1;

    const classification = classify(change);
    summary.classifications[classification] = (summary.classifications[classification] ?? 0) + 1;
    if (classification === 'controlled secret material create') {
      summary.credentialMaterialCreates += 1;
    }
    if (classification === 'dangerous change' || classification === 'source bug') {
      summary.dangerous += 1;
      errors.push(`${change.address}: ${classification}`);
    }
  }

  for (const [key, expected] of Object.entries(EXPECTED_SUMMARY)) {
    if (summary[key] !== expected) {
      errors.push(`Expected ${key}=${expected}, got ${summary[key]}.`);
    }
  }

  for (const [address, classification] of REQUIRED_CLASSIFICATIONS) {
    const match = (plan.resource_changes ?? []).find((change) => change.address === address);
    if (!match) errors.push(`Required plan address missing: ${address}`);
    else if (classify(match) !== classification) {
      errors.push(`Expected ${address} to be ${classification}.`);
    }
  }

  const serialized = JSON.stringify(plan);
  for (const forbidden of ['BEGIN PRIVATE KEY', 'Bearer ', 'Cookie:', '.eyJ']) {
    if (serialized.includes(forbidden)) errors.push(`Forbidden sensitive fragment: ${forbidden}`);
  }

  console.log(`Phase 12N Terraform plan classification for ${PROJECT_ID}`);
  console.log(JSON.stringify(summary, null, 2));

  if (errors.length) {
    console.error('Terraform plan classification failed:');
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
}

main();
