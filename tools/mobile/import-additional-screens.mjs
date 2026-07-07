#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const sourceZip = process.argv[2];
const repoRoot = process.cwd();
const destination = path.resolve(repoRoot, process.argv[3] ?? 'apps/web/public/mobile-preview/stitch/additional_screens');
const tempDir = path.resolve(repoRoot, '.tmp-additional-screens-import');

if (!sourceZip) {
  console.error('Usage: node tools/mobile/import-additional-screens.mjs /path/to/additional_screens.zip [destination]');
  process.exit(1);
}

rmSync(tempDir, { recursive: true, force: true });
mkdirSync(tempDir, { recursive: true });
mkdirSync(destination, { recursive: true });

const unzip = spawnSync('unzip', ['-q', sourceZip, '-d', tempDir], { stdio: 'inherit' });
if (unzip.status !== 0) {
  console.error('Could not unzip additional screens. Install unzip or extract the archive before running this helper.');
  process.exit(unzip.status ?? 1);
}

const extractedRoot = path.join(tempDir, 'additional_screens');
if (!existsSync(extractedRoot)) {
  console.error('Expected additional_screens/ folder was not found in the archive.');
  process.exit(1);
}

cpSync(extractedRoot, destination, { recursive: true });
rmSync(tempDir, { recursive: true, force: true });

console.log(`Imported additional screens into ${path.relative(repoRoot, destination)}`);
