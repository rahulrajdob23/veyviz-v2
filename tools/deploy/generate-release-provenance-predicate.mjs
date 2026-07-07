#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    args.set(key, argv[i + 1]);
    i += 1;
  }
  return args;
}

function git(args, fallback = '') {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    return fallback;
  }
}

export function parseImageDigestRef(imageRef) {
  const match = /^(?<name>.+)@sha256:(?<sha256>[a-f0-9]{64})$/iu.exec(imageRef ?? '');
  if (!match?.groups) {
    throw new Error('image ref must be immutable: image@sha256:<64 hex chars>');
  }
  return {
    name: match.groups.name,
    sha256: match.groups.sha256.toLowerCase(),
  };
}

export function buildReleaseProvenancePredicate({
  imageRef,
  project,
  region,
  commitSha,
  branch,
  remoteUrl,
  buildId,
  triggerId,
  generatedAt,
}) {
  const image = parseImageDigestRef(imageRef);
  const repoUri = remoteUrl || 'unknown';
  const sourceRevision = commitSha || 'unknown';
  const sourceBranch = branch || 'unknown';

  return {
    builder: {
      id: `https://cloudbuild.googleapis.com/projects/${project}/locations/${region}`,
    },
    buildType: 'https://cloudbuild.googleapis.com/CloudBuild/v1',
    invocation: {
      configSource: {
        uri: repoUri,
        digest: {
          gitCommit: sourceRevision,
        },
        entryPoint: 'cloudbuild.sign-image.yaml',
      },
      parameters: {
        imageRef,
        signingMode: 'GCP_KMS_COSIGN',
      },
      environment: {
        project,
        region,
        sourceBranch,
        sourceRevision,
      },
    },
    metadata: {
      buildInvocationId: buildId || 'local-source-validation',
      buildStartedOn: generatedAt,
      completeness: {
        parameters: true,
        environment: true,
        materials: true,
      },
      reproducible: false,
    },
    materials: [
      {
        uri: repoUri,
        digest: {
          gitCommit: sourceRevision,
        },
      },
      {
        uri: image.name,
        digest: {
          sha256: image.sha256,
        },
      },
    ],
    veyvizRelease: {
      imageRef,
      signingMode: 'GCP_KMS_COSIGN',
      codexOidcRequired: false,
      keycloakUsedForImageSigning: false,
      cloudBuildTriggerId: triggerId || null,
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const imageRef = args.get('--image-ref') ?? process.env.IMAGE_REF;
  const out = args.get('--out') ?? 'artifacts/release/provenance.json';
  const project = args.get('--project') ?? process.env.PROJECT_ID ?? 'vevyiz-tenants';
  const region =
    args.get('--region') ?? process.env.LOCATION ?? process.env.REGION ?? 'asia-south1';
  const generatedAt = new Date().toISOString();

  const predicate = buildReleaseProvenancePredicate({
    imageRef,
    project,
    region,
    commitSha: process.env.COMMIT_SHA ?? git(['rev-parse', 'HEAD']),
    branch: process.env.BRANCH_NAME ?? git(['rev-parse', '--abbrev-ref', 'HEAD']),
    remoteUrl: git(['config', '--get', 'remote.origin.url'], 'unknown'),
    buildId: process.env.BUILD_ID,
    triggerId: process.env.TRIGGER_ID,
    generatedAt,
  });

  const outputPath = path.resolve(repoRoot, out);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(predicate, null, 2)}\n`);
  console.log(`Release provenance predicate generated: ${path.relative(repoRoot, outputPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
