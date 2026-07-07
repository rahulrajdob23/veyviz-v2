#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const forbiddenPatterns = [
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)\.pnpm-store(\/|$)/,
  /(^|\/)\.next(\/|$)/,
  /(^|\/)dist(\/|$)/,
  /(^|\/)coverage(\/|$)/,
  /(^|\/)\.cache(\/|$)/,
  /(^|\/)\.turbo(\/|$)/,
  /(^|\/)output(\/|$)/,
  /(^|\/)test-results(\/|$)/,
  /(^|\/)\.playwright(-cli)?(\/|$)/,
  /(^|\/)tmp(-[^/]+)?(\/|$)/,
];

function getTrackedFiles() {
  const output = execSync('git ls-files -z', { encoding: 'utf8' });
  return output
    .split('\u0000')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => x.replace(/\\/g, '/'));
}

const offenders = getTrackedFiles().filter(
  (file) => fs.existsSync(file) && forbiddenPatterns.some((pattern) => pattern.test(file)),
);

if (offenders.length > 0) {
  console.error('Forbidden generated artifacts are tracked in git:');
  for (const offender of offenders) {
    console.error(` - ${offender}`);
  }
  process.exit(1);
}

console.log('PASS: no forbidden generated artifacts are tracked.');
