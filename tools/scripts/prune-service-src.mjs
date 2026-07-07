#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const servicePath = process.argv[2];
if (!servicePath) {
  console.error('Usage: node tools/scripts/prune-service-src.mjs <service-path>');
  process.exit(1);
}

const root = path.resolve(servicePath);
const srcRoot = path.join(root, 'src');
if (!fs.existsSync(srcRoot)) {
  console.error(`src not found: ${srcRoot}`);
  process.exit(1);
}

const entryFiles = [path.join(srcRoot, 'main.ts'), path.join(srcRoot, 'app.module.ts')];
for (const entry of entryFiles) {
  if (!fs.existsSync(entry)) {
    console.error(`missing entry file: ${entry}`);
    process.exit(1);
  }
}

const keep = new Set();
const queue = [...entryFiles];

while (queue.length > 0) {
  const filePath = queue.pop();
  if (!filePath || keep.has(filePath)) {
    continue;
  }
  keep.add(filePath);

  const code = fs.readFileSync(filePath, 'utf8');
  const importSpecs = extractImports(code);
  for (const spec of importSpecs) {
    if (!spec.startsWith('.')) {
      continue;
    }
    const resolved = resolveImport(path.dirname(filePath), spec);
    if (resolved && !keep.has(resolved)) {
      queue.push(resolved);
    }
  }
}

const allFiles = listFiles(srcRoot);
const toDelete = allFiles.filter((file) => !keep.has(file));
for (const file of toDelete) {
  fs.unlinkSync(file);
}
removeEmptyDirs(srcRoot);

console.log(
  JSON.stringify(
    {
      service: path.relative(process.cwd(), root).replace(/\\/g, '/'),
      kept: keep.size,
      deleted: toDelete.length,
    },
    null,
    2,
  ),
);

function extractImports(code) {
  const specs = new Set();
  const patterns = [
    /(?:import|export)\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(code)) !== null) {
      specs.add(match[1]);
    }
  }
  return [...specs];
}

function resolveImport(baseDir, spec) {
  const raw = path.resolve(baseDir, spec);
  const candidates = [
    raw,
    `${raw}.ts`,
    `${raw}.mts`,
    `${raw}.cts`,
    path.join(raw, 'index.ts'),
    path.join(raw, 'index.mts'),
    path.join(raw, 'index.cts'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function listFiles(dir) {
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFiles(p));
    } else if (entry.isFile() && p.endsWith('.ts')) {
      out.push(p);
    }
  }
  return out;
}

function removeEmptyDirs(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const p = path.join(dir, entry.name);
    removeEmptyDirs(p);
    if (fs.readdirSync(p).length === 0) {
      fs.rmdirSync(p);
    }
  }
}

