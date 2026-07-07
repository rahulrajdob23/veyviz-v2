#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectK8sImageInventory } from './validate-image-inventory.mjs';
import { classifyImageBuildReadiness } from './validate-image-build-readiness.mjs';
import {
  collectExternalImagePolicyTargets,
  validateExternalImagePolicyDocument,
} from './validate-external-image-policy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');
const defaultPlanPath = path.join(defaultRepoRoot, 'docs', 'gke-image-release-and-digest-pinning.md');
const defaultDigestPath = path.join(
  defaultRepoRoot,
  'deploy',
  'k8s',
  'image-digests',
  'phase3-placeholder-digests.yaml',
);
const defaultExternalPolicyPath = path.join(
  defaultRepoRoot,
  'docs',
  'gke-external-image-approval-and-mirroring.md',
);

const RELEASE_COLUMN_KEYS = ['image', 'classification', 'build', 'sbom', 'scan', 'signing', 'digestPin'];
const INVALID_DIGEST_PLACEHOLDER = '<INVALID_SHA256_DIGEST_PENDING>';

export function collectImageReleaseTargets(readiness) {
  const buildableInternalImages = new Set();
  const deferredImages = new Set();
  const externalImages = new Set();
  const testOnlyImages = new Set();

  for (const entry of readiness) {
    const imageName = imageBaseName(entry.image);
    if (entry.canBuildNow && entry.category === 'application') {
      buildableInternalImages.add(imageName);
      continue;
    }

    if (entry.category === 'blocked') {
      deferredImages.add(imageName);
      continue;
    }

    if (entry.category === 'external') {
      externalImages.add(entry.image);
      continue;
    }

    if (entry.category === 'test-only') {
      testOnlyImages.add(entry.image);
    }
  }

  return {
    buildableInternalImages: [...buildableInternalImages].sort(),
    deferredImages: [...deferredImages].sort(),
    externalImages: [...externalImages].sort(),
    testOnlyImages: [...testOnlyImages].sort(),
  };
}

export function validateImageReleasePolicyDocument(markdown, targets) {
  const issues = [];
  const rows = parseReleaseRows(markdown);

  const requiredText = [
    'No images are pushed by this lane.',
    '<ARTIFACT_REGISTRY_HOST>',
    '<ARTIFACT_REPOSITORY>',
    'Do not change live workload manifests to real images in this lane.',
    'SBOM',
    'provenance',
    'signing',
    'immutable digest',
  ];

  for (const text of requiredText) {
    if (!markdown.includes(text)) {
      issues.push(`missing required release-plan guardrail text: ${text}`);
    }
  }

  for (const image of targets.buildableInternalImages) {
    const row = rows.find((candidate) => candidate.image === image);
    if (!row) {
      issues.push(`missing release policy row for buildable internal image ${image}`);
      continue;
    }

    if (row.classification !== 'buildable-internal') {
      issues.push(`${image} classification must be buildable-internal`);
    }

    for (const key of ['build', 'sbom', 'scan', 'signing', 'digestPin']) {
      if (!/required/i.test(row[key])) {
        issues.push(`${image} ${labelForKey(key)} must be required`);
      }
    }
  }

  for (const image of targets.deferredImages) {
    const row = rows.find((candidate) => candidate.image === image);
    if (!row) {
      issues.push(`missing release policy row for deferred image ${image}`);
      continue;
    }

    if (row.classification !== 'deferred') {
      issues.push(`${image} classification must remain deferred`);
    }

    if (!/blocked|deferred/i.test(row.build) || !/blocked|deferred|not-applicable/i.test(row.digestPin)) {
      issues.push(`${image} deferred image must stay blocked from build and digest pinning`);
    }
  }

  for (const image of targets.externalImages) {
    const row = rows.find((candidate) => candidate.image === image);
    if (!row) {
      issues.push(`missing release policy row for external image ${image}`);
      continue;
    }

    if (row.classification !== 'external-production') {
      issues.push(`${image} classification must be external-production`);
    }

    for (const key of ['sbom', 'scan', 'signing', 'digestPin']) {
      if (!/required/i.test(row[key])) {
        issues.push(`${image} external ${labelForKey(key)} must be required before production`);
      }
    }
  }

  for (const image of targets.testOnlyImages) {
    const row = rows.find((candidate) => candidate.image === image);
    if (!row) {
      issues.push(`missing release policy row for test-only image ${image}`);
      continue;
    }

    if (row.classification !== 'test-only') {
      issues.push(`${image} classification must remain test-only`);
    }

    if (/production/i.test(row.digestPin) && !/not-production/i.test(row.digestPin)) {
      issues.push(`${image} test-only image must not be production-scoped`);
    }
  }

  return issues;
}

export function validateDigestPlaceholderDocument(yamlText, targets) {
  const issues = [];

  if (!/productionValid:\s*false\b/.test(yamlText)) {
    issues.push('placeholder digest file must set productionValid: false');
  }

  if (!/invalid-for-production/i.test(yamlText)) {
    issues.push('placeholder digest file must be clearly marked invalid for production');
  }

  if (/sha256:[a-f0-9]{64}/i.test(yamlText)) {
    issues.push('placeholder digest file must not contain real sha256 digest values');
  }

  const rows = parseDigestPlaceholders(yamlText);
  for (const image of targets.buildableInternalImages) {
    const row = rows.find((candidate) => candidate.name === image);
    if (!row) {
      issues.push(`placeholder digest file missing buildable internal image ${image}`);
      continue;
    }

    if (!row.image.includes('<ARTIFACT_REGISTRY_HOST>') || !row.image.includes('<ARTIFACT_REPOSITORY>')) {
      issues.push(`${image} placeholder image must use registry/repository placeholders`);
    }

    if (row.digest !== INVALID_DIGEST_PLACEHOLDER) {
      issues.push(`${image} digest must be ${INVALID_DIGEST_PLACEHOLDER}`);
    }
  }

  for (const image of [...targets.deferredImages, ...targets.externalImages, ...targets.testOnlyImages]) {
    if (rows.some((candidate) => candidate.name === image || candidate.image.includes(image))) {
      issues.push(`${image} must not appear as a buildable internal placeholder digest target`);
    }
  }

  return issues;
}

export function validateMutableLatestUsage(files) {
  const issues = [];

  for (const file of files) {
    for (const [index, line] of file.text.split(/\r?\n/).entries()) {
      const match = /^\s*image:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/.exec(line);
      if (!match) {
        continue;
      }

      const image = match[1];
      if (/:latest(?:$|@)/i.test(image)) {
        issues.push(`${file.path}:${index + 1} uses mutable latest image ${image}`);
      }
    }
  }

  return issues;
}

export function validatePlaceholderSafety(text) {
  const issues = [];
  const patterns = [
    {
      label: 'registry host',
      pattern: new RegExp(String.raw`\b[a-z][a-z0-9-]*-docker\.` + 'pkg' + String.raw`\.dev\b`, 'i'),
    },
    {
      label: 'credential or secret',
      pattern: /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/i,
    },
    {
      label: 'credential or secret',
      pattern: /client[_-]?secret\s*[=:]/i,
    },
    {
      label: 'credential or secret',
      pattern: /private[_-]?key\s*[=:]/i,
    },
    {
      label: 'credential or secret',
      pattern: /(?:password|passwd|token)\s*[=:]\s*[^<\s][^\s]*/i,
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
    if (pattern.test(text)) {
      issues.push(`contains ${label}; use placeholders only`);
    }
  }

  return issues;
}

async function main() {
  const repoRoot = defaultRepoRoot;
  const inventory = await collectK8sImageInventory(repoRoot);
  const readiness = classifyImageBuildReadiness(inventory);
  const targets = collectImageReleaseTargets(readiness);
  const issues = [];

  const [planMarkdown, digestYaml, externalPolicyMarkdown, overlayFiles] = await Promise.all([
    readRequiredFile(defaultPlanPath, 'image release plan'),
    readRequiredFile(defaultDigestPath, 'placeholder digest file'),
    readRequiredFile(defaultExternalPolicyPath, 'external image policy'),
    readOverlayYamlFiles(path.join(repoRoot, 'deploy', 'k8s', 'overlays'), repoRoot),
  ]);

  if (planMarkdown.error) {
    issues.push(planMarkdown.error);
  } else {
    issues.push(
      ...validateImageReleasePolicyDocument(planMarkdown.text, targets),
      ...validatePlaceholderSafety(planMarkdown.text),
    );
  }

  if (digestYaml.error) {
    issues.push(digestYaml.error);
  } else {
    issues.push(
      ...validateDigestPlaceholderDocument(digestYaml.text, targets),
      ...validatePlaceholderSafety(digestYaml.text),
    );
  }

  if (externalPolicyMarkdown.error) {
    issues.push(externalPolicyMarkdown.error);
  } else {
    const externalTargets = collectExternalImagePolicyTargets(inventory);
    issues.push(...validateExternalImagePolicyDocument(externalPolicyMarkdown.text, externalTargets));
  }

  issues.push(...validateMutableLatestUsage(overlayFiles));

  if (issues.length > 0) {
    console.error('FAIL image release policy validation');
    for (const issue of issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    [
      'PASS image release policy validation',
      `buildable internal images: ${targets.buildableInternalImages.length}`,
      `deferred images: ${targets.deferredImages.length}`,
      `external images: ${targets.externalImages.length}`,
      `test-only images: ${targets.testOnlyImages.length}`,
      `overlay files checked: ${overlayFiles.length}`,
    ].join('; '),
  );
}

async function readRequiredFile(filePath, label) {
  try {
    return { text: await fs.readFile(filePath, 'utf8') };
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return { error: `unable to read ${label} at ${filePath}: ${cause}` };
  }
}

async function readOverlayYamlFiles(overlaysRoot, repoRoot) {
  const files = [];
  await walkYaml(overlaysRoot, async (filePath) => {
    files.push({
      path: normalizePath(path.relative(repoRoot, filePath)),
      text: await fs.readFile(filePath, 'utf8'),
    });
  });
  return files;
}

async function walkYaml(currentDir, visit) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await walkYaml(entryPath, visit);
      continue;
    }

    if (/\.ya?ml$/i.test(entry.name)) {
      await visit(entryPath);
    }
  }
}

function parseReleaseRows(markdown) {
  const rows = [];
  let inReleaseTable = false;

  for (const cells of markdown.split(/\r?\n/).map(parseMarkdownRow)) {
    if (cells.length === 0) {
      continue;
    }

    if (cells[0].toLowerCase() === 'image' && cells[1]?.toLowerCase() === 'classification') {
      inReleaseTable = true;
      continue;
    }

    if (!inReleaseTable) {
      continue;
    }

    if (cells.every((cell) => /^-+$/.test(cell))) {
      continue;
    }

    if (cells.length < RELEASE_COLUMN_KEYS.length) {
      continue;
    }

    rows.push(Object.fromEntries(RELEASE_COLUMN_KEYS.map((key, index) => [key, cells[index]])));
  }

  return rows;
}

function parseDigestPlaceholders(yamlText) {
  const rows = [];
  let current = null;

  for (const line of yamlText.split(/\r?\n/)) {
    const nameMatch = /^\s*-\s+name:\s*"?([^"]+?)"?\s*$/.exec(line);
    if (nameMatch) {
      current = { name: nameMatch[1], image: '', digest: '' };
      rows.push(current);
      continue;
    }

    if (!current) {
      continue;
    }

    const fieldMatch = /^\s+(image|digest):\s*"?([^"]+?)"?\s*$/.exec(line);
    if (fieldMatch) {
      current[fieldMatch[1]] = fieldMatch[2];
    }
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
    .map((cell) => cell.trim().replace(/^`|`$/g, ''));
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

function labelForKey(key) {
  return key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
}

function normalizePath(value) {
  return value.replaceAll(path.sep, '/');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
