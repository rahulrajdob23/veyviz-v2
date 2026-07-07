#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectK8sImageInventory } from './validate-image-inventory.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');
const defaultPolicyPath = path.join(defaultRepoRoot, 'docs', 'gke-external-image-approval-and-mirroring.md');

const POLICY_COLUMN_KEYS = [
  'image',
  'classification',
  'sourceRegistry',
  'owner',
  'approvalStatus',
  'scanRequirement',
  'mirrorRequirement',
  'digestPinRequirement',
  'licenseSecurityReviewStatus',
  'allowedUsageScope',
  'remainingBlocker',
];

export function collectExternalImagePolicyTargets(inventory) {
  const targets = new Map();

  for (const entry of inventory) {
    const classification = classifyPolicyTarget(entry);
    if (!classification) {
      continue;
    }

    if (!targets.has(entry.image)) {
      targets.set(entry.image, {
        image: entry.image,
        imageBaseName: imageBaseName(entry.image),
        classification,
        sourceRegistry: sourceRegistryFor(entry.image),
        workloads: [],
      });
    }

    targets.get(entry.image).workloads.push({
      workload: `${entry.kind}/${entry.name}`,
      manifestPath: entry.manifestPath,
    });
  }

  return [...targets.values()];
}

export function validateExternalImagePolicyDocument(markdown, targets) {
  const issues = [];
  const rows = parsePolicyRows(markdown);

  for (const target of targets) {
    const row = rows.find((candidate) => candidate.image === target.image);
    if (!row) {
      issues.push(`missing external image policy row for ${target.image}`);
      continue;
    }

    if (row.classification !== target.classification) {
      issues.push(
        `${target.image} classification must be ${target.classification}, found ${emptyLabel(row.classification)}`,
      );
    }

    if (isBlank(row.sourceRegistry)) {
      issues.push(`${target.image} lacks source registry`);
    }

    if (target.classification === 'production') {
      issues.push(...validateProductionPolicyRow(target, row));
      continue;
    }

    issues.push(...validateTestOnlyPolicyRow(target, row));
  }

  return issues;
}

export function validatePlaceholderSafety(markdown) {
  const issues = [];
  const patterns = [
    {
      label: 'private registry host',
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
      pattern: new RegExp(['service', 'account'].join(String.raw`[_-]`) + String.raw`.*\bkey\b`, 'i'),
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
  const policyPathArg = args.find((arg) => arg !== '--json');
  const policyPath = policyPathArg ? path.resolve(process.cwd(), policyPathArg) : defaultPolicyPath;

  const inventory = await collectK8sImageInventory(defaultRepoRoot);
  const targets = collectExternalImagePolicyTargets(inventory);

  if (jsonOutput) {
    console.log(JSON.stringify({ summary: summarizeTargets(targets), targets }, null, 2));
    return;
  }

  let markdown;
  try {
    markdown = await fs.readFile(policyPath, 'utf8');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error(`FAIL external image policy validation: unable to read ${policyPath}: ${cause}`);
    process.exitCode = 1;
    return;
  }

  const issues = [
    ...validateExternalImagePolicyDocument(markdown, targets),
    ...validatePlaceholderSafety(markdown),
  ];

  if (issues.length > 0) {
    console.error('FAIL external image policy validation');
    for (const issue of issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  const summary = summarizeTargets(targets);
  console.log(
    [
      'PASS external image policy validation',
      `production external images: ${summary.production}`,
      `test-only images: ${summary.testOnly}`,
      `policy targets: ${summary.total}`,
    ].join('; '),
  );
}

function validateProductionPolicyRow(target, row) {
  const issues = [];

  for (const key of [
    'owner',
    'approvalStatus',
    'scanRequirement',
    'mirrorRequirement',
    'digestPinRequirement',
    'licenseSecurityReviewStatus',
    'allowedUsageScope',
  ]) {
    if (isBlank(row[key])) {
      issues.push(`${target.image} lacks ${labelForKey(key)}`);
    }
  }

  if (!containsRequired(row.scanRequirement)) {
    issues.push(`${target.image} scan requirement must state required scanning`);
  }

  if (!containsRequired(row.mirrorRequirement) || !row.mirrorRequirement.includes('<ARTIFACT_REGISTRY_HOST>')) {
    issues.push(`${target.image} mirror requirement must state required placeholder-safe mirroring`);
  }

  if (!containsRequired(row.digestPinRequirement) || !/@sha256:<DIGEST>|sha256:<DIGEST>/i.test(row.digestPinRequirement)) {
    issues.push(`${target.image} digest pin requirement must require sha256 digest pinning`);
  }

  if (/unrestricted|any workload/i.test(row.allowedUsageScope)) {
    issues.push(`${target.image} allowed usage scope must not be unrestricted`);
  }

  return issues;
}

function validateTestOnlyPolicyRow(target, row) {
  const issues = [];

  if (row.classification !== 'test-only') {
    issues.push(`${target.image} must be explicitly classified test-only`);
  }

  if (!/test-only/i.test(row.allowedUsageScope) || !/media-proof|synthetic/i.test(row.allowedUsageScope)) {
    issues.push(`${target.image} test-only image must be scoped to test-only media proof usage`);
  }

  if (/production workload|platform-core|live-video private media plane/i.test(row.allowedUsageScope)) {
    issues.push(`${target.image} test-only image must not be allowed as a production workload image`);
  }

  return issues;
}

function classifyPolicyTarget(entry) {
  if (isSyntheticProofImage(entry)) {
    return 'test-only';
  }

  if (entry.packageName?.startsWith('external: ')) {
    return 'production';
  }

  return null;
}

function isSyntheticProofImage(entry) {
  return (
    entry.image === 'ghcr.io/linuxserver/ffmpeg:7.1.1' &&
    entry.manifestPath.includes('deploy/k8s/overlays/media-proof/')
  );
}

function summarizeTargets(targets) {
  return {
    total: targets.length,
    production: targets.filter((target) => target.classification === 'production').length,
    testOnly: targets.filter((target) => target.classification === 'test-only').length,
  };
}

function parsePolicyRows(markdown) {
  const rows = [];
  let inPolicyTable = false;

  for (const cells of markdown.split(/\r?\n/).map(parseMarkdownRow)) {
    if (cells.length === 0) {
      continue;
    }

    if (cells[0].toLowerCase() === 'image' && cells[1]?.toLowerCase() === 'classification') {
      inPolicyTable = true;
      continue;
    }

    if (!inPolicyTable) {
      continue;
    }

    if (cells.every((cell) => /^-+$/.test(cell))) {
      continue;
    }

    if (cells.length < POLICY_COLUMN_KEYS.length) {
      continue;
    }

    rows.push(Object.fromEntries(POLICY_COLUMN_KEYS.map((key, index) => [key, cells[index]])));
  }

  return rows;
}

function parseMarkdownRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
    return [];
  }

  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => normalizeCell(cell));
}

function normalizeCell(value) {
  return value.trim().replace(/^`|`$/g, '');
}

function sourceRegistryFor(image) {
  const firstSegment = image.split('/')[0];
  if (!image.includes('/')) {
    return 'docker.io';
  }

  if (firstSegment.includes('.') || firstSegment.includes(':') || firstSegment === 'localhost') {
    return firstSegment;
  }

  return 'docker.io';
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

function isBlank(value) {
  return !value || /^(n\/a|tbd|unknown|pending)$/i.test(value.trim());
}

function emptyLabel(value) {
  return isBlank(value) ? '<blank>' : value;
}

function labelForKey(key) {
  return key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
}

function containsRequired(value) {
  return /\brequired\b/i.test(value ?? '');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
