#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
export const DEFAULT_WORKLIST_PATH = path.join(
  repoRoot,
  'artifacts/tenant-isolation-audit-20260624-071102/WORKLIST.md',
);

const EXPECTED_IDS = Array.from(
  { length: 26 },
  (_, index) => `TI-${String(index + 1).padStart(3, '0')}`,
);
const STATUS_TOKENS = ['PASS', 'PARTIAL', 'DEFERRED'];
const REQUIRED_CLOSURE_TERMS = ['DEFERRED', 'strict', 'load', 'UAT'];

function splitMarkdownRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function parseWorklist(markdown) {
  return markdown
    .split(/\r?\n/)
    .filter((line) => /^\|\s*TI-\d{3}\s*\|/.test(line))
    .map((line) => {
      const cells = splitMarkdownRow(line);
      const [id, boundary, invariant, evidence, status] = cells;
      return { id, boundary, invariant, evidence, status, cells, line };
    });
}

function statusKinds(status) {
  const upper = status.toUpperCase();
  return STATUS_TOKENS.filter((token) => new RegExp(`\\b${token}\\b`).test(upper));
}

function deferredHasConcreteBlocker(row) {
  const concreteBlockers = [
    /\bDocker(?: Desktop)?\b[\s\S]*\b(engine|daemon|not reachable|unavailable|missing)\b/i,
    /\bk6\b[\s\S]*\b(unavailable|missing|not reachable|required)\b/i,
    /\bload(?:-test)?\s+(runner|preflight|scenarios?)\b/i,
    /\b(Indian Oil|indian-oil-corp|Bhive|bhive-workspace|Indian Oil\/Bhive)\b[\s\S]*\b(topology|connectors?|connector proof|operational)\b/i,
    /\b(no|missing)\s+operational\s+topology\/connectors?\b/i,
    /\bconnector(?:\s+package)?\s+redeploy\b/i,
    /\breal\s+(?:connector|browser|device|user|credential|media|load)\b[\s\S]*\bUAT\b/i,
    /\b(four-tenant|browser playback|live command propagation|product)\s+UAT\b/i,
    /\bhuman-approved production exception\b[\s\S]*\bscope\b[\s\S]*\bexpiry\b/i,
  ];
  return concreteBlockers.some((pattern) => pattern.test(row.status));
}

function validateClosureRule(markdown, errors) {
  const match = markdown.match(/## Closure Rule[\s\S]*$/);
  if (!match) {
    errors.push('Closure Rule section is required.');
    return;
  }
  const closure = match[0];
  for (const term of REQUIRED_CLOSURE_TERMS) {
    if (!new RegExp(term, 'i').test(closure)) {
      errors.push(`Closure Rule must mention ${term}.`);
    }
  }
  if (!/Do not call .*complete/i.test(closure)) {
    errors.push('Closure Rule must explicitly say not to call the tenant-isolation goal complete.');
  }
  if (
    !/every\s+`?PARTIAL`?\s+or\s+`?DEFERRED`?\s+row[\s\S]*(converted to|becomes)\s+`?PASS`?[\s\S]*human-approved production exception[\s\S]*scope[\s\S]*expiry/i.test(
      closure,
    )
  ) {
    errors.push(
      'Closure Rule: partial/deferred rows must be closed or approved exception must record scope and expiry.',
    );
  }
  if (!/check:tenant-isolation:release-gate:strict[\s\S]*passes/i.test(closure)) {
    errors.push('Closure Rule: strict gate must pass before completion.');
  }
  if (!/load-test preflight[\s\S]*load scenarios run/i.test(closure)) {
    errors.push('Closure Rule: load-test preflight and selected load scenarios must run.');
  }
  if (
    !/(?:four-tenant product|operational tenant product) UAT[\s\S]*real users[\s\S]*operational topology/i.test(
      closure,
    )
  ) {
    errors.push(
      'Closure Rule: operational tenant product UAT must run with real users and operational topology.',
    );
  }
}

export function validateWorklist(markdown) {
  const errors = [];
  const rows = parseWorklist(markdown);
  const ids = rows.map((row) => row.id);
  const idSet = new Set(ids);

  if (rows.length !== EXPECTED_IDS.length) {
    errors.push(`Worklist expected 26 rows but found ${rows.length}.`);
  }

  rows.forEach((row, index) => {
    const expectedId = EXPECTED_IDS[index];
    if (expectedId && row.id !== expectedId) {
      errors.push(`${expectedId} must appear at row ${index + 1}; found ${row.id}.`);
    }
  });

  for (const expectedId of EXPECTED_IDS) {
    if (!idSet.has(expectedId)) {
      errors.push(`Worklist is missing ${expectedId}.`);
    }
  }

  for (const id of ids) {
    if (!EXPECTED_IDS.includes(id)) {
      errors.push(`Worklist contains unexpected id ${id}.`);
    }
  }

  for (const id of ids.filter((value, index) => ids.indexOf(value) !== index)) {
    errors.push(`Worklist contains duplicate id ${id}.`);
  }

  for (const row of rows) {
    if (row.cells.length !== 5) {
      errors.push(
        `${row.id}: worklist rows must have exactly 5 table cells; found ${row.cells.length}.`,
      );
    }

    for (const fieldName of ['boundary', 'invariant', 'evidence', 'status']) {
      if (!row[fieldName]) {
        errors.push(`${row.id}: ${fieldName} must not be empty.`);
      }
    }

    const kinds = statusKinds(row.status);
    if (!kinds.length) {
      errors.push(`${row.id}: status must include PASS, PARTIAL, or DEFERRED.`);
      continue;
    }

    if (kinds.includes('DEFERRED') && !deferredHasConcreteBlocker(row)) {
      errors.push(`${row.id}: deferred status must name a concrete blocker.`);
    }
  }

  const ti006 = rows.find((row) => row.id === 'TI-006');
  if (
    ti006 &&
    !/x-veyviz-ingest-edge-proof/.test([ti006.invariant, ti006.evidence, ti006.status].join(' '))
  ) {
    errors.push(
      'TI-006 must mention x-veyviz-ingest-edge-proof so trusted ingest edge proof stays in the audit ledger.',
    );
  }

  validateClosureRule(markdown, errors);

  return { errors, rows };
}

export function summarizeRows(rows) {
  return {
    partial: rows.filter((row) => statusKinds(row.status).includes('PARTIAL')).length,
    deferred: rows.filter((row) => statusKinds(row.status).includes('DEFERRED')).length,
  };
}

function main() {
  const arg = process.argv[2];
  if (arg === '--help' || arg === '-h') {
    console.log(`Tenant isolation worklist check

Usage:
  node tools/security/check-tenant-isolation-worklist.mjs [worklist-path]

Default:
  ${path.relative(repoRoot, DEFAULT_WORKLIST_PATH)}
`);
    return;
  }

  const worklistPath = arg ? path.resolve(arg) : DEFAULT_WORKLIST_PATH;
  const markdown = readFileSync(worklistPath, 'utf8');
  const result = validateWorklist(markdown);

  if (result.errors.length) {
    console.error('Tenant isolation worklist check failed:');
    for (const error of result.errors) {
      console.error(`- ${error}`);
    }
    process.exit(1);
  }

  const summary = summarizeRows(result.rows);
  console.log(
    `Tenant isolation worklist check passed (${result.rows.length} rows, ${summary.partial} partial, ${summary.deferred} deferred).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
