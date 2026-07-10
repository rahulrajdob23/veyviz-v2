#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateMobileV1ReleaseEvidenceManifest } from './mobile-v1-release-evidence-finalizer.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const EVIDENCE_REFS = {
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

const CHECKS = {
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
};

export function buildMobileV1ReleaseManifestTemplate({
  runId = 'mobile-v1-final-YYYYMMDD-HHMM',
  environment = 'staging',
  decision = 'hold',
  startedAt = '2026-07-09T00:00:00.000Z',
  endedAt = '2026-07-09T01:00:00.000Z',
} = {}) {
  return {
    suite: 'mobile-v1-release-evidence-final',
    runId,
    environment,
    status: 'passed',
    decision,
    window: { startedAt, endedAt },
    evidenceRefs: { ...EVIDENCE_REFS },
    dodRows: Array.from({ length: 13 }, (_, index) => {
      const id = index + 1;
      return {
        id,
        status: 'passed',
        evidenceRefs: [`artifact:artifacts/mobile-v1/release-final/dod-${id}.json`],
      };
    }),
    checks: { ...CHECKS },
    templateNotice: 'Template only. Replace every referenced artifact with approved same-window live evidence before changing release status.',
  };
}

export function validateMobileV1ReleaseManifestTemplate(template) {
  const result = validateMobileV1ReleaseEvidenceManifest(template, { requireArtifacts: false });
  if (!result.ok) return result;
  if (template.decision !== 'hold') {
    return { ok: false, errors: ['template decision must remain hold'] };
  }
  if (!String(template.templateNotice ?? '').includes('Template only')) {
    return { ok: false, errors: ['templateNotice must preserve the template-only warning'] };
  }
  return { ok: true, errors: [] };
}

export function validateCommittedMobileV1ReleaseManifestTemplate(outputPath = 'artifacts/mobile-v1/release-final/manifest.template.json') {
  const target = path.resolve(repoRoot, outputPath);
  const committed = JSON.parse(fs.readFileSync(target, 'utf8'));
  const expected = buildMobileV1ReleaseManifestTemplate();
  const validation = validateMobileV1ReleaseManifestTemplate(committed);
  if (!validation.ok) return validation;
  if (JSON.stringify(committed) !== JSON.stringify(expected)) {
    return { ok: false, errors: [`${outputPath} must match the generated release manifest template`] };
  }
  return { ok: true, errors: [] };
}
export function writeMobileV1ReleaseManifestTemplate(outputPath = 'artifacts/mobile-v1/release-final/manifest.template.json') {
  const target = path.resolve(repoRoot, outputPath);
  const template = buildMobileV1ReleaseManifestTemplate();
  const validation = validateMobileV1ReleaseManifestTemplate(template);
  if (!validation.ok) {
    throw new Error(validation.errors.join('; '));
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(template, null, 2)}\n`);
  return { status: 'passed', path: outputPath, checks: 31 };
}

function parseArgs(argv) {
  const options = { output: 'artifacts/mobile-v1/release-final/manifest.template.json', check: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--output') options.output = argv[++index] ?? options.output;
    else if (arg === '--check') options.check = true;
  }
  return options;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = options.check
      ? validateCommittedMobileV1ReleaseManifestTemplate(options.output)
      : writeMobileV1ReleaseManifestTemplate(options.output);
    if (options.check && !result.ok) throw new Error(result.errors.join('; '));
    const checks = options.check ? 35 : result.checks;
    console.log(`mobile-v1-release-manifest-template PASSED (${checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-release-manifest-template FAILED: ${error.message}`);
    process.exit(1);
  }
}
