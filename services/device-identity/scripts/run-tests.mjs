#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ignoredArgs = new Set(['--runInBand']);
const forwardedArgs = process.argv.slice(2).filter((arg) => !ignoredArgs.has(arg));
const testOutDir = join('.tmp', 'test-dist');

function listSpecs(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return path.endsWith('.spec.js') ? [path] : [];
  if (!stat.isDirectory()) return [];

  const specs = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) specs.push(...listSpecs(child));
    else if (entry.isFile() && child.endsWith('.spec.js')) specs.push(child);
  }
  return specs;
}

function run(command, args) {
  const result = spawnSync(command, args, { shell: true, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

rmSync(testOutDir, { recursive: true, force: true });
run('pnpm', ['--dir', '../..', '--filter', '@veyviz/contracts', 'run', 'build']);
run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json', '--outDir', testOutDir]);

const specs = listSpecs(join(testOutDir)).sort();
if (specs.length === 0) {
  console.error('No compiled device-identity service specs found.');
  process.exit(1);
}
const result = spawnSync(process.execPath, ['--test', ...specs, ...forwardedArgs], {
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
