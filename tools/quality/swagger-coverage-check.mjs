#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const apiRoot = path.join(process.cwd(), 'services', 'api-gateway', 'src', 'api');

function listControllerFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listControllerFiles(full));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.controller.ts')) {
      files.push(full);
    }
  }
  return files;
}

const missing = [];
for (const file of listControllerFiles(apiRoot)) {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes('@ApiTags(')) {
    missing.push(path.relative(process.cwd(), file));
  }
}

if (missing.length) {
  console.error('Swagger coverage check failed. Missing @ApiTags in:');
  for (const file of missing) {
    console.error(` - ${file}`);
  }
  process.exit(1);
}

console.log('swagger-coverage-check PASSED');
