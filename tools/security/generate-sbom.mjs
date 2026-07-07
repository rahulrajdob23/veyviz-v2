#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repoRoot = process.cwd();
const outputPath = path.join(repoRoot, 'docs', 'security', 'sbom.cdx.json');

const result = spawnSync(
  'npx',
  [
    '@cyclonedx/cyclonedx-npm',
    '--ignore-npm-errors',
    '--output-reproducible',
    '--of',
    'JSON',
    '--output-file',
    outputPath,
  ],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  },
);

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

if (!fs.existsSync(outputPath)) {
  console.error(`SBOM generation failed: output not found at ${outputPath}`);
  process.exit(1);
}

const bom = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
if (bom?.bomFormat !== 'CycloneDX' || !Array.isArray(bom?.components)) {
  console.error('SBOM generation failed: output is not a valid CycloneDX component inventory');
  process.exit(1);
}

console.log(`SBOM generated: ${path.relative(repoRoot, outputPath)} (${bom.components.length} components)`);
