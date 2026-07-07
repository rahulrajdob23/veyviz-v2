#!/usr/bin/env node
import path from 'node:path';
import {
  compareRequirementIds,
  matrixJsonPath,
  readJson,
  repoRoot,
  writeJson,
} from './lib.mjs';

const manualOverridesV5Path = path.join(
  repoRoot,
  'docs',
  'security',
  'asvs',
  'v5.0.0-L2',
  'manual-overrides.v5.json',
);

function placeholderRecord(controlId) {
  return {
    control_id: controlId,
    status: 'FAIL',
    justification:
      'TODO: Manual evidence is required. Add concrete code references, tests, and artifacts before promoting this control to PASS or N/A.',
    code_references: ['docs/security/asvs/v5.0.0-L2/matrix.json:1'],
    test_coverage_link:
      'docs/security/asvs/v5.0.0-L2/evidence/manual-evidence-template.json',
  };
}

function main() {
  const current = readJson(manualOverridesV5Path);
  const matrix = readJson(matrixJsonPath);
  const existing = new Map(
    (current.requirements || []).map((record) => [record.control_id, record]),
  );

  const unresolved = (matrix.requirements || [])
    .filter((row) => String(row.status).toUpperCase() === 'FAIL')
    .map((row) => row.id_full);

  let added = 0;
  for (const controlId of unresolved) {
    if (!existing.has(controlId)) {
      existing.set(controlId, placeholderRecord(controlId));
      added += 1;
    }
  }

  const requirements = Array.from(existing.values()).sort((left, right) =>
    compareRequirementIds(left.control_id, right.control_id),
  );

  const output = {
    version: 'asvs-v5-manual-evidence-1',
    generated_at_utc: new Date().toISOString(),
    requirements,
  };

  writeJson(manualOverridesV5Path, output);
  console.log(
    `manual backlog generated; added=${added}, total=${requirements.length}, unresolved=${unresolved.length}`,
  );
}

main();
