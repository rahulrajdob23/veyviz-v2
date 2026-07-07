#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadOperatorInputFile, validateOperatorInputs } from './validate-operator-inputs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');

export const SERVICE_GROUPS = [
  {
    name: 'platform-core',
    workloads: ['web', 'api-gateway-core', 'topology-service', 'keycloak'],
    wifAccess: [
      'web session and OIDC secrets',
      'API internal token, JWT signing, and RTSP signing secrets',
      'topology Mongo, Redis, device CA, and service-client CA secrets',
      'Keycloak Cloud SQL client plus admin, DB, client, and optional SMTP secrets',
    ],
    secrets: [
      'web-nextauth-secret',
      'web-oidc-client-secret',
      'api-internal-service-token',
      'api-jwt-signing-private-key',
      'api-rtsp-publish-jwt-private-key',
      'topology-mongo-uri',
      'topology-redis-url',
      'topology-service-client-ca-private-key',
      'keycloak-admin-username',
      'keycloak-admin-password',
      'keycloak-db-username',
      'keycloak-db-password',
      'keycloak-smtp-password',
    ],
    notes: [
      'keycloak uses ExternalSecret-style sync because the container reads Kubernetes Secret refs',
    ],
  },
  {
    name: 'alerts',
    workloads: ['api-gateway-alerts', 'alerts-service'],
    wifAccess: [
      'API alerts internal token, metrics token, JWT signing key, and websocket ticket secret',
      'alerts Mongo, Redis, notification secrets, and alert object-prefix access',
    ],
    secrets: [
      'api-alerts-internal-service-token',
      'api-alerts-metrics-internal-token',
      'api-alerts-jwt-signing-private-key',
      'api-alerts-ws-ticket-secret',
      'alerts-internal-service-token',
      'alerts-mongo-uri',
      'alerts-redis-url',
      'alerts-twilio-auth-token',
      'alerts-smtp-password',
    ],
    notes: ['alerts GCS access is via WIF, not an application secret value'],
  },
  {
    name: 'external-ingest',
    workloads: ['ingest-bootstrap', 'ingest-api'],
    wifAccess: [
      'bootstrap token signing key and service-client CA bundle',
      'webhook signing key, internal ingest token, and service-client CA bundle',
    ],
    secrets: [
      'external-ingest-bootstrap-token-signing-key',
      'external-ingest-webhook-signing-key',
      'external-ingest-internal-token',
      'external-ingest-service-client-ca-bundle',
      'external-ingest-mtls-edge-trust-bundle',
    ],
    notes: ['machine auth stays separate from browser auth and uses service-client mTLS posture'],
  },
  {
    name: 'watchlist',
    workloads: ['watchlist-service'],
    wifAccess: [
      'watchlist internal token, Mongo URI, Redis URL, and watchlist object-prefix access',
    ],
    secrets: ['watchlist-internal-service-token', 'watchlist-mongo-uri', 'watchlist-redis-url'],
    notes: ['Redis is cache/change-stream only; MongoDB and GCS remain durable authorities'],
  },
  {
    name: 'analytics/LNPR',
    workloads: ['analytics-service'],
    wifAccess: ['analytics and LNPR internal token, Mongo URI, and Redis URL only'],
    secrets: ['analytics-internal-service-token', 'analytics-mongo-uri', 'analytics-redis-url'],
    notes: ['LNPR Redis compatibility remains bounded and non-authoritative'],
  },
  {
    name: 'recordings',
    workloads: ['recordings-service'],
    wifAccess: [
      'recordings internal token, Mongo URI, and recordings object-prefix read/write/sign access',
    ],
    secrets: ['recordings-internal-service-token', 'recordings-mongo-uri'],
    notes: ['recording object access is via WIF-scoped GCS permissions'],
  },
  {
    name: 'forensics',
    workloads: ['forensics-service'],
    wifAccess: [
      'Cloud SQL client, forensics DB credentials, JWT secrets, and optional processor bearer token',
    ],
    secrets: [
      'forensics-db-password',
      'forensics-db-ca-cert',
      'forensics-service-jwt-secret',
      'forensics-service-jwt-secrets',
      'forensics-processor-bearer-token',
    ],
    notes: ['forensics has no Redis durable-state binding in this command plan'],
  },
  {
    name: 'reports',
    workloads: ['reports-service'],
    wifAccess: [
      'reports internal token, Mongo URI, SMTP credentials, optional LLM API key, and reports object-prefix access',
    ],
    secrets: [
      'reports-internal-service-token',
      'reports-mongo-uri',
      'reports-smtp-user',
      'reports-smtp-pass',
      'reports-summary-llm-api-key',
    ],
    notes: [
      'reports remains singleton until distributed locking or idempotent job execution exists',
    ],
  },
  {
    name: 'live-video/media',
    workloads: [
      'signaling',
      'mqtt-bridge',
      'vernemq',
      'mediamtx',
      'turn',
      'live-transcoder',
      'cloud-processor',
    ],
    wifAccess: [
      'MQTT, TURN, TLS, WebRTC, internal token, ticket, and optional processor credentials',
      'no raw RTSP, raw MQTT, or TURN exposure through public HTTPS Gateway',
    ],
    secrets: [
      'live-video-internal-service-token',
      'live-video-ws-ticket-secret',
      'live-video-mqtt-password',
      'live-video-device-ca-cert',
      'live-video-mqtt-client-cert',
      'live-video-mqtt-client-key',
      'live-video-mqtt-server-cert',
      'live-video-mqtt-server-key',
      'live-video-mediamtx-webrtc-cert',
      'live-video-mediamtx-webrtc-key',
      'live-video-turn-static-auth-secret',
      'live-video-turn-pass',
      'live-video-turn-tls-cert',
      'live-video-turn-tls-key',
      'live-video-internal-http-ca-cert',
      'live-video-processor-ai-bearer-token',
    ],
    notes: [
      'media credentials remain private and are delivered by Secret Manager CSI or approved sync only',
    ],
  },
  {
    name: 'redis-publisher',
    workloads: ['redis-publisher-bridge', 'redis-publisher-gateway'],
    wifAccess: [
      'bridge reads runtime registry data from topology and needs topology Redis URL plus API internal token',
      'gateway reads Redis publisher gateway admin password for the internal Redis endpoint',
      'Redis publisher gateway URL is consumed by the bridge after approved activation',
    ],
    secrets: [
      'redis-publisher-gateway-admin-password',
      'redis-publisher-gateway-url',
      'redis-publisher-acl-fragment',
      'topology-redis-url',
      'api-internal-service-token',
    ],
    notes: [
      'runtime registry mode is the production path; static ACL fragment is fallback-only',
      'gateway admin password and gateway URL Secret Manager versions are activation blockers until operator-provided values exist',
      'runtime is enabled later by Helm only after check:redis-publisher-activation-preflight is clean',
    ],
  },
  {
    name: 'runtime-config-controller',
    workloads: ['runtime-config-controller'],
    wifAccess: [
      'kubernetes-rbac-only by default; Secret Manager access only if unavoidable and separately approved',
    ],
    secrets: [],
    notes: ['no default Secret Manager secret creation is planned for runtime-config-controller'],
    skipped: true,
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
    args.errors.push(
      'Lane 6 refuses --mode execute; this lane generates WIF and Secret Manager command text only',
    );
  } else if (args.mode !== 'plan') {
    args.errors.push('mode must be plan for this lane');
  }

  return args;
}

export function generateWifSecretManagerCommandPlan(operatorValidation) {
  const workloadCount = SERVICE_GROUPS.reduce((sum, group) => sum + group.workloads.length, 0);
  const secretCount = SERVICE_GROUPS.reduce((sum, group) => sum + group.secrets.length, 0);
  const checked = [
    'operator input validation',
    'Kubernetes ServiceAccount to Google ServiceAccount mapping',
    'Workload Identity IAM binding command templates',
    'Secret Manager secret creation placeholder commands',
    'Secret Manager IAM access placeholder commands',
    'External Secrets and SecretProviderClass prerequisite checks',
    `per-service inventory for ${SERVICE_GROUPS.length} service groups`,
    `workload inventory for ${workloadCount} Kubernetes service accounts`,
    `secret inventory for ${secretCount} placeholder secret names`,
    'forbidden service-account JSON key guardrail',
  ];
  const skipped = [
    'runtime-config-controller Secret Manager secret creation skipped unless cloud secret access becomes unavoidable',
  ];

  return [
    'PASS WIF Secret Manager command generation',
    `mode: plan; checked: ${operatorValidation.checked.length + checked.length}; skipped: ${operatorValidation.skipped.length + skipped.length}; blocked: 0`,
    '',
    '# Non-mutating WIF and Secret Manager Command Plan',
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
    '## Cloud access via WIF',
    '',
    '- Workloads use Kubernetes ServiceAccounts mapped to operator-owned Google ServiceAccounts.',
    '- Workload Identity IAM binding grants `roles/iam.workloadIdentityUser` to the KSA member only.',
    '- Cloud SQL, GCS, and Secret Manager permissions are separate least-privilege grants, not a shared project role.',
    '- The node service account is not application identity.',
    '',
    '## Actual app secrets via Secret Manager',
    '',
    '- Secret values live in Google Secret Manager or an approved upstream secret system.',
    '- Git carries placeholder secret names, delivery intent, and resource templates only.',
    '- CSI file mounts are preferred; External Secrets sync is allowed only for workloads that require env or Kubernetes Secret refs.',
    '- Generated Kubernetes Secrets must be excluded from Velero backups and labeled as sourced from Google Secret Manager.',
    '',
    '## Forbidden service-account JSON keys',
    '',
    '- service-account JSON keys are forbidden for application pods.',
    '- GOOGLE_APPLICATION_CREDENTIALS JSON files are forbidden for workload identity.',
    '- Private keys, credential-bearing URIs, and literal secret values must not be committed, printed, or stored in ConfigMaps.',
    '',
    '## Kubernetes ServiceAccount to Google ServiceAccount mapping',
    '',
    '```powershell',
    'kubectl annotate serviceaccount "<KSA_NAME>" `',
    '  --namespace "<K8S_NAMESPACE>" `',
    '  "iam.gke.io/gcp-service-account=<GSA_EMAIL>" `',
    '  --overwrite',
    '```',
    '',
    '## Workload Identity IAM binding command templates',
    '',
    '```powershell',
    'gcloud iam service-accounts add-iam-policy-binding "<GSA_EMAIL>" `',
    '  --project "<GCP_PROJECT_ID>" `',
    '  --role "roles/iam.workloadIdentityUser" `',
    '  --member "serviceAccount:<GCP_PROJECT_ID>.svc.id.goog[<K8S_NAMESPACE>/<KSA_NAME>]"',
    '',
    'gcloud projects add-iam-policy-binding "<GCP_PROJECT_ID>" `',
    '  --role "<LEAST_PRIVILEGE_RESOURCE_ROLE>" `',
    '  --member "serviceAccount:<GSA_EMAIL>" `',
    '  --condition "<OPTIONAL_RESOURCE_CONDITION>"',
    '```',
    '',
    '## Secret Manager secret creation placeholder commands',
    '',
    '```powershell',
    'gcloud secrets create "<SECRET_NAME>" `',
    '  --project "<GCP_PROJECT_ID>" `',
    '  --replication-policy "automatic" `',
    '  --labels "env=<ENVIRONMENT_NAME>,cell=<CELL_OR_TIER>,owner=<WORKLOAD_NAME>"',
    '```',
    '',
    'Secret versions are intentionally omitted. Secret values must be added from a private operator shell or approved secret system only.',
    '',
    '## Secret Manager IAM access placeholder commands',
    '',
    '```powershell',
    'gcloud secrets add-iam-policy-binding "<SECRET_NAME>" `',
    '  --project "<GCP_PROJECT_ID>" `',
    '  --role "roles/secretmanager.secretAccessor" `',
    '  --member "serviceAccount:<GSA_EMAIL>"',
    '```',
    '',
    '## External Secrets and SecretProviderClass prerequisite checks',
    '',
    '```powershell',
    'kubectl get crd secretproviderclasses.secrets-store.csi.x-k8s.io',
    'kubectl get crd externalsecrets.external-secrets.io',
    'kubectl kustomize deploy/k8s/base/security/secret-delivery',
    'kubectl kustomize deploy/k8s/base/security/workload-identity',
    'kubectl kustomize deploy/k8s/base/platform-core',
    'kubectl kustomize deploy/k8s/base/alerts',
    'kubectl kustomize deploy/k8s/base/external-ingest',
    'kubectl kustomize deploy/k8s/base/watchlist',
    'kubectl kustomize deploy/k8s/base/analytics',
    'kubectl kustomize deploy/k8s/base/recordings',
    'kubectl kustomize deploy/k8s/base/forensics',
    'kubectl kustomize deploy/k8s/base/reports',
    'kubectl kustomize deploy/k8s/base/live-video',
    'kubectl kustomize deploy/k8s/base/runtime-config-controller',
    '```',
    '',
    '## Per-service secret inventory',
    '',
    ...SERVICE_GROUPS.flatMap(serviceGroupSection),
    '## Guardrails',
    '',
    '- This generator did not run gcloud, kubectl, Docker, cosign, terraform, registry, DNS, IAM, Secret Manager, database, bucket, or cloud API commands.',
    '- All command snippets above are inert text and retain operator-owned placeholders.',
    '- No real project IDs, service-account emails, Secret Manager resource IDs, DNS names, bucket names, credential values, private keys, or secret values belong in Git.',
    '- This lane does not modify Kubernetes manifests with real values.',
  ].join('\n');
}

function serviceGroupSection(group) {
  const lines = [
    `### ${group.name}`,
    '',
    `- Workloads: ${group.workloads.join(', ')}`,
    `- KSA to GSA mapping: ${group.workloads.map((workload) => `${workload} -> <GSA_EMAIL>`).join('; ')}`,
    `- WIF access intent: ${group.wifAccess.join('; ')}`,
  ];

  if (group.secrets.length > 0) {
    lines.push(`- Secret Manager names: ${group.secrets.join(', ')}`);
  } else {
    lines.push('- Secret Manager names: none by default');
  }

  for (const note of group.notes) {
    lines.push(`- Note: ${note}`);
  }

  lines.push('');
  return lines;
}

function usage() {
  return [
    'Usage: node tools/gke/generate-wif-secret-manager-commands.mjs <operator-inputs.yaml> --mode plan',
    '',
    'This lane refuses execute mode and emits command text only.',
  ].join('\n');
}

async function main() {
  const args = parseGenerateArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL WIF Secret Manager command generation');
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
    console.error('FAIL WIF Secret Manager command generation');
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
    console.error('FAIL WIF Secret Manager command generation');
    for (const issue of operatorValidation.issues) {
      console.error(`- operator input validation failed: ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(generateWifSecretManagerCommandPlan(operatorValidation));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
