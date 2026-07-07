#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectK8sImageInventory } from '../k8s/validate-image-inventory.mjs';
import { classifyImageBuildReadiness } from '../k8s/validate-image-build-readiness.mjs';
import { loadOperatorInputFile, validateOperatorInputs } from './validate-operator-inputs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');
const REGISTRY_IMAGE_PREFIX = '<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>';
const GIT_SHA_PLACEHOLDER = '<GIT_SHA>';
const DIGEST_PLACEHOLDER = '<DIGEST>';
const ARTIFACT_DIR = 'artifacts/image-release/<timestamp>';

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
    args.errors.push('Lane 4 refuses --mode execute; this lane generates command text only');
  } else if (args.mode !== 'plan') {
    args.errors.push('mode must be plan for this lane');
  }

  return args;
}

export function collectPublishTargets(readiness) {
  const internalByName = new Map();
  const deferred = new Set();
  const externalByImage = new Map();

  for (const entry of readiness) {
    const imageName = imageBaseName(entry.image);
    if (entry.canBuildNow && entry.category === 'application') {
      if (!internalByName.has(imageName)) {
        internalByName.set(imageName, {
          name: imageName,
          dockerfilePath: entry.dockerfilePath,
          buildContext: buildContextFor(entry),
          packageBuild: entry.buildCommand,
          localTag: `veyviz-local/${imageName}:phase3-local-build`,
          registryTag: `${REGISTRY_IMAGE_PREFIX}/${imageName}:${GIT_SHA_PLACEHOLDER}`,
        });
      }
      continue;
    }

    if (entry.category === 'blocked') {
      deferred.add(imageName);
      continue;
    }

    if (entry.category === 'external') {
      externalByImage.set(entry.image, {
        sourceImage: entry.image,
        mirroredDigestRef: `${REGISTRY_IMAGE_PREFIX}/${externalMirrorName(entry.image)}@sha256:${DIGEST_PLACEHOLDER}`,
      });
    }
  }

  return {
    internalImages: [...internalByName.values()].sort((a, b) => a.name.localeCompare(b.name)),
    deferredImages: [...deferred].sort(),
    externalImages: [...externalByImage.values()].sort((a, b) => a.sourceImage.localeCompare(b.sourceImage)),
  };
}

export function generatePublishCommandPlan(targets) {
  const lines = [
    'PASS image publish command generation',
    `mode: plan; buildable internal images: ${targets.internalImages.length}; external mirror placeholders: ${targets.externalImages.length}; deferred images excluded: ${targets.deferredImages.length}`,
    '',
    '# Non-mutating Artifact Registry Publish Command Plan',
    '',
    'This output is command text only. Do not paste-run as a batch. Review and execute later only with approved operator inputs.',
    `Output directory convention: ${ARTIFACT_DIR}/`,
    '',
    '## Internal image command templates',
    '',
  ];

  for (const target of targets.internalImages) {
    lines.push(...internalImageSection(target));
  }

  lines.push('## External image mirror placeholders', '');
  for (const target of targets.externalImages) {
    lines.push(`- ${target.sourceImage} -> ${target.mirroredDigestRef}`);
  }

  lines.push(
    '',
    '## Guardrails',
    '',
    '- This generator did not run Docker, gcloud, cosign, scanners, kubectl, terraform, or registry commands.',
    '- Deferred external-ingest images are excluded from internal publish commands.',
    '- Real registry hosts, project IDs, credentials, service account emails, bucket names, DNS names, secret values, and digests remain outside Git.',
  );

  return lines.join('\n');
}

function internalImageSection(target) {
  const imageRef = target.registryTag;
  const artifactPrefix = `${ARTIFACT_DIR}/${target.name}`;
  return [
    `### ${target.name}`,
    '',
    'Package build:',
    commandLine(target.packageBuild),
    '',
    'Build:',
    `docker build -f ${target.dockerfilePath} -t ${imageRef} ${target.buildContext}`,
    '',
    'Tag local proof image:',
    `docker tag ${target.localTag} ${imageRef}`,
    '',
    'Push:',
    `docker push ${imageRef}`,
    '',
    'SBOM:',
    `syft ${imageRef} -o spdx-json > ${artifactPrefix}.sbom.spdx.json`,
    '',
    'Vulnerability scan:',
    `grype ${imageRef} --fail-on <SCANNER_SEVERITY_POLICY> > ${artifactPrefix}.vulnerability-scan.txt`,
    '',
    'Sign:',
    `cosign sign --key <COSIGN_KEY_REF> ${imageRef}`,
    '',
    'Provenance:',
    `cosign attest --predicate ${artifactPrefix}.provenance.json --type slsaprovenance ${imageRef}`,
    '',
    'digest capture:',
    `docker inspect --format "{{index .RepoDigests 0}}" ${imageRef} > ${artifactPrefix}.digest.txt`,
    '',
  ];
}

function commandLine(value) {
  if (!value || value === 'unknown' || value === 'n/a') {
    return 'not-applicable';
  }

  return value;
}

function buildContextFor(entry) {
  if (entry.image.startsWith('cloud-processor:') || entry.image.startsWith('live-transcoder:')) {
    return path.posix.dirname(entry.dockerfilePath);
  }

  return '.';
}

function imageBaseName(image) {
  const withoutDigest = image.replace(/@sha256:[a-f0-9]+$/i, '');
  const lastSlash = withoutDigest.lastIndexOf('/');
  const lastColon = withoutDigest.lastIndexOf(':');
  if (lastColon > lastSlash) {
    return withoutDigest.slice(0, lastColon);
  }

  return withoutDigest;
}

function externalMirrorName(image) {
  const withoutTag = imageBaseName(image);
  return withoutTag.slice(withoutTag.lastIndexOf('/') + 1);
}

function usage() {
  return [
    'Usage: node tools/gke/generate-image-publish-commands.mjs <operator-inputs.yaml> --mode plan',
    '',
    'This lane refuses execute mode and emits command text only.',
  ].join('\n');
}

async function main() {
  const args = parseGenerateArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL image publish command generation');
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
    console.error('FAIL image publish command generation');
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
    console.error('FAIL image publish command generation');
    for (const issue of operatorValidation.issues) {
      console.error(`- operator input validation failed: ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  const inventory = await collectK8sImageInventory(defaultRepoRoot);
  const readiness = classifyImageBuildReadiness(inventory);
  const targets = collectPublishTargets(readiness);
  console.log(generatePublishCommandPlan(targets));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
