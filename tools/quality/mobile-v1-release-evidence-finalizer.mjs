#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const REQUIRED_EVIDENCE_REFS = {
  endpointEvidence: 'artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json',
  loadEvidence: 'artifact:artifacts/mobile-v1/load-evidence/run/summary.json',
  uatEvidence: 'artifact:artifacts/mobile-v1/uat-evidence/run/summary.json',
  observabilityEvidence: 'artifact:artifacts/mobile-v1/observability-evidence/run/summary.json',
  canaryEvidence: 'artifact:artifacts/mobile-v1/canary-evidence/run/summary.json',
  webRegressionEvidence: 'artifact:artifacts/mobile-v1/web-regression/run/summary.json',
  nativeDeviceEvidence: 'artifact:artifacts/mobile-v1/native-device/run/summary.json',
  mediaEvidence: 'artifact:artifacts/mobile-v1/media/run/summary.json',
  pushEvidence: 'artifact:artifacts/mobile-v1/push/run/summary.json',
  storageExportEvidence: 'artifact:artifacts/mobile-v1/storage-export/run/summary.json',
  rollbackEvidence: 'artifact:artifacts/mobile-v1/rollback/run/summary.json',
};

const REQUIRED_EVIDENCE_AREAS = Object.keys(REQUIRED_EVIDENCE_REFS);

const REQUIRED_DOD_IDS = Array.from({ length: 13 }, (_, index) => index + 1);

const REQUIRED_SUMMARY_ARRAY_FIELDS = ['roles', 'devices', 'requestIds', 'auditIds', 'redactions'];
const MAX_EVIDENCE_BYTES = 1024 * 1024;

const FORBIDDEN_PATTERNS = [
  /bearer\s+[a-z0-9._-]+/i,
  /refresh[_-]?token/i,
  /stream[_-]?token/i,
  /push[_-]?token/i,
  /rtsp:\/\//i,
  /mediamtx/i,
  /signed[_-]?url/i,
  /bucket(Name)?\s*[:=]/i,
  /object(Key)?\s*[:=]/i,
  /file:\/\//i,
  /raw plate/i,
  /private media/i,
  /provider payload/i,
  /raw production payload/i,
  /\/web-api/i,
  /\/api\/media/i,
  /secret/i,
  /password/i,
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectStrings(value, result = []) {
  if (typeof value === 'string') result.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, result));
  else if (isObject(value)) Object.values(value).forEach((item) => collectStrings(item, result));
  return result;
}

function safeRef(value) {
  const ref = typeof value === 'string' ? value.trim() : '';
  const prefix = ['artifact:artifacts/mobile-v1/', 'evidence://mobile-v1/', 'ticket://mobile-v1/'].find((candidate) => ref.startsWith(candidate));
  if (!prefix) return false;
  const tail = ref.slice(prefix.length);
  if (tail.length < 3) return false;
  if (tail.includes('://') || tail.includes('\\') || tail.includes('..')) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*[A-Za-z0-9]$/u.test(tail)) return false;
  return !FORBIDDEN_PATTERNS.some((pattern) => pattern.test(tail));
}

function parseTimestamp(value, label, errors) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)) {
    errors.push(`${label} must be an ISO-8601 UTC timestamp`);
    return null;
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    errors.push(`${label} must be a valid timestamp`);
    return null;
  }
  return timestamp;
}

function validateWindow(window, errors, label = 'window') {
  if (!isObject(window)) {
    errors.push(`${label} is required`);
    return null;
  }
  const startedAt = parseTimestamp(window.startedAt, `${label}.startedAt`, errors);
  const endedAt = parseTimestamp(window.endedAt, `${label}.endedAt`, errors);
  if (startedAt !== null && endedAt !== null && startedAt > endedAt) {
    errors.push(`${label}.startedAt must not be after ${label}.endedAt`);
  }
  return { startedAt, endedAt };
}

function validateEvidenceRefs(refs, errors) {
  if (!isObject(refs)) {
    errors.push('evidenceRefs is required');
    return;
  }
  for (const area of REQUIRED_EVIDENCE_AREAS) {
    const expected = REQUIRED_EVIDENCE_REFS[area];
    if (refs[area] !== expected) {
      errors.push(`evidenceRefs.${area} must be exact final bundle artifact ref ${expected}`);
    } else if (!safeRef(refs[area])) {
      errors.push(`evidenceRefs.${area} must be a safe final bundle artifact ref`);
    }
  }
}

function validateDodRows(rows, errors) {
  if (!Array.isArray(rows)) {
    errors.push('dodRows must be an array');
    return;
  }
  const counts = new Map();
  for (const row of rows) {
    const id = Number(row?.id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const [id, count] of counts) {
    if (count > 1) errors.push(`dodRows row ${id} must be unique`);
  }
  if (rows.length !== REQUIRED_DOD_IDS.length) {
    errors.push(`dodRows must contain exactly ${REQUIRED_DOD_IDS.length} rows`);
  }
  for (const id of REQUIRED_DOD_IDS) {
    const row = rows.find((item) => Number(item?.id) === id);
    if (!row) {
      errors.push(`dodRows missing row ${id}`);
      continue;
    }
    if (row.status !== 'passed') {
      errors.push(`dodRows row ${id} must be passed`);
    }
    if (!Array.isArray(row.evidenceRefs) || row.evidenceRefs.length === 0) {
      errors.push(`dodRows row ${id} must include evidenceRefs`);
    } else {
      if (!row.evidenceRefs.some((ref) => typeof ref === 'string' && ref.startsWith('artifact:'))) {
        errors.push(`dodRows row ${id} must include an artifact evidence ref`);
      }
      for (const ref of row.evidenceRefs) {
        if (!safeRef(ref)) errors.push(`dodRows row ${id} has unsafe evidence ref: ${ref}`);
      }
    }
  }
}

function artifactPathFromRef(ref, artifactRoot, label, errors) {
  if (typeof ref !== 'string' || !ref.startsWith('artifact:') || !safeRef(ref)) {
    errors.push(`${label} must be a safe artifact ref`);
    return null;
  }
  const root = path.resolve(artifactRoot);
  const target = path.resolve(root, ref.slice('artifact:'.length));
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    errors.push(`${label} resolves outside the evidence root`);
    return null;
  }
  return target;
}

function readEvidenceArtifact(ref, artifactRoot, label, errors) {
  const target = artifactPathFromRef(ref, artifactRoot, label, errors);
  if (!target) return null;
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    errors.push(`${label} artifact does not exist: ${ref}`);
    return null;
  }
  if (fs.statSync(target).size > MAX_EVIDENCE_BYTES) {
    errors.push(`${label} artifact exceeds ${MAX_EVIDENCE_BYTES} bytes`);
    return null;
  }
  try {
    const artifact = JSON.parse(fs.readFileSync(target, 'utf8'));
    if (!isObject(artifact)) {
      errors.push(`${label} artifact must contain a JSON object`);
      return null;
    }
    return artifact;
  } catch (error) {
    errors.push(`${label} artifact is not valid JSON: ${error.message}`);
    return null;
  }
}

function approved(value) {
  if (typeof value === 'string') return value.trim().length > 0;
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.trim().length > 0);
}

function validateArtifactContent(artifact, label, errors) {
  for (const text of collectStrings(artifact)) {
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.test(text)) errors.push(`${label} forbidden evidence content matched ${pattern}: ${text.slice(0, 80)}`);
    }
  }
}

function validateArtifactIdentity(artifact, manifest, label, errors) {
  if (artifact.runId !== manifest.runId) errors.push(`${label}.runId must match manifest.runId`);
  if (artifact.environment !== manifest.environment) errors.push(`${label}.environment must match manifest.environment`);
  validateWindow(artifact.window, errors, `${label}.window`);
  if (artifact.window?.startedAt !== manifest.window?.startedAt || artifact.window?.endedAt !== manifest.window?.endedAt) {
    errors.push(`${label}.window must exactly match the manifest window`);
  }
  if (!approved(artifact.approvedBy)) errors.push(`${label}.approvedBy is required`);
}

function validateEvidenceArtifacts(manifest, artifactRoot, errors) {
  for (const area of REQUIRED_EVIDENCE_AREAS) {
    const ref = manifest.evidenceRefs?.[area];
    if (ref !== REQUIRED_EVIDENCE_REFS[area]) continue;
    const label = `evidenceRefs.${area}`;
    const artifact = readEvidenceArtifact(ref, artifactRoot, label, errors);
    if (!artifact) continue;
    validateArtifactIdentity(artifact, manifest, label, errors);
    if (artifact.result !== 'passed') errors.push(`${label}.result must be passed`);
    if (typeof artifact.tenantAlias !== 'string' || !artifact.tenantAlias.trim()) errors.push(`${label}.tenantAlias is required`);
    if (typeof artifact.owner !== 'string' || !artifact.owner.trim()) errors.push(`${label}.owner is required`);
    for (const field of REQUIRED_SUMMARY_ARRAY_FIELDS) {
      if (!Array.isArray(artifact[field])) errors.push(`${label}.${field} must be an array`);
    }
    validateArtifactContent(artifact, label, errors);
  }

  for (const row of Array.isArray(manifest.dodRows) ? manifest.dodRows : []) {
    const id = Number(row?.id);
    for (const ref of Array.isArray(row?.evidenceRefs) ? row.evidenceRefs.filter((value) => typeof value === 'string' && value.startsWith('artifact:')) : []) {
      const label = `dodRows row ${id}`;
      const artifact = readEvidenceArtifact(ref, artifactRoot, label, errors);
      if (!artifact) continue;
      validateArtifactIdentity(artifact, manifest, label, errors);
      if (Number(artifact.id) !== id) errors.push(`${label} artifact id must match row id`);
      if (artifact.status !== 'passed' && artifact.result !== 'passed') errors.push(`${label} artifact must be passed`);
      validateArtifactContent(artifact, label, errors);
    }
  }
}

export function validateMobileV1ReleaseEvidenceManifest(manifest, { artifactRoot = repoRoot, requireArtifacts = true } = {}) {
  const errors = [];
  if (!isObject(manifest)) return { ok: false, errors: ['manifest must be an object'] };

  if (manifest.suite !== 'mobile-v1-release-evidence-final') errors.push('suite must be mobile-v1-release-evidence-final');
  if (typeof manifest.runId !== 'string' || !manifest.runId.trim()) errors.push('runId is required');
  if (!['staging', 'production'].includes(manifest.environment)) errors.push('environment must be staging or production');
  if (!['hold', 'advance', 'rollback'].includes(manifest.decision)) errors.push('decision must be hold, advance, or rollback');
  if (manifest.status !== 'passed') errors.push('status must be passed for final release evidence');

  validateWindow(manifest.window, errors);
  validateEvidenceRefs(manifest.evidenceRefs, errors);
  validateDodRows(manifest.dodRows, errors);

  const checks = manifest.checks;
  if (!isObject(checks)) {
    errors.push('checks object is required');
  } else {
    for (const check of [
      'allDodRowsPassed',
      'sameWindowEvidence',
      'webRegressionPassed',
      'tenantIsolationPassed',
      'auditReadbackPassed',
      'loadPassed',
      'uatPassed',
      'canaryRollbackReady',
      'secretsRedacted',
      'noGoConditionsAbsent',
    ]) {
      if (checks[check] !== true) errors.push(`checks.${check} must be true`);
    }
  }

  for (const text of collectStrings(manifest)) {
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.test(text)) {
        errors.push(`forbidden evidence content matched ${pattern}: ${text.slice(0, 80)}`);
      }
    }
  }

  if (requireArtifacts) validateEvidenceArtifacts(manifest, artifactRoot, errors);

  return { ok: errors.length === 0, errors };
}

function goodManifest() {
  const evidenceRefs = { ...REQUIRED_EVIDENCE_REFS };
  return {
    suite: 'mobile-v1-release-evidence-final',
    runId: 'mobile-v1-final-20260709-1200',
    environment: 'staging',
    status: 'passed',
    decision: 'hold',
    window: { startedAt: '2026-07-09T12:00:00.000Z', endedAt: '2026-07-09T13:00:00.000Z' },
    evidenceRefs,
    dodRows: REQUIRED_DOD_IDS.map((id) => ({
      id,
      status: 'passed',
      evidenceRefs: [`artifact:artifacts/mobile-v1/release-final/dod-${id}.json`],
    })),
    checks: {
      allDodRowsPassed: true,
      sameWindowEvidence: true,
      webRegressionPassed: true,
      tenantIsolationPassed: true,
      auditReadbackPassed: true,
      loadPassed: true,
      uatPassed: true,
      canaryRollbackReady: true,
      secretsRedacted: true,
      noGoConditionsAbsent: true,
    },
  };
}

export function runSelfTest() {
  const artifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-mobile-v1-finalizer-'));
  try {
    const manifest = goodManifest();
    for (const ref of Object.values(REQUIRED_EVIDENCE_REFS)) {
      const target = path.resolve(artifactRoot, ref.slice('artifact:'.length));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `${JSON.stringify({
        runId: manifest.runId,
        environment: manifest.environment,
        window: manifest.window,
        tenantAlias: 'pilot-tenant',
        roles: ['operator'],
        devices: ['test-device'],
        requestIds: ['req-redacted'],
        auditIds: ['audit-redacted'],
        result: 'passed',
        redactions: ['validated'],
        owner: 'release-owner',
        approvedBy: ['release-approver'],
      }, null, 2)}\n`);
    }
    for (const row of manifest.dodRows) {
      const target = path.resolve(artifactRoot, row.evidenceRefs[0].slice('artifact:'.length));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `${JSON.stringify({
        id: row.id,
        runId: manifest.runId,
        environment: manifest.environment,
        window: manifest.window,
        status: 'passed',
        approvedBy: ['release-approver'],
      }, null, 2)}\n`);
    }
    const good = validateMobileV1ReleaseEvidenceManifest(manifest, { artifactRoot });
    if (!good.ok) throw new Error(`valid manifest failed: ${good.errors.join('; ')}`);
    const badManifest = structuredClone(manifest);
    badManifest.dodRows.push({ ...badManifest.dodRows[0], status: 'failed' });
    badManifest.window = { startedAt: '2026-07-09T14:00:00.000Z', endedAt: '2026-07-09T13:00:00.000Z' };
    const bad = validateMobileV1ReleaseEvidenceManifest(badManifest, { artifactRoot });
    if (bad.ok) throw new Error('invalid manifest unexpectedly passed');
    return { status: 'passed', checks: 58 };
  } finally {
    fs.rmSync(artifactRoot, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const options = { manifest: '', selfTest: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--manifest') options.manifest = argv[++index] ?? '';
    else if (arg === '--self-test') options.selfTest = true;
  }
  return options;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.selfTest) {
      const result = runSelfTest();
      console.log(`mobile-v1-release-evidence-finalizer self-test PASSED (${result.checks} checks)`);
    } else if (options.manifest) {
      const manifest = JSON.parse(fs.readFileSync(path.resolve(repoRoot, options.manifest), 'utf8'));
      const result = validateMobileV1ReleaseEvidenceManifest(manifest);
      if (!result.ok) throw new Error(result.errors.join('; '));
      console.log('mobile-v1-release-evidence-finalizer PASSED');
    } else {
      throw new Error('Usage: node tools/quality/mobile-v1-release-evidence-finalizer.mjs --self-test OR --manifest <path>');
    }
  } catch (error) {
    console.error(`mobile-v1-release-evidence-finalizer FAILED: ${error.message}`);
    process.exit(1);
  }
}
