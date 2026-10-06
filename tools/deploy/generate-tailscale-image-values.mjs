#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';
import { derivedSupportIssues } from './generate-helm-image-values.mjs';

const DIGEST = /^sha256:[a-f0-9]{64}$/;
const REQUIRED = ['tailscale-operator', 'tailscale-proxy'];

export function buildTailscaleImageValues(evidence, registry) {
  const issues = [];
  const normalizedRegistry = String(registry ?? '').replace(/\/+$/, '');
  const entries = {};

  for (const key of REQUIRED) {
    const entry = evidence?.images?.[key];
    if (!entry) {
      issues.push(`missing external mirror digest for ${key}`);
      continue;
    }
    if (!String(entry.repository ?? '').startsWith(`${normalizedRegistry}/`)) {
      issues.push(`${key} must use ${normalizedRegistry}`);
    }
    if (!DIGEST.test(entry.digest ?? '')) {
      issues.push(`${key} must use an immutable sha256 digest`);
    }
    if (entry.classification === 'derived-support') issues.push(...derivedSupportIssues(key, entry));
    else if (entry.classification && entry.classification !== 'mirrored-support') issues.push(`invalid Tailscale classification for ${key}`);
    entries[key] = entry;
  }

  return {
    valid: issues.length === 0,
    issues,
    values:
      issues.length === 0
        ? {
            'tailscale-operator': {
              operatorConfig: {
                image: {
                  repository: entries['tailscale-operator'].repository,
                  digest: entries['tailscale-operator'].digest,
                },
              },
              proxyConfig: {
                image: {
                  repository: entries['tailscale-proxy'].repository,
                  digest: entries['tailscale-proxy'].digest,
                },
              },
            },
          }
        : {},
  };
}

async function main() {
  const args = process.argv.slice(2);
  const value = (name) => args[args.indexOf(name) + 1] ?? '';
  const input = value('--input');
  const output = value('--out');
  const registry = value('--registry');
  if (!input || !output || !registry) {
    throw new Error('--input, --out, and --registry are required');
  }
  const evidence = JSON.parse(await fs.readFile(path.resolve(input), 'utf8'));
  const result = buildTailscaleImageValues(evidence, registry);
  if (!result.valid) {
    throw new Error(result.issues.join('\n'));
  }
  await fs.writeFile(path.resolve(output), yaml.dump(result.values, { noRefs: true }), 'utf8');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
