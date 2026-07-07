#!/usr/bin/env node
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const budgetPath = process.env.IMAGE_BUDGET_FILE || 'tools/docker/image-size-budget.json';
const imageTag = process.env.IMAGE_TAG || 'ci';

function toMb(bytes) {
  return bytes / (1024 * 1024);
}

function inspectImageBytes(ref) {
  const output = execSync(`docker image inspect ${ref} --format "{{.Size}}"`, {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  }).trim();
  const bytes = Number(output);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    throw new Error(`Invalid image size for ${ref}: "${output}"`);
  }
  return bytes;
}

const raw = fs.readFileSync(budgetPath, 'utf8');
const parsed = JSON.parse(raw);
const images = Array.isArray(parsed.images) ? parsed.images : [];

if (images.length === 0) {
  throw new Error(`No image budgets defined in ${budgetPath}`);
}

let failed = false;
const rows = [];

for (const entry of images) {
  const name = String(entry.name || '').trim();
  const maxMb = Number(entry.maxMb);
  if (!name || !Number.isFinite(maxMb) || maxMb <= 0) {
    throw new Error(`Invalid budget entry: ${JSON.stringify(entry)}`);
  }

  const ref = `${name}:${imageTag}`;
  let actualMb = NaN;
  let status = 'PASS';
  let message = '';
  try {
    actualMb = toMb(inspectImageBytes(ref));
    if (actualMb > maxMb) {
      status = 'FAIL';
      message = `over budget by ${(actualMb - maxMb).toFixed(2)} MB`;
      failed = true;
    }
  } catch (error) {
    status = 'FAIL';
    message = error instanceof Error ? error.message : String(error);
    failed = true;
  }

  rows.push({
    image: ref,
    actualMb: Number.isFinite(actualMb) ? actualMb.toFixed(2) : 'n/a',
    maxMb: maxMb.toFixed(2),
    status,
    message,
  });
}

console.log('Image size budget check');
console.table(rows);

if (failed) {
  process.exit(1);
}
