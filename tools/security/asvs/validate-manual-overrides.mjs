#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  loadPinnedRequirements,
  readJson,
  repoRoot,
} from './lib.mjs';

const manualOverridesV5Path = path.join(
  repoRoot,
  'docs',
  'security',
  'asvs',
  'v5.0.0-L2',
  'manual-overrides.v5.json',
);
const schemaPath = path.join(
  repoRoot,
  'docs',
  'security',
  'asvs',
  'v5.0.0-L2',
  'manual-overrides.schema.json',
);

const controlIdRegex = /^V\d+\.\d+\.\d+$/;
const codeReferenceRegex = /^([^\s:][^\s]*):(\d+)(?::(\d+))?$/;
const testCoverageLinkRegex = /^(https?:\/\/|apps\/|services\/|tools\/|docs\/)/;
const allowedRootKeys = new Set(['version', 'generated_at_utc', 'requirements']);
const allowedRequirementKeys = new Set([
  'control_id',
  'status',
  'justification',
  'code_references',
  'test_coverage_link',
  'evidence_artifacts',
  'reviewed_at_utc',
  'reviewer',
]);

function isIsoDateTime(value) {
  if (typeof value !== 'string' || value.trim().length < 20) return false;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp);
}

function lineInfo(content, lineNumber) {
  const lines = content.split(/\r?\n/);
  return {
    lineCount: lines.length,
    lineText: lines[lineNumber - 1] ?? '',
  };
}

function resolveLocalPath(input) {
  const normalized = input.split('#')[0];
  return path.join(repoRoot, normalized);
}

function validateCodeReference(reference, errors) {
  const match = reference.match(codeReferenceRegex);
  if (!match) {
    errors.push(
      `code_references entry "${reference}" does not match "<file>:<line>[:<column>]"`,
    );
    return;
  }
  const filePath = match[1];
  const lineNumber = Number(match[2]);
  const columnNumber = match[3] ? Number(match[3]) : undefined;
  const absolutePath = path.join(repoRoot, filePath);
  if (!fs.existsSync(absolutePath)) {
    errors.push(`code reference file does not exist: ${filePath}`);
    return;
  }
  const content = fs.readFileSync(absolutePath, 'utf8');
  const { lineCount, lineText } = lineInfo(content, lineNumber);
  if (lineNumber < 1 || lineNumber > lineCount) {
    errors.push(
      `code reference line out of range: ${filePath}:${lineNumber} (max ${lineCount})`,
    );
    return;
  }
  if (
    columnNumber !== undefined &&
    (columnNumber < 1 || columnNumber > lineText.length + 1)
  ) {
    errors.push(
      `code reference column out of range: ${filePath}:${lineNumber}:${columnNumber}`,
    );
  }
}

function validateTestCoverageLink(link, errors) {
  if (typeof link !== 'string' || link.length < 3) {
    errors.push('test_coverage_link must be a non-empty string');
    return;
  }
  if (!testCoverageLinkRegex.test(link)) {
    errors.push(
      `test_coverage_link "${link}" must start with https://, http://, apps/, services/, tools/, or docs/`,
    );
    return;
  }
  if (link.startsWith('http://') || link.startsWith('https://')) {
    return;
  }
  const localPath = resolveLocalPath(link);
  if (!fs.existsSync(localPath)) {
    errors.push(`test_coverage_link target does not exist: ${link}`);
  }
}

function validateArtifacts(artifacts, errors) {
  if (artifacts === undefined) return;
  if (!Array.isArray(artifacts)) {
    errors.push('evidence_artifacts must be an array when provided');
    return;
  }
  for (const artifact of artifacts) {
    if (typeof artifact !== 'string' || artifact.trim().length < 3) {
      errors.push('evidence_artifacts entries must be non-empty strings');
      continue;
    }
    if (artifact.startsWith('http://') || artifact.startsWith('https://')) {
      continue;
    }
    if (
      artifact.startsWith('apps/') ||
      artifact.startsWith('services/') ||
      artifact.startsWith('tools/') ||
      artifact.startsWith('docs/')
    ) {
      const localPath = resolveLocalPath(artifact);
      if (!fs.existsSync(localPath)) {
        errors.push(`evidence artifact does not exist: ${artifact}`);
      }
    }
  }
}

function main() {
  const errors = [];
  const schema = readJson(schemaPath);
  const payload = readJson(manualOverridesV5Path);
  const pinnedRequirements = loadPinnedRequirements();
  const knownControls = new Set(
    pinnedRequirements.map((requirement) => requirement.req_id),
  );

  if (schema?.$id !== 'https://veyviz.local/asvs/manual-overrides.schema.json') {
    errors.push('manual-overrides.schema.json has an unexpected $id value');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    errors.push('manual-overrides.v5.json must be an object');
  }

  for (const key of Object.keys(payload || {})) {
    if (!allowedRootKeys.has(key)) {
      errors.push(`manual-overrides.v5.json contains unsupported key "${key}"`);
    }
  }

  if (payload?.version !== 'asvs-v5-manual-evidence-1') {
    errors.push(
      'version must equal "asvs-v5-manual-evidence-1" in manual-overrides.v5.json',
    );
  }
  if (!isIsoDateTime(payload?.generated_at_utc)) {
    errors.push('generated_at_utc must be an ISO-8601 date-time value');
  }
  if (!Array.isArray(payload?.requirements) || payload.requirements.length === 0) {
    errors.push('requirements must be a non-empty array');
  }

  const seenControls = new Set();
  for (const [index, requirement] of (payload?.requirements || []).entries()) {
    const prefix = `requirements[${index}]`;
    if (!requirement || typeof requirement !== 'object' || Array.isArray(requirement)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }

    for (const key of Object.keys(requirement)) {
      if (!allowedRequirementKeys.has(key)) {
        errors.push(`${prefix} contains unsupported key "${key}"`);
      }
    }

    if (!controlIdRegex.test(requirement.control_id || '')) {
      errors.push(`${prefix}.control_id is invalid: ${requirement.control_id}`);
    } else {
      if (!knownControls.has(requirement.control_id)) {
        errors.push(
          `${prefix}.control_id does not exist in pinned ASVS v5.0.0 L2 requirements: ${requirement.control_id}`,
        );
      }
      if (seenControls.has(requirement.control_id)) {
        errors.push(`${prefix}.control_id is duplicated: ${requirement.control_id}`);
      }
      seenControls.add(requirement.control_id);
    }

    if (!['PASS', 'FAIL', 'N/A'].includes(requirement.status)) {
      errors.push(`${prefix}.status must be one of PASS/FAIL/N/A`);
    }

    const justification = requirement.justification;
    if (typeof justification !== 'string' || justification.length < 30 || justification.length > 2000) {
      errors.push(`${prefix}.justification must be between 30 and 2000 characters`);
    }

    if (!Array.isArray(requirement.code_references) || requirement.code_references.length === 0) {
      errors.push(`${prefix}.code_references must contain at least one entry`);
    } else {
      for (const reference of requirement.code_references) {
        if (typeof reference !== 'string') {
          errors.push(`${prefix}.code_references contains a non-string value`);
          continue;
        }
        validateCodeReference(reference, errors);
      }
    }

    validateTestCoverageLink(requirement.test_coverage_link, errors);
    validateArtifacts(requirement.evidence_artifacts, errors);

    if (
      requirement.reviewed_at_utc !== undefined &&
      !isIsoDateTime(requirement.reviewed_at_utc)
    ) {
      errors.push(`${prefix}.reviewed_at_utc must be an ISO-8601 date-time value`);
    }
    if (
      requirement.reviewer !== undefined &&
      (typeof requirement.reviewer !== 'string' ||
        requirement.reviewer.length < 3 ||
        requirement.reviewer.length > 120)
    ) {
      errors.push(`${prefix}.reviewer must be 3-120 characters when provided`);
    }
  }

  if (errors.length > 0) {
    console.error('manual-overrides.v5.json validation failed:');
    for (const error of errors) {
      console.error(` - ${error}`);
    }
    process.exit(1);
  }

  console.log(
    `manual-overrides.v5.json validated (${payload.requirements.length} records)`,
  );
}

main();
