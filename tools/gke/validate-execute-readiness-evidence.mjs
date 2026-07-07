#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXECUTE_LANE_BLOCKERS } from './validate-phase3-readiness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');
const defaultEvidencePackPath = path.join(
  defaultRepoRoot,
  'docs',
  'gke-execute-readiness-evidence-pack.md',
);

export const REQUIRED_COLUMNS = [
  'Blocked lane',
  'Required operator inputs',
  'Required approvals',
  'Plan-mode command generator',
  'Later execute command category',
  'Evidence artifact path',
  'Rollback/safety check',
  'PASS/FAIL gate before proceeding',
];

const REQUIRED_FIELD_KEYS = [
  'requiredOperatorInputs',
  'requiredApprovals',
  'planModeCommandGenerator',
  'laterExecuteCommandCategory',
  'evidenceArtifactPath',
  'rollbackSafetyCheck',
  'passFailGateBeforeProceeding',
];

const COLUMN_KEY_BY_HEADER = {
  'Blocked lane': 'blockedLane',
  'Required operator inputs': 'requiredOperatorInputs',
  'Required approvals': 'requiredApprovals',
  'Plan-mode command generator': 'planModeCommandGenerator',
  'Later execute command category': 'laterExecuteCommandCategory',
  'Evidence artifact path': 'evidenceArtifactPath',
  'Rollback/safety check': 'rollbackSafetyCheck',
  'PASS/FAIL gate before proceeding': 'passFailGateBeforeProceeding',
};

export function parseEvidenceArgs(argv) {
  const args = {
    mode: null,
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--mode') {
      args.mode = argv[index + 1] ?? null;
      index += 1;
      continue;
    }

    if (value.startsWith('--')) {
      args.errors.push(`unknown option ${value}`);
      continue;
    }

    args.errors.push(`unexpected positional argument ${value}`);
  }

  if (args.mode === 'execute') {
    args.errors.push('Lane 9 refuses --mode execute; this lane validates execute-readiness evidence only');
  } else if (args.mode !== 'plan') {
    args.errors.push('mode must be plan for this lane');
  }

  return args;
}

export async function validateEvidencePack(options = {}) {
  const evidencePackPath = options.evidencePackPath ?? defaultEvidencePackPath;
  let markdown;
  try {
    markdown = await fs.readFile(evidencePackPath, 'utf8');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      checked: [],
      blocked: [],
      skipped: ['execute mode skipped in plan mode'],
      issues: [`unable to read evidence pack at ${evidencePackPath}: ${cause}`],
    };
  }

  const validation = validateEvidencePackMarkdown(markdown);
  const checked = [
    'evidence pack exists',
    `all ${EXECUTE_LANE_BLOCKERS.length} readiness blockers represented`,
    'required operator input fields present',
    'required approval fields present',
    'plan-mode command generator fields present',
    'later execute command category fields present',
    'evidence artifact paths present',
    'rollback/safety checks present',
    'PASS/FAIL gates present',
    'no production readiness claim',
  ];

  return {
    ok: validation.ok,
    checked,
    blocked: EXECUTE_LANE_BLOCKERS,
    skipped: ['execute mode skipped in plan mode', 'real execute evidence attachment skipped until operator artifacts exist'],
    issues: validation.issues,
  };
}

export function validateEvidencePackMarkdown(markdown) {
  const rows = parseEvidenceRows(markdown);
  const rowByLane = new Map(rows.map((row) => [normalizeLane(row.blockedLane), row]));
  const issues = [];

  if (rows.length === 0) {
    issues.push('evidence matrix table is missing or malformed');
  }

  if (/production ready|enterprise ready/i.test(markdown)) {
    issues.push('evidence pack must not claim production ready or enterprise ready status');
  }

  for (const blocker of EXECUTE_LANE_BLOCKERS) {
    const row = rowByLane.get(normalizeLane(blocker.name));
    if (!row) {
      issues.push(`missing evidence row for ${blocker.name}`);
      continue;
    }

    for (const key of REQUIRED_FIELD_KEYS) {
      if (isBlank(row[key])) {
        issues.push(`${blocker.name} lacks ${labelForKey(key)}`);
      }
    }

    if (!/--mode plan/.test(row.planModeCommandGenerator)) {
      issues.push(`${blocker.name} plan-mode command generator must include --mode plan`);
    }

    if (!row.evidenceArtifactPath.includes('artifacts/gke-execute-readiness/<YYYY-MM-DD>/')) {
      issues.push(`${blocker.name} evidence artifact path must use artifacts/gke-execute-readiness/<YYYY-MM-DD>/`);
    }

    if (!/rollback|safety/i.test(row.rollbackSafetyCheck)) {
      issues.push(`${blocker.name} rollback/safety check must name rollback or safety`);
    }

    if (!/PASS/i.test(row.passFailGateBeforeProceeding) || !/(FAIL|BLOCKED)/i.test(row.passFailGateBeforeProceeding)) {
      issues.push(`${blocker.name} PASS/FAIL gate must state both PASS and FAIL or BLOCKED behavior`);
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    rows,
  };
}

export function parseEvidenceRows(markdown) {
  const lines = markdown.split(/\r?\n/);
  const rows = [];
  let columns = null;

  for (const line of lines) {
    const cells = parseMarkdownRow(line);
    if (cells.length === 0) {
      continue;
    }

    if (columns === null && cells.every((cell, index) => cell === REQUIRED_COLUMNS[index])) {
      columns = cells.map((cell) => COLUMN_KEY_BY_HEADER[cell]);
      continue;
    }

    if (columns === null) {
      continue;
    }

    if (cells.every((cell) => /^-+$/.test(cell))) {
      continue;
    }

    if (cells.length !== columns.length) {
      continue;
    }

    rows.push(Object.fromEntries(columns.map((column, index) => [column, cells[index]])));
  }

  return rows;
}

export function formatEvidenceResult(result) {
  if (!result.ok) {
    return [
      'FAIL execute-readiness evidence validation',
      `mode: plan; checked: ${result.checked.length}; skipped: ${result.skipped.length}; blocked: ${result.issues.length}`,
      '',
      '## Failed checks',
      ...result.issues.map((issue) => `- FAIL: ${issue}`),
    ].join('\n');
  }

  return [
    'BLOCKED execute-readiness evidence',
    `mode: plan; checked: ${result.checked.length}; skipped: ${result.skipped.length}; blocked: ${result.blocked.length}`,
    '',
    '# Execute-Readiness Evidence Pack Validation',
    '',
    'This validator reads documentation only. It does not execute cloud, registry, image push, signing, digest capture, IAM, Secret Manager, database, bucket, DNS, Terraform, Kubernetes apply, deployment, media proof, backup, restore, rollback, or pilot actions.',
    '',
    '## PASS checks',
    ...result.checked.map((item) => `- PASS: ${item}`),
    '',
    '## BLOCKED execute lanes',
    ...result.blocked.map((item) => `- BLOCKED: ${item.name} -- ${item.reason}`),
    '',
    '## SKIPPED in plan mode',
    ...result.skipped.map((item) => `- SKIPPED: ${item}`),
    '',
    '## Summary',
    '',
    '- The evidence pack is structurally complete for the current blocked execute lanes.',
    '- All real execute lanes remain blocked until operator-owned inputs, approvals, evidence artifacts, and rollback/safety checks exist outside Git.',
    '- This result is an evidence-readiness checkpoint, not approval to execute.',
  ].join('\n');
}

function parseMarkdownRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
    return [];
  }

  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim().replace(/^`|`$/g, ''));
}

function normalizeLane(value) {
  return value.trim().toLowerCase();
}

function isBlank(value) {
  return !value || /^(?:n\/a|tbd|unknown|pending|-)$/i.test(value.trim());
}

function labelForKey(key) {
  return key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
}

function usage() {
  return [
    'Usage: node tools/gke/validate-execute-readiness-evidence.mjs --mode plan',
    '',
    'This lane refuses execute mode and validates documentation/evidence readiness only.',
  ].join('\n');
}

async function main() {
  const args = parseEvidenceArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL execute-readiness evidence validation');
    for (const issue of args.errors) {
      console.error(`- ${issue}`);
    }
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  const result = await validateEvidencePack();
  const formatted = formatEvidenceResult(result);
  if (!result.ok) {
    console.error(formatted);
    process.exitCode = 1;
    return;
  }

  console.log(formatted);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
