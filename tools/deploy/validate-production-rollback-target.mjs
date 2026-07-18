#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

function requireResource(documents, kind, name) {
  const resource = documents.find(
    (document) => document?.kind === kind && document?.metadata?.name === name,
  );
  if (!resource) throw new Error(`rollback target is missing ${kind}/${name}`);
  return resource;
}

export function validateProductionRollbackManifest(source) {
  const documents = [];
  yaml.loadAll(source, (document) => {
    if (document && typeof document === 'object') documents.push(document);
  });

  const mongodb = requireResource(documents, 'StatefulSet', 'mongodb');
  const mongodbContainer = mongodb.spec?.template?.spec?.containers?.find(
    (container) => container?.name === 'mongodb',
  );
  const args = mongodbContainer?.args ?? [];
  if (!args.includes('--auth') || !args.some((arg) => String(arg).startsWith('--keyFile='))) {
    throw new Error('rollback target would disable Mongo authentication');
  }

  for (const authority of [
    'device-identity-service',
    'operations-ledger-service',
    'runtime-config-controller',
    'lpr-service',
  ]) {
    requireResource(documents, 'Deployment', authority);
  }

  return {
    ok: true,
    mongoAuthEnforced: true,
    requiredAuthorities: 4,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifestFlag = process.argv.indexOf('--manifest');
  if (manifestFlag < 0 || !process.argv[manifestFlag + 1]) {
    console.error('Usage: validate-production-rollback-target.mjs --manifest <manifest.yaml>');
    process.exit(2);
  }
  try {
    const result = validateProductionRollbackManifest(
      readFileSync(process.argv[manifestFlag + 1], 'utf8'),
    );
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
