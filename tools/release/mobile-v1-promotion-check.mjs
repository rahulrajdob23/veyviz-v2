#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMobileV1ReleaseEvidenceManifest } from '../quality/mobile-v1-release-evidence-finalizer.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function resolveRepoFile(input, label) {
  if (typeof input !== 'string' || !input.trim()) throw new Error(`${label} is required`);
  const target = path.resolve(repoRoot, input);
  if (target !== repoRoot && !target.startsWith(`${repoRoot}${path.sep}`)) {
    throw new Error(`${label} must resolve inside the repository`);
  }
  return target;
}

export function validateMobileV1PromotionManifest(manifest, options) {
  const result = validateMobileV1ReleaseEvidenceManifest(manifest, options);
  const errors = [...result.errors];
  if (manifest?.decision !== 'advance') errors.push('decision must be advance for mobile promotion');
  if (Object.hasOwn(manifest ?? {}, 'templateNotice')) errors.push('template manifests cannot authorize mobile promotion');
  return { ok: errors.length === 0, errors };
}

export function runMobileV1PromotionCheck({ manifestPath, artifactRoot = repoRoot }) {
  const target = resolveRepoFile(manifestPath, 'manifest path');
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error(`mobile promotion manifest does not exist: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(target, 'utf8'));
  const result = validateMobileV1PromotionManifest(manifest, { artifactRoot });
  if (!result.ok) throw new Error(result.errors.join('; '));
  return { status: 'passed', manifestPath };
}

function parseArgs(argv) {
  const options = { manifestPath: '' };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--manifest') options.manifestPath = argv[++index] ?? '';
  }
  return options;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1PromotionCheck(parseArgs(process.argv.slice(2)));
    console.log(`mobile-v1-promotion-check PASSED (${result.manifestPath})`);
  } catch (error) {
    console.error(`mobile-v1-promotion-check FAILED: ${error.message}`);
    process.exit(1);
  }
}
