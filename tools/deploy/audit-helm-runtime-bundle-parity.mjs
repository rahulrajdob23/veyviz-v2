#!/usr/bin/env node
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const renderer = path.join(repoRoot, 'tools', 'deploy', 'render-helm-runtime-bundle.mjs');
const profiles = [
  {
    name: 'default',
    source: 'deploy/k8s/overlays/env/prod',
    committed: 'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  },
  {
    name: 'cost-cell',
    source: 'deploy/k8s/overlays/env/cost-cell',
    committed: 'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  },
];

function normalize(text) {
  return String(text).replace(/\r\n/g, '\n');
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function lineCount(text) {
  return text ? text.split('\n').length : 0;
}

function runtimeDocuments(text) {
  return normalize(text)
    .split(/^---\s*$/m)
    .map((document) => document.trim())
    .filter(Boolean)
    .map((document) => {
      const lines = document.split('\n');
      const kind = lines
        .find((line) => /^kind:\s*[^\s#]+\s*$/.test(line))
        ?.split(':')[1]
        ?.trim();
      const metadataIndex = lines.findIndex((line) => /^metadata:\s*$/.test(line));
      let name;
      let namespace = '_cluster';
      for (let index = metadataIndex + 1; metadataIndex >= 0 && index < lines.length; index += 1) {
        const line = lines[index];
        if (line && !line.startsWith(' ')) break;
        name ??= line.match(/^  name:\s*([^\s#]+)\s*$/)?.[1];
        namespace = line.match(/^  namespace:\s*([^\s#]+)\s*$/)?.[1] ?? namespace;
      }
      return kind && name ? { key: `${kind}/${namespace}/${name}`, text: document } : null;
    })
    .filter(Boolean);
}

function classifyResource({ resource, state }) {
  if (
    resource === 'NetworkPolicy/_cluster/forensics-owner-dependencies-egress' &&
    state === 'committed-only'
  ) {
    return 'canonical-kustomize-missing-network-policy';
  }
  if (/^(Deployment|StatefulSet|Job)\//.test(resource)) {
    return 'canonical-kustomize-workload-drift';
  }
  if (/^(NetworkPolicy|Role|RoleBinding|Service)\//.test(resource)) {
    return 'canonical-kustomize-network-rbac-service-drift';
  }
  if (/^ConfigMap\//.test(resource)) {
    return 'canonical-kustomize-runtime-config-drift';
  }
  if (/^ServiceAccount\//.test(resource)) {
    return 'canonical-kustomize-workload-identity-drift';
  }
  if (/^SecretProviderClass\//.test(resource)) {
    return 'canonical-kustomize-secret-contract-drift';
  }
  return 'unclassified';
}

function changedResources(committed, generated) {
  const committedDocuments = new Map(
    runtimeDocuments(committed).map(({ key, text }) => [key, text]),
  );
  const generatedDocuments = new Map(
    runtimeDocuments(generated).map(({ key, text }) => [key, text]),
  );
  return [...new Set([...committedDocuments.keys(), ...generatedDocuments.keys()])]
    .sort()
    .filter((key) => committedDocuments.get(key) !== generatedDocuments.get(key))
    .map((resource) => {
      const state = !committedDocuments.has(resource)
        ? 'generated-only'
        : !generatedDocuments.has(resource)
          ? 'committed-only'
          : 'changed';
      return { resource, state, classification: classifyResource({ resource, state }) };
    });
}

async function main() {
  const enforce = process.argv.slice(2).includes('--enforce');
  const unknown = process.argv.slice(2).filter((argument) => argument !== '--enforce');
  if (unknown.length > 0) {
    throw new Error(`unknown argument(s): ${unknown.join(', ')}`);
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyviz-helm-parity-'));
  const results = [];
  try {
    for (const profile of profiles) {
      const generatedPath = path.join(tempDir, `${profile.name}.yaml`);
      const args = [
        renderer,
        '--source',
        profile.source,
        '--out',
        generatedPath,
        '--profile',
        profile.name,
      ];
      const result = childProcess.spawnSync(process.execPath, args, {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: false,
        maxBuffer: 64 * 1024 * 1024,
      });
      if (result.status !== 0) {
        throw new Error(
          `${profile.name} render failed: ${String(result.stderr || result.stdout || result.error).trim()}`,
        );
      }

      const committed = normalize(
        await fs.readFile(path.join(repoRoot, profile.committed), 'utf8'),
      );
      const generated = normalize(await fs.readFile(generatedPath, 'utf8'));
      results.push({
        profile: profile.name,
        source: profile.source,
        committed: profile.committed,
        exactMatch: committed === generated,
        committedSha256: sha256(committed),
        generatedSha256: sha256(generated),
        committedLines: lineCount(committed),
        generatedLines: lineCount(generated),
        byteDelta: Buffer.byteLength(generated) - Buffer.byteLength(committed),
        changedResources: changedResources(committed, generated),
      });
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  const exactMatch = results.every((result) => result.exactMatch);
  const unclassified = results.flatMap((result) =>
    result.changedResources
      .filter((resource) => resource.classification === 'unclassified')
      .map((resource) => ({ profile: result.profile, ...resource })),
  );
  console.log(
    JSON.stringify(
      {
        exactMatch,
        mode: enforce ? 'enforce' : 'inventory',
        classificationVersion: 1,
        policy:
          'committed bundles remain authoritative until exact parity; enforcement never accepts classified drift',
        unclassified,
        results,
      },
      null,
      2,
    ),
  );
  if (unclassified.length > 0) {
    process.exitCode = 2;
  } else if (enforce && !exactMatch) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`FAIL helm runtime bundle parity audit: ${error.message}`);
  process.exitCode = 1;
});
