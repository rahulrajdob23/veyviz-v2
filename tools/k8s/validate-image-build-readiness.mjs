#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectK8sImageInventory } from './validate-image-inventory.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');
const defaultPlanPath = path.join(defaultRepoRoot, 'docs', 'gke-image-build-push-plan.md');

const BLOCKER_SCAFFOLD_IMAGE =
  'image still uses scaffold tag; build and push immutable image before GKE use';
const BLOCKER_MISSING_SOURCE = 'missing source package or Dockerfile';
const BLOCKER_EXTERNAL_IMAGE =
  'no local build required; approve upstream image, mirror policy, and digest before GKE use';
const BLOCKER_TEST_ONLY = 'synthetic media proof image only; not a production application image';

export function classifyImageBuildReadiness(inventory) {
  return inventory.map((entry) => {
    const workload = `${entry.kind}/${entry.name}`;
    const sourcePath = sourcePathFor(entry);
    const base = {
      workload,
      kind: entry.kind,
      name: entry.name,
      manifestPath: entry.manifestPath,
      image: entry.image,
      sourcePath,
      packageName: entry.packageName,
      dockerfilePath: entry.dockerfilePath,
      buildCommand: entry.buildCommand,
      localSmokeFakeImage: entry.localSmokeFakeImage,
      realImageMissing: entry.realImageMissing,
    };

    if (isSyntheticProofImage(entry)) {
      return {
        ...base,
        category: 'test-only',
        canBuildNow: false,
        blocker: BLOCKER_TEST_ONLY,
      };
    }

    if (entry.packageName.startsWith('external: ')) {
      return {
        ...base,
        category: 'external',
        canBuildNow: false,
        blocker: BLOCKER_EXTERNAL_IMAGE,
      };
    }

    if (entry.dockerfilePath === 'missing' || entry.buildCommand === 'unknown') {
      return {
        ...base,
        category: 'blocked',
        canBuildNow: false,
        blocker: BLOCKER_MISSING_SOURCE,
      };
    }

    return {
      ...base,
      category: 'application',
      canBuildNow: true,
      blocker: entry.realImageMissing ? BLOCKER_SCAFFOLD_IMAGE : 'none',
    };
  });
}

export function summarizeBuildReadiness(readiness) {
  const summary = {
    workloadEntries: readiness.length,
    buildableNow: 0,
    blocked: 0,
    externalOrTestOnly: 0,
    uniqueBuildableImages: 0,
    uniqueBlockedImages: 0,
  };
  const uniqueBuildableImages = new Set();
  const uniqueBlockedImages = new Set();

  for (const entry of readiness) {
    if (entry.canBuildNow) {
      summary.buildableNow += 1;
      uniqueBuildableImages.add(imageBaseName(entry.image));
      continue;
    }

    if (entry.category === 'blocked') {
      summary.blocked += 1;
      uniqueBlockedImages.add(imageBaseName(entry.image));
      continue;
    }

    summary.externalOrTestOnly += 1;
  }

  summary.uniqueBuildableImages = uniqueBuildableImages.size;
  summary.uniqueBlockedImages = uniqueBlockedImages.size;
  return summary;
}

export function validateBuildReadinessDocument(markdown, readiness) {
  const issues = [];
  const rows = markdown.split(/\r?\n/).map(parseMarkdownRow).filter((cells) => cells.length > 0);

  for (const entry of readiness) {
    const expectedValues = [
      entry.workload,
      entry.manifestPath,
      entry.image,
      entry.sourcePath,
      entry.dockerfilePath,
      entry.buildCommand,
      entry.canBuildNow ? 'yes' : 'no',
      entry.blocker,
    ];

    const matched = rows.some((cells) => expectedValues.every((value) => cells.includes(value)));
    if (!matched) {
      issues.push(`missing complete readiness row for ${entry.workload} at ${entry.manifestPath}`);
    }
  }

  const requiredText = [
    'No images were built or pushed for this plan.',
    'No registry credentials are stored or referenced here.',
    '<ARTIFACT_REGISTRY_HOST>',
    'Do not change live deployment manifests in this lane.',
  ];
  for (const text of requiredText) {
    if (!markdown.includes(text)) {
      issues.push(`missing required guardrail text: ${text}`);
    }
  }

  return issues;
}

export function validatePlaceholderSafety(markdown) {
  const issues = [];
  const patterns = [
    {
      label: 'registry host',
      pattern: new RegExp(String.raw`\b[a-z][a-z0-9-]*-docker\.` + 'pkg' + String.raw`\.dev\b`, 'i'),
    },
    {
      label: 'credential or secret',
      pattern: new RegExp(['BEGIN', 'PRIVATE', 'KEY'].join(' '), 'i'),
    },
    {
      label: 'credential or secret',
      pattern: new RegExp(['client', 'secret'].join(String.raw`[_-]?`), 'i'),
    },
    {
      label: 'credential or secret',
      pattern: new RegExp(['service', 'account'].join(String.raw`[_-]`), 'i'),
    },
    {
      label: 'credential or secret',
      pattern: new RegExp(['pass', 'word'].join('') + String.raw`\s*[=:]`, 'i'),
    },
    {
      label: 'credential-bearing URI',
      pattern: new RegExp('mongodb:' + String.raw`//|postgres:` + String.raw`//|redis:` + String.raw`//`, 'i'),
    },
    {
      label: 'real project id',
      pattern: new RegExp(String.raw`\b` + ['veyviz', 'phase', '3'].join('-') + String.raw`\b`, 'i'),
    },
    {
      label: 'real project resource',
      pattern: new RegExp(String.raw`\bprojects/[a-z0-9][a-z0-9-]{4,}\b`, 'i'),
    },
  ];

  for (const { label, pattern } of patterns) {
    if (pattern.test(markdown)) {
      issues.push(`contains ${label}; use placeholders only`);
    }
  }

  return issues;
}

async function main() {
  const args = process.argv.slice(2);
  const jsonOutput = args.includes('--json');
  const planPathArg = args.find((arg) => arg !== '--json');
  const planPath = planPathArg ? path.resolve(process.cwd(), planPathArg) : defaultPlanPath;

  const inventory = await collectK8sImageInventory(defaultRepoRoot);
  const readiness = classifyImageBuildReadiness(inventory);
  const summary = summarizeBuildReadiness(readiness);

  if (jsonOutput) {
    console.log(JSON.stringify({ summary, readiness }, null, 2));
    return;
  }

  let markdown;
  try {
    markdown = await fs.readFile(planPath, 'utf8');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error(`FAIL image build readiness validation: unable to read ${planPath}: ${cause}`);
    process.exitCode = 1;
    return;
  }

  const issues = [
    ...validateBuildReadinessDocument(markdown, readiness),
    ...validatePlaceholderSafety(markdown),
  ];

  if (issues.length > 0) {
    console.error('FAIL image build readiness validation');
    for (const issue of issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    [
      'PASS image build readiness validation',
      `workload entries: ${summary.workloadEntries}`,
      `buildable now: ${summary.buildableNow} (${summary.uniqueBuildableImages} unique images)`,
      `blocked: ${summary.blocked} (${summary.uniqueBlockedImages} unique images)`,
      `external or test-only: ${summary.externalOrTestOnly}`,
    ].join('; '),
  );
}

function sourcePathFor(entry) {
  if (isSyntheticProofImage(entry)) {
    return 'test-only: ghcr.io/linuxserver/ffmpeg';
  }

  if (entry.dockerfilePath !== 'missing' && entry.dockerfilePath !== 'n/a') {
    return path.posix.dirname(entry.dockerfilePath);
  }

  return entry.packageName;
}

function isSyntheticProofImage(entry) {
  return (
    entry.image === 'ghcr.io/linuxserver/ffmpeg:7.1.1' &&
    entry.manifestPath.includes('deploy/k8s/overlays/media-proof/')
  );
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

function parseMarkdownRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
    return [];
  }

  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim().replace(/^`|`$/g, ''));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
