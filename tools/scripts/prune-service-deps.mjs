#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const servicePath = process.argv[2];
if (!servicePath) {
  console.error('Usage: node tools/scripts/prune-service-deps.mjs <service-path>');
  process.exit(1);
}

const root = path.resolve(servicePath);
const pkgPath = path.join(root, 'package.json');
const srcRoot = path.join(root, 'src');
if (!fs.existsSync(pkgPath) || !fs.existsSync(srcRoot)) {
  console.error(`service missing package.json or src: ${root}`);
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const deps = pkg.dependencies ?? {};
const allFiles = listFiles(srcRoot);
const usedPackages = new Set();

for (const filePath of allFiles) {
  const code = fs.readFileSync(filePath, 'utf8');
  for (const spec of extractImports(code)) {
    if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) {
      continue;
    }
    usedPackages.add(toPackageName(spec));
  }
}

const alwaysKeep = ['reflect-metadata'];
for (const dep of alwaysKeep) {
  if (deps[dep]) {
    usedPackages.add(dep);
  }
}

const nextDeps = {};
for (const depName of Object.keys(deps).sort()) {
  if (usedPackages.has(depName)) {
    nextDeps[depName] = deps[depName];
  }
}

pkg.dependencies = nextDeps;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

console.log(
  JSON.stringify(
    {
      service: path.relative(process.cwd(), root).replace(/\\/g, '/'),
      keptDependencies: Object.keys(nextDeps),
      removedCount: Math.max(0, Object.keys(deps).length - Object.keys(nextDeps).length),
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

function toPackageName(spec) {
  if (spec.startsWith('@')) {
    const [scope, name] = spec.split('/');
    return `${scope}/${name}`;
  }
  return spec.split('/')[0];
}

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFiles(p));
    } else if (entry.isFile() && p.endsWith('.ts')) {
      out.push(p);
    }
  }
  return out;
}

