#!/usr/bin/env node
import path from 'node:path';
import {
  compareRequirementIds,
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
const manualOverridesLegacyPath = path.join(
  repoRoot,
  'docs',
  'security',
  'asvs',
  'v5.0.0-L2',
  'manual-overrides.json',
);

function dedupe(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function buildNotes(record) {
  const reviewed = [];
  if (record.reviewer) reviewed.push(`reviewer=${record.reviewer}`);
  if (record.reviewed_at_utc) reviewed.push(`reviewed_at_utc=${record.reviewed_at_utc}`);
  const suffix = reviewed.length > 0 ? ` [${reviewed.join(', ')}]` : '';
  return `${record.justification}${suffix}`;
}

function main() {
  const payload = readJson(manualOverridesV5Path);
  const requirements = (payload.requirements || [])
    .map((record) => ({
      id_full: record.control_id,
      status: record.status,
      evidence: dedupe([
        ...(record.code_references || []),
        record.test_coverage_link,
        ...(record.evidence_artifacts || []),
      ]),
      notes: buildNotes(record),
    }))
    .sort((left, right) => compareRequirementIds(left.id_full, right.id_full));

  writeJson(manualOverridesLegacyPath, { requirements });
  console.log(
    `synced ${requirements.length} records to docs/security/asvs/v5.0.0-L2/manual-overrides.json`,
  );
}

main();
