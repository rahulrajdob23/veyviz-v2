#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

const dirNamesToDelete = new Set([
  'node_modules',
  '.pnpm-store',
  '.next',
  'dist',
  'coverage',
  '.cache',
  '.turbo',
  'output',
  'test-results',
  '.playwright',
  '.playwright-cli',
  'tmp',
]);

const filePatternsToDelete = [
  /\.tmp$/i,
  /\.log$/i,
  /^tsc_output\.txt$/i,
  /^pnpm-debug\.log$/i,
  /^npm-debug\.log/i,
  /^yarn-debug\.log/i,
  /^yarn-error\.log/i,
];

const skippedTopLevel = new Set([
  '.git',
  '.agents',
  'keycloak',
]);

let removedDirs = 0;
let removedFiles = 0;
const removed = [];

function shouldDeleteDirName(name) {
  if (dirNamesToDelete.has(name)) return true;
  if (/^tmp-/i.test(name)) return true;
  return false;
}

function shouldDeleteFileName(name) {
  return filePatternsToDelete.some((pattern) => pattern.test(name));
}

function removePath(targetPath, isDir) {
  fs.rmSync(targetPath, { recursive: true, force: true });
  if (isDir) removedDirs += 1;
  else removedFiles += 1;
  removed.push(path.relative(root, targetPath).replace(/\\/g, '/'));
}

function walk(dirPath, depth = 0) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (depth === 0 && skippedTopLevel.has(entry.name)) {
        continue;
      }
      if (shouldDeleteDirName(entry.name)) {
        removePath(fullPath, true);
        continue;
      }
      walk(fullPath, depth + 1);
      continue;
    }
    if (shouldDeleteFileName(entry.name)) {
      removePath(fullPath, false);
    }
  }
}

walk(root, 0);

console.log(`Removed directories: ${removedDirs}`);
console.log(`Removed files: ${removedFiles}`);
if (removed.length > 0) {
  const preview = removed.slice(0, 120);
  console.log('Removed paths:');
  for (const item of preview) {
    console.log(` - ${item}`);
  }
  if (removed.length > preview.length) {
    console.log(` - ... and ${removed.length - preview.length} more`);
  }
}
