#!/usr/bin/env node
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { loadPinnedManifest, pinnedRoot } from './lib.mjs';

const jsonMode = process.argv.includes('--json');

function sha256(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function main() {
  const manifest = loadPinnedManifest();
  const mismatches = [];

  for (const file of manifest.files ?? []) {
    const filePath = `${pinnedRoot}\\${file.file}`;
    if (!fs.existsSync(filePath)) {
      mismatches.push(`missing file: ${file.file}`);
      continue;
    }
    const actual = sha256(filePath);
    if (actual !== file.sha256) {
      mismatches.push(`sha256 mismatch for ${file.file}`);
    }
  }

  const payload = {
    suite: 'asvs-pinned-version',
    generatedAtUtc: new Date().toISOString(),
    version: manifest.asvs_version,
    releaseTag: manifest.upstream_release_tag,
    results: [
      {
        name: 'pinned-assets',
        ok: mismatches.length === 0,
        detail:
          mismatches.length === 0
            ? `Pinned OWASP ASVS ${manifest.asvs_version} assets match manifest.`
            : mismatches.join('; '),
      },
    ],
  };

  if (jsonMode) {
    console.log(JSON.stringify(payload, null, 2));
    process.exit(mismatches.length === 0 ? 0 : 1);
  }

  if (mismatches.length > 0) {
    console.error('verify-pinned-version FAILED');
    for (const mismatch of mismatches) {
      console.error(` - ${mismatch}`);
    }
    process.exit(1);
  }

  console.log(`verify-pinned-version PASSED version=${manifest.asvs_version}`);
}

main();
