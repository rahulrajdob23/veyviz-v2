#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXTERNAL_IMAGES, EXPECTED_EXTERNAL_SOURCES, derivedSupportIssues } from './generate-helm-image-values.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const DIGEST = /^sha256:[a-f0-9]{64}$/;

function repository(ref) {
  return String(ref ?? '')
    .split('@')[0]
    .split(':')[0];
}

export function buildImageSigningManifest({ firstPartyBuild, externalBuild, externalEvidence }) {
  const issues = [];
  const records = [];
  const firstPartyResults = Array.isArray(firstPartyBuild?.results?.images)
    ? firstPartyBuild.results.images
    : [];

  for (const key of EXPECTED_IMAGES) {
    const entry = firstPartyResults.find((candidate) =>
      repository(candidate.name).endsWith(`/${key}`),
    );
    if (!entry || !DIGEST.test(entry.digest ?? '')) {
      issues.push(`missing first-party digest for ${key}`);
      continue;
    }
    records.push({
      key,
      imageRef: `${repository(entry.name)}@${entry.digest}`,
      classification: 'first-party',
      originBuildId: firstPartyBuild.imageOrigins?.[key]?.buildId ?? firstPartyBuild.id ?? '',
      sourceRevision: firstPartyBuild.imageOrigins?.[key]?.historicalProvenance?.kind === 'qualified-source-archive-v1'
        ? null : firstPartyBuild.imageOrigins?.[key]?.sourceRevision ?? '',
      releaseConfigDigest: firstPartyBuild.imageOrigins?.[key]?.historicalProvenance?.kind === 'qualified-source-archive-v1'
        ? null : firstPartyBuild.imageOrigins?.[key]?.releaseConfigDigest ?? '',
      ...(firstPartyBuild.imageOrigins?.[key]?.historicalProvenance
        ? {historicalProvenance: firstPartyBuild.imageOrigins[key].historicalProvenance} : {}),
      mirroredSource: 'NONE',
    });
  }

  for (const key of EXTERNAL_IMAGES) {
    const entry = externalEvidence?.images?.[key];
    if (!entry || !DIGEST.test(entry.digest ?? '')) {
      issues.push(`missing mirrored support digest for ${key}`);
      continue;
    }
    if (entry.classification === 'derived-support') {
      issues.push(...derivedSupportIssues(key, entry));
      records.push({ key, imageRef: `${entry.repository}@${entry.digest}`, classification: 'derived-support', originBuildId: entry.originBuildId, sourceRevision: entry.sourceRevision, releaseConfigDigest: entry.releaseConfigDigest, baseImageRef: entry.baseImageRef, mirroredSource: 'NONE' });
      continue;
    }
    if (entry.classification && entry.classification !== 'mirrored-support') issues.push(`invalid external classification for ${key}`);
    if (entry.sourceRevision !== undefined && !/^[a-f0-9]{40}$/.test(entry.sourceRevision ?? '')) issues.push(`invalid mirrored support source revision for ${key}`);
    records.push({
      key,
      imageRef: `${entry.repository}@${entry.digest}`,
      classification: 'mirrored-support',
      originBuildId: entry.originBuildId ?? externalBuild.id ?? '',
      ...(entry.sourceRevision !== undefined ? { sourceRevision: entry.sourceRevision } : {}),
      mirroredSource: EXPECTED_EXTERNAL_SOURCES.get(key),
    });
  }

  if (
    !firstPartyBuild?.id &&
    EXPECTED_IMAGES.some((key) => !firstPartyBuild?.imageOrigins?.[key]?.buildId)
  ) {
    issues.push('first-party Cloud Build origin id is missing');
  }
  if (!externalBuild?.id) issues.push('external mirror Cloud Build id is missing');

  return {
    valid: issues.length === 0,
    issues,
    records: records.sort((left, right) => left.key.localeCompare(right.key)),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const value = (name) => args[args.indexOf(name) + 1] ?? '';
  const buildPath = value('--build');
  const externalBuildPath = value('--external-build');
  const externalEvidencePath = value('--external-evidence');
  const outputPath = value('--out');
  if (!buildPath || !externalBuildPath || !externalEvidencePath || !outputPath) {
    throw new Error('--build, --external-build, --external-evidence, and --out are required');
  }
  const [firstPartyBuild, externalBuild, externalEvidence] = await Promise.all([
    fs.readFile(path.resolve(buildPath), 'utf8').then(JSON.parse),
    fs.readFile(path.resolve(externalBuildPath), 'utf8').then(JSON.parse),
    fs.readFile(path.resolve(externalEvidencePath), 'utf8').then(JSON.parse),
  ]);
  const result = buildImageSigningManifest({ firstPartyBuild, externalBuild, externalEvidence });
  if (!result.valid) throw new Error(result.issues.join('\n'));
  await fs.writeFile(
    path.resolve(outputPath),
    `${JSON.stringify({ records: result.records }, null, 2)}\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
