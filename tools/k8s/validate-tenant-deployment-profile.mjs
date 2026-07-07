#!/usr/bin/env node
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const args = process.argv.slice(2);
const jsonOutput = args.includes('--json');
const profilePaths = args.filter((arg) => arg !== '--json');

if (profilePaths.length === 0) {
  printUsage();
  process.exitCode = 2;
} else {
  const validator = loadValidator();
  const results = [];

  for (const profilePath of profilePaths) {
    const resolvedPath = path.resolve(process.cwd(), profilePath);
    const profile = await readProfile(resolvedPath);
    const result = validator.validateTenantDeploymentProfile(profile);
    results.push({ path: resolvedPath, ...result });
  }

  if (jsonOutput) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    printHumanResults(results);
  }

  if (results.some((result) => !result.valid)) {
    process.exitCode = 1;
  }
}

function loadValidator() {
  const distPath = path.join(
    repoRoot,
    'libs',
    'shared',
    'dist',
    'domain',
    'tenant-deployment-profile.js',
  );

  try {
    return require(distPath);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Unable to load shared validator from ${distPath}.\nRun: pnpm --filter @veyviz/shared build\nCause: ${cause}`,
    );
  }
}

async function readProfile(profilePath) {
  const contents = (await fs.readFile(profilePath, 'utf8')).replace(/^\uFEFF/, '');
  const extension = path.extname(profilePath).toLowerCase();

  if (extension === '.json') {
    return JSON.parse(contents);
  }

  if (extension === '.yaml' || extension === '.yml') {
    const yaml = await loadYamlParser();
    return yaml.load(contents);
  }

  throw new Error(`Unsupported profile extension "${extension}". Use .json, .yaml, or .yml.`);
}

async function loadYamlParser() {
  try {
    return await import('js-yaml');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`YAML profile parsing requires js-yaml to be available. Cause: ${cause}`);
  }
}

function printUsage() {
  console.error(
    'Usage: node tools/k8s/validate-tenant-deployment-profile.mjs [--json] <profile.json|profile.yaml> [...]',
  );
}

function printHumanResults(results) {
  for (const result of results) {
    if (result.valid) {
      console.log(`OK ${result.path}`);
      continue;
    }

    console.error(`FAIL ${result.path}`);
    for (const issue of result.issues) {
      console.error(`- ${issue.code} ${issue.path}: ${issue.message}`);
    }
  }
}
