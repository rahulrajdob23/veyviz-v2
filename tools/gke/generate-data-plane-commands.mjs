#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadOperatorInputFile, validateOperatorInputs } from './validate-operator-inputs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');

export const DATA_PLANE_COMMAND_CATEGORIES = [
  {
    title: 'Cloud SQL PostgreSQL for Keycloak',
    checks: [
      'empty PostgreSQL instance for Keycloak identity state',
      'automated backups and PITR enabled before bootstrap',
      'Keycloak-only database and user placeholders',
      'Keycloak credentials stored in Secret Manager, not Git',
    ],
    commands: [
      'gcloud sql instances describe "<CLOUD_SQL_KEYCLOAK_INSTANCE>" --project "<GCP_PROJECT_ID>"',
      'gcloud sql instances create "<CLOUD_SQL_KEYCLOAK_INSTANCE>" --project "<GCP_PROJECT_ID>" --database-version POSTGRES_16 --region "<GCP_REGION>" --network "<PRIVATE_DATA_PLANE_NETWORK>" --no-assign-ip --backup-start-time "<BACKUP_WINDOW_UTC>" --enable-point-in-time-recovery',
      'gcloud sql databases create "<KEYCLOAK_POSTGRES_DATABASE>" --instance "<CLOUD_SQL_KEYCLOAK_INSTANCE>" --project "<GCP_PROJECT_ID>"',
      'gcloud sql users create "<KEYCLOAK_POSTGRES_USER>" --instance "<CLOUD_SQL_KEYCLOAK_INSTANCE>" --project "<GCP_PROJECT_ID>" --password "<SECRET_MANAGER_SUPPLIED_PASSWORD>"',
      'gcloud sql backups list --instance "<CLOUD_SQL_KEYCLOAK_INSTANCE>" --project "<GCP_PROJECT_ID>"',
    ],
  },
  {
    title: 'Cloud SQL PostgreSQL for forensics',
    checks: [
      'empty PostgreSQL instance for forensics durable state',
      'automated backups and PITR enabled before service acceptance',
      'schema creation only; no legacy search/task/result/callback/audit import',
      'FORENSICS_REDIS_AUTHORITY_STATUS remains omitted/non-authoritative',
    ],
    commands: [
      'gcloud sql instances describe "<CLOUD_SQL_FORENSICS_INSTANCE>" --project "<GCP_PROJECT_ID>"',
      'gcloud sql instances create "<CLOUD_SQL_FORENSICS_INSTANCE>" --project "<GCP_PROJECT_ID>" --database-version POSTGRES_16 --region "<GCP_REGION>" --network "<PRIVATE_DATA_PLANE_NETWORK>" --no-assign-ip --backup-start-time "<BACKUP_WINDOW_UTC>" --enable-point-in-time-recovery',
      'gcloud sql databases create "<FORENSICS_POSTGRES_DATABASE>" --instance "<CLOUD_SQL_FORENSICS_INSTANCE>" --project "<GCP_PROJECT_ID>"',
      'gcloud sql users create "<FORENSICS_POSTGRES_USER>" --instance "<CLOUD_SQL_FORENSICS_INSTANCE>" --project "<GCP_PROJECT_ID>" --password "<SECRET_MANAGER_SUPPLIED_PASSWORD>"',
      'gcloud sql backups list --instance "<CLOUD_SQL_FORENSICS_INSTANCE>" --project "<GCP_PROJECT_ID>"',
    ],
  },
  {
    title: 'managed MongoDB provider/URI placeholder',
    checks: [
      'private managed MongoDB provider and TLS posture selected by operator',
      'domain databases or collections for topology, dashboard, alerts, analytics, watchlist, recordings, and reports',
      'least-privilege users per service',
      'provider backups or PITR enabled before domain acceptance',
    ],
    commands: [
      '# Managed MongoDB provisioning is provider-specific; use <MONGO_PROVIDER> console/API with <MONGO_URI_SOURCE> and keep URI values out of Git.',
      '# Create empty domain databases only: topology/control-plane, dashboard, alerts, analytics/LNPR/LPR, watchlist, recordings, reports.',
      '# Store per-service URI secrets as <SECRET_NAME> entries and mount them by CSI or approved ExternalSecret sync.',
      '# Run provider backup/PITR readiness checks from the private operator shell before any workload rollout.',
    ],
    skipped: true,
    skipReason: 'managed MongoDB create commands are provider-specific and intentionally not expanded by this GCP-oriented generator',
  },
  {
    title: 'managed Redis placeholder',
    checks: [
      'private managed Redis endpoint only',
      'TLS and ACL or dedicated credentials where supported',
      'TTL on coordination keys',
      'MAXLEN, TTL, or trimming for every stream/list',
      'Redis recreation drill planned as acceptance proof, not restore proof',
    ],
    commands: [
      'gcloud redis instances describe "<REDIS_INSTANCE>" --region "<GCP_REGION>" --project "<GCP_PROJECT_ID>"',
      'gcloud redis instances create "<REDIS_INSTANCE>" --region "<GCP_REGION>" --project "<GCP_PROJECT_ID>" --network "<PRIVATE_DATA_PLANE_NETWORK>" --connect-mode PRIVATE_SERVICE_ACCESS --redis-version "<REDIS_VERSION>" --tier "<REDIS_TIER>" --transit-encryption-mode SERVER_AUTHENTICATION',
      '# If Redis is not GCP Memorystore, use the approved provider command with the same private, TLS, ACL, TTL, and bounded-stream requirements.',
    ],
  },
  {
    title: 'GCS buckets, prefixes, and lifecycle placeholders',
    checks: [
      'private buckets or cell-scoped buckets for alerts, watchlist, recordings, reports, forensics evidence, and Velero',
      'prefix-level IAM planned per workload identity',
      'versioning or lifecycle policy reviewed per product retention',
      'GCS_PUBLIC_READ remains false; signed URLs are required for private objects',
    ],
    commands: [
      'gcloud storage buckets describe "gs://<GCS_ALERTS_BUCKET>" --project "<GCP_PROJECT_ID>"',
      'gcloud storage buckets describe "gs://<GCS_WATCHLIST_BUCKET>" --project "<GCP_PROJECT_ID>"',
      'gcloud storage buckets describe "gs://<GCS_RECORDINGS_BUCKET>" --project "<GCP_PROJECT_ID>"',
      'gcloud storage buckets describe "gs://<GCS_REPORTS_BUCKET>" --project "<GCP_PROJECT_ID>"',
      'gcloud storage buckets describe "gs://<GCS_FORENSICS_BUCKET>" --project "<GCP_PROJECT_ID>"',
      'gcloud storage buckets describe "gs://<GCS_VELERO_BUCKET>" --project "<GCP_PROJECT_ID>"',
      'gcloud storage buckets create "gs://<GCS_ALERTS_BUCKET>" --project "<GCP_PROJECT_ID>" --location "<GCS_LOCATION>" --uniform-bucket-level-access',
      'gcloud storage buckets create "gs://<GCS_WATCHLIST_BUCKET>" --project "<GCP_PROJECT_ID>" --location "<GCS_LOCATION>" --uniform-bucket-level-access',
      'gcloud storage buckets create "gs://<GCS_RECORDINGS_BUCKET>" --project "<GCP_PROJECT_ID>" --location "<GCS_LOCATION>" --uniform-bucket-level-access',
      'gcloud storage buckets create "gs://<GCS_REPORTS_BUCKET>" --project "<GCP_PROJECT_ID>" --location "<GCS_LOCATION>" --uniform-bucket-level-access',
      'gcloud storage buckets create "gs://<GCS_FORENSICS_BUCKET>" --project "<GCP_PROJECT_ID>" --location "<GCS_LOCATION>" --uniform-bucket-level-access',
      'gcloud storage buckets create "gs://<GCS_VELERO_BUCKET>" --project "<GCP_PROJECT_ID>" --location "<GCS_LOCATION>" --uniform-bucket-level-access',
      'gcloud storage buckets update "gs://<GCS_ALERTS_BUCKET>" --versioning',
      'gcloud storage buckets update "gs://<GCS_WATCHLIST_BUCKET>" --versioning',
      'gcloud storage buckets update "gs://<GCS_RECORDINGS_BUCKET>" --versioning',
      'gcloud storage buckets update "gs://<GCS_REPORTS_BUCKET>" --versioning',
      'gcloud storage buckets update "gs://<GCS_FORENSICS_BUCKET>" --versioning',
      '# Lifecycle JSON files are operator-owned artifacts outside Git; review retention before any lifecycle set command.',
    ],
  },
  {
    title: 'Secret Manager references for data-plane credentials',
    checks: [
      'database passwords, Mongo URIs, Redis credentials, signing secrets, and service tokens are Secret Manager references',
      'secret values and service-account JSON keys are forbidden in Git',
      'secret versions are added only from a private operator shell or approved secret system',
    ],
    commands: [
      'gcloud secrets describe "<SECRET_NAME>" --project "<GCP_PROJECT_ID>"',
      'gcloud secrets create "<SECRET_NAME>" --project "<GCP_PROJECT_ID>" --replication-policy "automatic" --labels "env=<ENVIRONMENT_NAME>,owner=<WORKLOAD_NAME>,class=data-plane"',
      '# Secret versions are intentionally omitted from this plan output.',
    ],
  },
  {
    title: 'backup/PITR prerequisites',
    checks: [
      'Cloud SQL automated backups and PITR for Keycloak and forensics',
      'managed MongoDB provider backup/PITR readiness',
      'GCS object versioning, lifecycle, or replication by bucket and prefix',
      'Secret Manager versioning and IAM audit readiness',
      'Redis HA or snapshots may help availability only; they are not business-data backup',
    ],
    commands: [
      'gcloud sql instances describe "<CLOUD_SQL_KEYCLOAK_INSTANCE>" --project "<GCP_PROJECT_ID>" --format "value(settings.backupConfiguration.enabled,settings.backupConfiguration.pointInTimeRecoveryEnabled)"',
      'gcloud sql instances describe "<CLOUD_SQL_FORENSICS_INSTANCE>" --project "<GCP_PROJECT_ID>" --format "value(settings.backupConfiguration.enabled,settings.backupConfiguration.pointInTimeRecoveryEnabled)"',
      'gcloud storage buckets describe "gs://<GCS_ALERTS_BUCKET>" --project "<GCP_PROJECT_ID>" --format "value(versioning.enabled)"',
      'gcloud storage buckets describe "gs://<GCS_WATCHLIST_BUCKET>" --project "<GCP_PROJECT_ID>" --format "value(versioning.enabled)"',
      'gcloud storage buckets describe "gs://<GCS_RECORDINGS_BUCKET>" --project "<GCP_PROJECT_ID>" --format "value(versioning.enabled)"',
      'gcloud storage buckets describe "gs://<GCS_REPORTS_BUCKET>" --project "<GCP_PROJECT_ID>" --format "value(versioning.enabled)"',
      '# Managed MongoDB backup/PITR check is provider-specific and must be attached as operator evidence.',
      '# Redis recreation drill evidence is required; Redis snapshots are availability aids only.',
    ],
    skipped: true,
    skipReason: 'backup enablement and restore execution are separate operator-approved runbooks',
  },
  {
    title: 'restore-test prerequisites',
    checks: [
      'restore target names and isolation network selected outside production',
      'Cloud SQL clone or PITR restore validation plan for Keycloak and forensics',
      'managed MongoDB restore-to-staging plan',
      'GCS sample object-version restore plan',
      'Redis flush/recreate drill plan with no critical business-data loss',
    ],
    commands: [
      'gcloud sql backups list --instance "<CLOUD_SQL_KEYCLOAK_INSTANCE>" --project "<GCP_PROJECT_ID>"',
      'gcloud sql backups list --instance "<CLOUD_SQL_FORENSICS_INSTANCE>" --project "<GCP_PROJECT_ID>"',
      '# Restore-test execution is separate: use isolated target names such as <RESTORE_TEST_CLUSTER_OR_INSTANCE> only after approval.',
      '# Managed MongoDB restore-test command is provider-specific and must restore into staging, not production.',
      '# Redis restore-test is a recreate or flush drill; no critical workflow may require Redis data restoration.',
    ],
    skipped: true,
    skipReason: 'restore-test execution is not part of this non-mutating command-plan lane',
  },
];

export const SERVICE_PACK_DATA_PLANE_DEPENDENCIES = [
  {
    name: 'platform-core',
    dependencies: ['keycloak-postgres', 'topology-mongodb', 'topology-redis'],
    durableAuthorities: ['Cloud SQL PostgreSQL', 'Managed MongoDB'],
    transient: ['topology-redis for derived registry/cache and short-lived coordination only'],
  },
  {
    name: 'alerts',
    dependencies: ['alerts-mongodb', 'alerts-redis', 'alerts-gcs'],
    durableAuthorities: ['Managed MongoDB', 'GCS'],
    transient: ['alerts-redis for no-retention realtime fanout only'],
  },
  {
    name: 'external-ingest',
    dependencies: ['no dedicated datastore'],
    durableAuthorities: ['domain APIs and downstream durable authorities'],
    transient: ['direct Redis ingest is forbidden'],
  },
  {
    name: 'watchlist',
    dependencies: ['watchlist-mongodb', 'watchlist-redis', 'watchlist-gcs'],
    durableAuthorities: ['Managed MongoDB', 'GCS'],
    transient: ['watchlist-redis for cache/change/upload streams only'],
    notes: ['Redis-only watchlist authority remains a phase-1 blocker until MongoDB owns people, faces, matches, subscribers, sync config, and signing settings'],
  },
  {
    name: 'analytics/LNPR',
    dependencies: ['analytics-mongodb', 'analytics-redis'],
    durableAuthorities: ['Managed MongoDB'],
    transient: ['analytics-redis for bounded perimeter, footfall, and LNPR compatibility streams only'],
  },
  {
    name: 'recordings',
    dependencies: ['recordings-mongodb', 'recordings-gcs'],
    durableAuthorities: ['Managed MongoDB', 'GCS'],
    transient: ['no Redis authority in phase 1'],
  },
  {
    name: 'forensics',
    dependencies: ['forensics-cloudsql-postgres'],
    durableAuthorities: ['Cloud SQL PostgreSQL'],
    transient: ['no Redis durable-state binding may render'],
  },
  {
    name: 'reports',
    dependencies: ['reports-mongodb', 'reports-gcs'],
    durableAuthorities: ['Managed MongoDB', 'GCS'],
    transient: ['optional cache/lease only after idempotent distributed execution is approved; service remains singleton'],
  },
  {
    name: 'live-video/media',
    dependencies: ['optional live-video Redis'],
    durableAuthorities: ['control-plane stores and media services, not Redis'],
    transient: ['optional live-video Redis for frame/state cache or websocket fanout only'],
  },
  {
    name: 'runtime-config-controller',
    dependencies: ['kubernetes-rbac-only'],
    durableAuthorities: ['Kubernetes API and GitOps state'],
    transient: ['no default data-plane datastore'],
  },
];

export function parseGenerateArgs(argv) {
  const args = {
    inputPath: null,
    mode: null,
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--mode') {
      args.mode = argv[index + 1] ?? null;
      index += 1;
      continue;
    }

    if (value.startsWith('--')) {
      args.errors.push(`unknown option ${value}`);
      continue;
    }

    if (args.inputPath) {
      args.errors.push(`unexpected extra input path ${value}`);
      continue;
    }

    args.inputPath = value;
  }

  if (!args.inputPath) {
    args.errors.push('explicit operator input YAML path is required');
  }

  if (args.mode === 'execute') {
    args.errors.push('Lane 7 refuses --mode execute; this lane generates data-plane command text only');
  } else if (args.mode !== 'plan') {
    args.errors.push('mode must be plan for this lane');
  }

  return args;
}

export function generateDataPlaneCommandPlan(operatorValidation) {
  const checked = [
    'operator input validation',
    'greenfield no-migration boundary',
    'Cloud SQL PostgreSQL Keycloak command plan',
    'Cloud SQL PostgreSQL forensics command plan',
    'managed MongoDB provider placeholder plan',
    'managed Redis transient-only placeholder plan',
    'GCS buckets, prefixes, and lifecycle placeholder plan',
    'Secret Manager reference placeholder plan',
    'backup/PITR prerequisite plan',
    'restore-test prerequisite plan',
    `service-pack dependency map for ${SERVICE_PACK_DATA_PLANE_DEPENDENCIES.length} service groups`,
    'ADR-004 durable authority mapping',
    'ADR-006 Redis non-authority mapping',
  ];
  const skipped = [
    ...DATA_PLANE_COMMAND_CATEGORIES.filter((category) => category.skipped).map((category) => category.skipReason),
  ];

  return [
    'PASS data-plane command generation',
    `mode: plan; checked: ${operatorValidation.checked.length + checked.length}; skipped: ${operatorValidation.skipped.length + skipped.length}; blocked: 0`,
    '',
    '# Non-mutating Greenfield Data-Plane Command Plan',
    '',
    'This plan output is not authorization to execute. It is command text only for operator review.',
    'Review every placeholder and run any approved command later from a private operator shell, not from this generator.',
    '',
    '## Checked items',
    ...checked.map((item) => `- ${item}`),
    '',
    '## Skipped items',
    ...skipped.map((item) => `- ${item}`),
    ...operatorValidation.skipped.map((item) => `- ${item}`),
    '',
    '## Non-goals and durable authorities',
    '',
    '- No data migration: do not import VM data, database dumps, object payloads, Redis snapshots, or legacy runtime state in this lane.',
    '- Redis is transient/cache/stream only: cache, bounded streams, pubsub, rate limits, tickets, locks, and short-lived coordination.',
    '- Mongo/Postgres/GCS are durable authorities as per ADR-004.',
    '- Redis snapshots are not a business-data restore strategy.',
    '- backup/restore execution is separate and requires explicit operator approval plus isolated restore targets.',
    '- This lane does not mutate Kubernetes manifests with real values and does not add endpoint values to Git.',
    '',
    '## Placeholder environment values',
    '',
    '```powershell',
    '$env:GCP_PROJECT_ID = "<GCP_PROJECT_ID>"',
    '$env:GCP_REGION = "<GCP_REGION>"',
    '$env:PRIVATE_DATA_PLANE_NETWORK = "<PRIVATE_DATA_PLANE_NETWORK>"',
    '$env:ENVIRONMENT_NAME = "<ENVIRONMENT_NAME>"',
    '$env:GCS_LOCATION = "<GCS_LOCATION>"',
    '```',
    '',
    '## Command Categories',
    '',
    ...DATA_PLANE_COMMAND_CATEGORIES.flatMap(commandCategorySection),
    '## Service Pack Data-Plane Dependencies',
    '',
    ...SERVICE_PACK_DATA_PLANE_DEPENDENCIES.flatMap(servicePackSection),
    '## Guardrails',
    '',
    '- This generator did not run gcloud, kubectl, Docker, cosign, terraform, registry, DNS, IAM, Secret Manager, database, bucket, provider, or cloud API commands.',
    '- All command snippets above are inert text and retain operator-owned placeholders.',
    '- Generated command text is not authorization to execute.',
    '- No real project IDs, registry hosts, service-account emails, DNS names, bucket names, database hosts, Redis hosts, Mongo hosts, URI values, private keys, credentials, Secret Manager values, or secret values belong in Git.',
    '- Real provisioning, backup enablement, restore tests, and workload rollout are separate lanes after operator approval.',
  ].join('\n');
}

function commandCategorySection(category) {
  return [
    `### ${category.title}`,
    '',
    'Checks:',
    ...category.checks.map((check) => `- ${check}`),
    '',
    'Command text:',
    '',
    '```powershell',
    ...category.commands,
    '```',
    '',
  ];
}

function servicePackSection(group) {
  const lines = [
    `### ${group.name}`,
    '',
    `- Dependencies: ${group.dependencies.join(', ')}`,
    `- Durable authorities: ${group.durableAuthorities.join(', ')}`,
    `- Transient/cache/stream only: ${group.transient.join('; ')}`,
  ];

  for (const note of group.notes ?? []) {
    lines.push(`- Note: ${note}`);
  }

  lines.push('');
  return lines;
}

function usage() {
  return [
    'Usage: node tools/gke/generate-data-plane-commands.mjs <operator-inputs.yaml> --mode plan',
    '',
    'This lane refuses execute mode and emits command text only.',
  ].join('\n');
}

async function main() {
  const args = parseGenerateArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL data-plane command generation');
    for (const issue of args.errors) {
      console.error(`- ${issue}`);
    }
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  const inputPath = path.resolve(defaultRepoRoot, args.inputPath);
  let loaded;
  try {
    loaded = await loadOperatorInputFile(inputPath);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error('FAIL data-plane command generation');
    console.error(`- unable to read operator input YAML at ${inputPath}: ${cause}`);
    process.exitCode = 1;
    return;
  }

  const operatorValidation = validateOperatorInputs(loaded.parsed, {
    mode: 'plan',
    confirmProduction: false,
    confirmCloudMutation: false,
  });
  if (!operatorValidation.ok) {
    console.error('FAIL data-plane command generation');
    for (const issue of operatorValidation.issues) {
      console.error(`- operator input validation failed: ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(generateDataPlaneCommandPlan(operatorValidation));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
