#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../..');
const inventoryPath = path.join(
  repoRoot,
  'artifacts',
  'architecture',
  'latest',
  'architecture-inventory.json',
);

export const REQUIRED_EXTERNAL_CONTRACT_DOCS = [
  'docs/gke-ai-service-integration-bible.md',
  'docs/external-service-ingest-spec.md',
  'docs/ai-service-hub-integration-manual.md',
  'docs/external-service-ingest-guide.md',
  'docs/premium-shared-tenant-catalog.md',
];

const GKE_BIBLE_DOC = 'docs/gke-ai-service-integration-bible.md';
const REQUIRED_GKE_BIBLE_CONCEPTS = [
  ['Tenant', 'mentionsTenant'],
  ['service client', 'mentionsServiceClient'],
  ['Redis', 'mentionsRedis'],
  ['mTLS', 'mentionsMtls'],
];

function printFindingList(title, findings) {
  if (!findings.length) return;
  console.error(`\n${title}`);
  for (const finding of findings) {
    console.error(`- ${finding.file}`);
  }
}

export function evaluateArchitectureGuardrails(inventory) {
  const unsafeEnvFallbacks = inventory.unsafeEnvFallbacks ?? [];
  const sharedMongoDefaults = inventory.sharedMongoDefaults ?? [];
  const loosePayloadTypes = inventory.loosePayloadTypes ?? [];
  const tcpOnlyHealthChecks = inventory.tcpOnlyHealthChecks ?? [];
  const externalContractDocs = inventory.externalContractDocs ?? [];
  const externalContractDocsByFile = new Map(
    externalContractDocs.map((doc) => [doc.file, doc]),
  );

  const missingExternalContractDocs = REQUIRED_EXTERNAL_CONTRACT_DOCS
    .filter((file) => externalContractDocsByFile.get(file)?.exists !== true)
    .map((file) => ({ file }));

  const gkeBibleDoc = externalContractDocsByFile.get(GKE_BIBLE_DOC);
  const gkeBibleMissingConcepts = gkeBibleDoc?.exists
    ? REQUIRED_GKE_BIBLE_CONCEPTS
      .filter(([, flag]) => gkeBibleDoc[flag] !== true)
      .map(([label]) => label)
    : REQUIRED_GKE_BIBLE_CONCEPTS.map(([label]) => label);
  const gkeBibleConceptCoverage = {
    status:
      gkeBibleDoc?.exists !== true
        ? 'missing'
        : gkeBibleMissingConcepts.length
          ? 'fail'
          : 'pass',
    missingConcepts: gkeBibleMissingConcepts,
  };

  return {
    failed:
      unsafeEnvFallbacks.length > 0
      || missingExternalContractDocs.length > 0
      || gkeBibleConceptCoverage.status === 'fail',
    unsafeEnvFallbacks,
    missingExternalContractDocs,
    gkeBibleConceptCoverage,
    futureFindings: {
      sharedMongoDefaults,
      loosePayloadTypes,
      tcpOnlyHealthChecks,
    },
  };
}

async function main() {
  if (!existsSync(inventoryPath)) {
    console.error(
      'Architecture inventory is missing. Run `pnpm run architecture:inventory` first.',
    );
    process.exitCode = 1;
    return;
  }

  const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'));

  const result = evaluateArchitectureGuardrails(inventory);

  if (result.unsafeEnvFallbacks.length) {
    printFindingList(
      'Unsafe ALERTS_HOST/ALERTS_PORT fallbacks outside alerts are not allowed after Phase 1:',
      result.unsafeEnvFallbacks,
    );
  }

  if (result.missingExternalContractDocs.length) {
    printFindingList(
      'Required external contract documents are missing:',
      result.missingExternalContractDocs,
    );
  }

  if (result.gkeBibleConceptCoverage.status === 'fail') {
    console.error(
      `\n${GKE_BIBLE_DOC} is missing required concept coverage: ${result.gkeBibleConceptCoverage.missingConcepts.join(', ')}`,
    );
  }

  console.log('Architecture guardrail summary:');
  console.log(`- unsafe env fallbacks: ${result.unsafeEnvFallbacks.length}`);
  console.log(
    `- required external contract docs missing: ${result.missingExternalContractDocs.length}`,
  );
  console.log(
    `- GKE Bible concept coverage: ${result.gkeBibleConceptCoverage.status}`,
  );
  console.log(
    `- shared Mongo default findings: ${result.futureFindings.sharedMongoDefaults.length} (tracked for later phases)`,
  );
  console.log(
    `- loose payload type findings: ${result.futureFindings.loosePayloadTypes.length} (tracked for later phases)`,
  );
  console.log(
    `- TCP-only health check findings: ${result.futureFindings.tcpOnlyHealthChecks.length} (tracked for later phases)`,
  );

  if (result.failed) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
