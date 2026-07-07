#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadOperatorInputFile, validateOperatorInputs } from './validate-operator-inputs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');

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
    args.errors.push('Lane 5 refuses --mode execute; this lane generates GKE bootstrap command text only');
  } else if (args.mode !== 'plan') {
    args.errors.push('mode must be plan for this lane');
  }

  return args;
}

export function generateGkeBootstrapCommandPlan(operatorValidation) {
  const checked = [
    'operator input validation',
    'Artifact Registry prerequisite checks',
    'GKE Standard regional cluster creation',
    'apps-shared node pool',
    'media-edge node pool',
    'kubectl context setup',
    'namespace and foundation render validation',
    'Secret Manager and WIF prerequisite placeholders',
    'cert-manager and ingress prerequisite placeholders',
    'Velero prerequisite placeholders',
  ];
  const skipped = [
    'batch-optional node pool creation remains optional until an operator approves batch capacity',
  ];

  const lines = [
    'PASS GKE bootstrap command generation',
    `mode: plan; checked: ${operatorValidation.checked.length + checked.length}; skipped: ${operatorValidation.skipped.length + skipped.length}; blocked: 0`,
    '',
    '# Non-mutating GKE Bootstrap Command Plan',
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
    '## Placeholder environment values',
    '',
    '```powershell',
    '$env:GCP_PROJECT_ID = "<GCP_PROJECT_ID>"',
    '$env:GCP_REGION = "<GCP_REGION>"',
    '$env:GCP_ZONE_A = "<GCP_ZONE_A>"',
    '$env:GCP_ZONE_B = "<GCP_ZONE_B>"',
    '$env:GCP_ZONE_C = "<GCP_ZONE_C>"',
    '$env:GKE_CLUSTER_NAME = "<GKE_CLUSTER_NAME>"',
    '$env:VPC_NAME = "<VPC_NAME>"',
    '$env:SUBNET_NAME = "<SUBNET_NAME>"',
    '$env:POD_RANGE_NAME = "<POD_RANGE_NAME>"',
    '$env:SERVICE_RANGE_NAME = "<SERVICE_RANGE_NAME>"',
    '```',
    '',
    '## Artifact Registry prerequisite checks',
    '',
    '```powershell',
    'gcloud services list --enabled --project $env:GCP_PROJECT_ID --filter "name:artifactregistry.googleapis.com"',
    'gcloud artifacts repositories describe "<ARTIFACT_REGISTRY_REPOSITORY>" --location "<ARTIFACT_REGISTRY_LOCATION>" --project $env:GCP_PROJECT_ID',
    '```',
    '',
    '## GKE Standard regional cluster creation',
    '',
    '```powershell',
    'gcloud container clusters create $env:GKE_CLUSTER_NAME `',
    '  --project $env:GCP_PROJECT_ID `',
    '  --region $env:GCP_REGION `',
    '  --release-channel regular `',
    '  --enable-ip-alias `',
    '  --enable-private-nodes `',
    '  --enable-master-authorized-networks `',
    '  --master-authorized-networks "<AUTHORIZED_NETWORKS_CIDR>" `',
    '  --master-ipv4-cidr "<CONTROL_PLANE_CIDR>" `',
    '  --network $env:VPC_NAME `',
    '  --subnetwork $env:SUBNET_NAME `',
    '  --cluster-secondary-range-name $env:POD_RANGE_NAME `',
    '  --services-secondary-range-name $env:SERVICE_RANGE_NAME `',
    '  --workload-pool "$env:GCP_PROJECT_ID.svc.id.goog" `',
    '  --node-locations "$env:GCP_ZONE_A,$env:GCP_ZONE_B,$env:GCP_ZONE_C" `',
    '  --num-nodes 1',
    '```',
    '',
    '## Node pool command plan',
    '',
    '### apps-shared',
    '',
    '```powershell',
    'gcloud container node-pools create apps-shared `',
    '  --cluster $env:GKE_CLUSTER_NAME `',
    '  --region $env:GCP_REGION `',
    '  --project $env:GCP_PROJECT_ID `',
    '  --machine-type "<APPS_SHARED_MACHINE_TYPE>" `',
    '  --num-nodes "<APPS_SHARED_NODES_PER_ZONE>" `',
    '  --node-labels "veyviz.com/node-pool=apps-shared"',
    '```',
    '',
    '### media-edge',
    '',
    '```powershell',
    'gcloud container node-pools create media-edge `',
    '  --cluster $env:GKE_CLUSTER_NAME `',
    '  --region $env:GCP_REGION `',
    '  --project $env:GCP_PROJECT_ID `',
    '  --machine-type "<MEDIA_EDGE_MACHINE_TYPE>" `',
    '  --num-nodes "<MEDIA_EDGE_NODES_PER_ZONE>" `',
    '  --node-labels "veyviz.com/node-pool=media-edge" `',
    '  --node-taints "veyviz.com/media-edge=true:NoSchedule"',
    '```',
    '',
    '### batch-optional',
    '',
    '```powershell',
    'gcloud container node-pools create batch-optional `',
    '  --cluster $env:GKE_CLUSTER_NAME `',
    '  --region $env:GCP_REGION `',
    '  --project $env:GCP_PROJECT_ID `',
    '  --machine-type "<BATCH_OPTIONAL_MACHINE_TYPE>" `',
    '  --num-nodes "<BATCH_OPTIONAL_NODES_PER_ZONE>" `',
    '  --node-labels "veyviz.com/node-pool=batch-optional" `',
    '  --node-taints "veyviz.com/batch=true:NoSchedule"',
    '```',
    '',
    '## kubectl context setup',
    '',
    '```powershell',
    'gcloud container clusters get-credentials $env:GKE_CLUSTER_NAME --region $env:GCP_REGION --project $env:GCP_PROJECT_ID',
    'kubectl config current-context',
    'kubectl cluster-info',
    'kubectl get nodes -L veyviz.com/node-pool',
    '```',
    '',
    '## namespace and foundation render validation',
    '',
    '```powershell',
    'node tools/k8s/validate-all-kustomize.mjs',
    'kubectl kustomize deploy/k8s/base/foundation/namespaces',
    'kubectl kustomize deploy/k8s/base/foundation/metadata',
    'kubectl kustomize deploy/k8s/overlays/env/dev',
    'kubectl kustomize deploy/k8s/overlays/platform-core/env/dev',
    '```',
    '',
    '## Secret Manager and WIF prerequisite placeholders',
    '',
    '```powershell',
    'gcloud iam service-accounts describe "<GSA_EMAIL>" --project $env:GCP_PROJECT_ID',
    'gcloud secrets describe "<SECRET_NAME>" --project $env:GCP_PROJECT_ID',
    'gcloud container clusters describe $env:GKE_CLUSTER_NAME --region $env:GCP_REGION --project $env:GCP_PROJECT_ID --format "value(workloadIdentityConfig.workloadPool)"',
    '```',
    '',
    '## cert-manager and ingress prerequisite placeholders',
    '',
    '```powershell',
    'kubectl kustomize deploy/k8s/base/foundation/cert-manager',
    'kubectl kustomize deploy/k8s/base/ingress/public-https',
    'kubectl kustomize deploy/k8s/base/ingress/private-machine-media',
    'kubectl kustomize deploy/k8s/base/security',
    '```',
    '',
    '## Velero prerequisite placeholders',
    '',
    '```powershell',
    'gcloud storage buckets describe "gs://<GCS_VELERO_BUCKET>" --project $env:GCP_PROJECT_ID',
    'kubectl kustomize deploy/k8s/base/backup',
    'kubectl kustomize deploy/k8s/base/foundation/velero',
    '```',
    '',
    '## Guardrails',
    '',
    '- This generator did not run gcloud, kubectl, Docker, cosign, terraform, registry, DNS, IAM, Secret Manager, database, bucket, or cloud API commands.',
    '- All commands above are inert text and retain operator-owned placeholders.',
    '- Real project IDs, regions, registry hosts, DNS names, service-account emails, bucket names, secret values, private keys, and credentials must remain outside Git.',
  ];

  return lines.join('\n');
}

function usage() {
  return [
    'Usage: node tools/gke/generate-gke-bootstrap-commands.mjs <operator-inputs.yaml> --mode plan',
    '',
    'This lane refuses execute mode and emits command text only.',
  ].join('\n');
}

async function main() {
  const args = parseGenerateArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL GKE bootstrap command generation');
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
    console.error('FAIL GKE bootstrap command generation');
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
    console.error('FAIL GKE bootstrap command generation');
    for (const issue of operatorValidation.issues) {
      console.error(`- operator input validation failed: ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(generateGkeBootstrapCommandPlan(operatorValidation));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
