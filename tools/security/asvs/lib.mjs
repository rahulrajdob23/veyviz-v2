import fs from 'node:fs';
import path from 'node:path';

export const repoRoot = process.cwd();
export const asvsVersion = '5.0.0';
export const asvsLevel = 2;
export const asvsRoot = path.join(repoRoot, 'tools', 'security', 'asvs');
export const pinnedRoot = path.join(asvsRoot, 'pinned', `v${asvsVersion}`);
export const docsRoot = path.join(
  repoRoot,
  'docs',
  'security',
  'asvs',
  `v${asvsVersion}-L${asvsLevel}`,
);
export const evidenceRoot = path.join(docsRoot, 'evidence');
export const manualOverridesPath = path.join(docsRoot, 'manual-overrides.json');
export const matrixJsonPath = path.join(docsRoot, 'matrix.json');
export const matrixMdPath = path.join(docsRoot, 'matrix.md');
export const matrixCsvPath = path.join(docsRoot, 'matrix.csv');
export const manifestPath = path.join(pinnedRoot, 'manifest.json');
export const flatJsonPath = path.join(
  pinnedRoot,
  'OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json',
);
export const coverageMapPath = path.join(asvsRoot, 'coverage-map.json');

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

export function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function writeText(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${value.endsWith('\n') ? value : `${value}\n`}`, 'utf8');
}

export function requirementNumericId(reqId) {
  return reqId.replace(/^V/, '');
}

export function compareRequirementIds(left, right) {
  const leftParts = requirementNumericId(left).split('.').map(Number);
  const rightParts = requirementNumericId(right).split('.').map(Number);
  const maxLength = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < maxLength; index += 1) {
    const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function loadPinnedManifest() {
  return readJson(manifestPath);
}

export function loadPinnedRequirements(level = asvsLevel) {
  const data = readJson(flatJsonPath);
  return (data.requirements ?? [])
    .filter((requirement) => Number(requirement.L) <= level)
    .sort((left, right) => compareRequirementIds(left.req_id, right.req_id));
}

export function loadCoverageMap() {
  return readJson(coverageMapPath);
}

export function loadManualOverrides() {
  if (!fs.existsSync(manualOverridesPath)) {
    return { requirements: [] };
  }
  return readJson(manualOverridesPath);
}

function dedupe(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function getAutomationCoverage(coverageMap) {
  const byRequirement = new Map();
  for (const suite of coverageMap.suites ?? []) {
    for (const check of suite.checks ?? []) {
      for (const requirementId of check.requirements ?? []) {
        const existing = byRequirement.get(requirementId) ?? [];
        existing.push({
          suiteId: suite.id,
          suiteName: suite.name,
          checkName: check.name,
          notes: check.notes ?? '',
          codeRefs: check.codeRefs ?? [],
        });
        byRequirement.set(requirementId, existing);
      }
    }
  }
  return byRequirement;
}

function indexEvidence(evidenceBundle) {
  const index = new Map();
  for (const suite of evidenceBundle?.suites ?? []) {
    for (const result of suite.results ?? []) {
      index.set(`${suite.suite}.${result.name}`, result);
    }
  }
  return index;
}

function mergeEvidenceStrings(previousEvidence, automationRefs) {
  return dedupe([...(previousEvidence ?? []), ...automationRefs]);
}

function defaultManualRow(automationRefs, previousRow) {
  if (previousRow) {
    return {
      status: previousRow.status ?? 'FAIL',
      notes:
        previousRow.notes ??
        'Manual verification or remediation is still required for this requirement.',
      evidence: previousRow.evidence ?? [],
    };
  }

  if (automationRefs.length > 0) {
    return {
      status: 'FAIL',
      notes: 'Automated coverage exists, but no evidence run has been recorded yet.',
      evidence: [],
    };
  }

  return {
    status: 'FAIL',
    notes: 'No project-specific evidence is mapped yet. Manual verification or remediation is required.',
    evidence: [],
  };
}

function summarize(rows) {
  const summary = {
    total: rows.length,
    pass: 0,
    fail: 0,
    na: 0,
    automated: 0,
    manualOnly: 0,
  };

  for (const row of rows) {
    const normalizedStatus = String(row.status || '').toUpperCase();
    if (normalizedStatus === 'PASS') summary.pass += 1;
    if (normalizedStatus === 'FAIL') summary.fail += 1;
    if (normalizedStatus === 'N/A') summary.na += 1;
    if ((row.covered_by ?? []).length > 0) summary.automated += 1;
    else summary.manualOnly += 1;
  }

  return summary;
}

function csvEscape(value) {
  const text = Array.isArray(value) ? value.join(' | ') : String(value ?? '');
  if (text.includes('"') || text.includes(',') || text.includes('\n')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildMatrix({ coverageMap, evidenceBundle, manualOverrides }) {
  const requirements = loadPinnedRequirements(asvsLevel);
  const previousRows = new Map(
    (manualOverrides?.requirements ?? []).map((row) => [row.id_full, row]),
  );
  const automationCoverage = getAutomationCoverage(coverageMap);
  const evidenceIndex = indexEvidence(evidenceBundle);
  const evidenceRef =
    evidenceBundle?.artifactPath?.replace(/\\/g, '/') ??
    `docs/security/asvs/v${asvsVersion}-L${asvsLevel}/evidence/automated-latest.json`;

  const rows = requirements.map((requirement) => {
    const previousRow = previousRows.get(requirement.req_id);
    const automationRefs = automationCoverage.get(requirement.req_id) ?? [];
    const seed = defaultManualRow(automationRefs, previousRow);

    let status = seed.status;
    let notes = seed.notes;
    let evidence = [...seed.evidence];

    if (automationRefs.length > 0) {
      const results = automationRefs
        .map((automationRef) => ({
          ...automationRef,
          result: evidenceIndex.get(`${automationRef.suiteId}.${automationRef.checkName}`),
        }))
        .filter((entry) => entry.result);

      if (results.length > 0) {
        const allPassed = results.every((entry) => entry.result.ok);
        status = allPassed ? 'PASS' : 'FAIL';
        notes = allPassed
          ? 'Satisfied by automated verification.'
          : 'Automated verification currently fails for one or more mapped checks.';
        evidence = mergeEvidenceStrings(
          previousRow?.evidence ?? [],
          results.flatMap((entry) => [
            `${evidenceRef}#${entry.suiteId}.${entry.checkName}`,
            ...entry.codeRefs,
          ]),
        );
      }
    }

    return {
      id_full: requirement.req_id,
      id_numeric: requirementNumericId(requirement.req_id),
      level: Number(requirement.L),
      chapter_id: requirement.chapter_id,
      chapter_name: requirement.chapter_name,
      section_id: requirement.section_id,
      section_name: requirement.section_name,
      description: requirement.req_description,
      status,
      covered_by: automationRefs.map((ref) => `${ref.suiteId}.${ref.checkName}`),
      evidence,
      notes,
    };
  });

  return {
    asvs_version: asvsVersion,
    level: asvsLevel,
    generated_at_utc: new Date().toISOString(),
    evidence_artifact:
      evidenceBundle?.artifactPath?.replace(/\\/g, '/') ?? undefined,
    summary: summarize(rows),
    requirements: rows,
  };
}

export function renderMarkdown(matrix) {
  const lines = [
    `# OWASP ASVS v${matrix.asvs_version} Level ${matrix.level} Matrix`,
    '',
    `Generated: ${matrix.generated_at_utc}`,
    '',
    `Summary: total=${matrix.summary.total}, pass=${matrix.summary.pass}, fail=${matrix.summary.fail}, n/a=${matrix.summary.na}, automated=${matrix.summary.automated}, manual-only=${matrix.summary.manualOnly}`,
    '',
    '| ID | Level | Status | Covered By | Evidence | Notes |',
    '| --- | --- | --- | --- | --- | --- |',
  ];

  for (const row of matrix.requirements) {
    lines.push(
      `| ${row.id_numeric} | L${row.level} | ${row.status} | ${(row.covered_by ?? []).join('<br>')} | ${(row.evidence ?? []).join('<br>')} | ${String(row.notes ?? '').replace(/\|/g, '\\|')} |`,
    );
  }

  return lines.join('\n');
}

export function renderCsv(matrix) {
  const lines = [
    [
      'id_full',
      'id_numeric',
      'level',
      'chapter_id',
      'section_id',
      'status',
      'covered_by',
      'evidence',
      'notes',
      'description',
    ]
      .map(csvEscape)
      .join(','),
  ];

  for (const row of matrix.requirements) {
    lines.push(
      [
        row.id_full,
        row.id_numeric,
        row.level,
        row.chapter_id,
        row.section_id,
        row.status,
        row.covered_by,
        row.evidence,
        row.notes,
        row.description,
      ]
        .map(csvEscape)
        .join(','),
    );
  }

  return lines.join('\n');
}
