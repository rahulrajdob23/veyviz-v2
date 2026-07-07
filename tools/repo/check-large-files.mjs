#!/usr/bin/env node
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const maxMb = Number(process.env.MAX_TRACKED_FILE_MB || 5);
const maxBytes = maxMb * 1024 * 1024;

const allowList = [
  /^docker\/vernemq\/vmq\.passwd$/i,
  /^services\/graphify-out\/graph\.json$/i,
];

function getTrackedFiles() {
  const output = execSync('git ls-files -z', { encoding: 'utf8' });
  return output
    .split('\u0000')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => x.replace(/\\/g, '/'));
}

const offenders = [];
for (const file of getTrackedFiles()) {
  if (allowList.some((pattern) => pattern.test(file))) {
    continue;
  }
  try {
    const size = fs.statSync(file).size;
    if (size > maxBytes) {
      offenders.push({ file, sizeMb: (size / (1024 * 1024)).toFixed(2) });
    }
  } catch {
    // ignore missing/ephemeral paths
  }
}

if (offenders.length > 0) {
  console.error(`Tracked files above ${maxMb} MB:`);
  for (const offender of offenders) {
    console.error(` - ${offender.file} (${offender.sizeMb} MB)`);
  }
  process.exit(1);
}

console.log(`PASS: no tracked files exceed ${maxMb} MB.`);
