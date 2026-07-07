#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const roots = ['deploy/k8s', 'rendered/k8s'];

function toPosixPath(value) {
  return value.split(path.sep).join('/');
}

function fail(message) {
  console.error(`kustomize validation failed: ${message}`);
  process.exit(1);
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findKustomizationEntrypoints(root) {
  const rootPath = path.join(repoRoot, root);
  const entrypoints = [];

  if (!(await exists(rootPath))) {
    return entrypoints;
  }

  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });

    if (entries.some((entry) => entry.isFile() && entry.name === 'kustomization.yaml')) {
      entrypoints.push(dir);
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name));
      }
    }
  }

  await walk(rootPath);
  return entrypoints;
}

async function main() {
  const entrypoints = (await Promise.all(roots.map((root) => findKustomizationEntrypoints(root))))
    .flat()
    .sort((left, right) =>
      toPosixPath(path.relative(repoRoot, left)).localeCompare(
        toPosixPath(path.relative(repoRoot, right)),
      ),
    );

  if (entrypoints.length === 0) {
    fail(`no kustomization.yaml files found under ${roots.join(', ')}`);
  }

  console.log(`validating ${entrypoints.length} kustomize entrypoints`);

  for (const entrypoint of entrypoints) {
    const displayPath = toPosixPath(path.relative(repoRoot, entrypoint));
    const result = spawnSync('kubectl', ['kustomize', entrypoint], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (result.error) {
      fail(`${displayPath}: ${result.error.message}`);
    }

    if (result.status !== 0) {
      const details = [result.stderr, result.stdout]
        .map((chunk) => chunk?.trim())
        .filter(Boolean)
        .join('\n');
      fail(`${displayPath}${details ? `\n${details}` : ''}`);
    }

    console.log(`ok ${displayPath}`);
  }

  console.log('all kustomize entrypoints rendered');
}

await main();
