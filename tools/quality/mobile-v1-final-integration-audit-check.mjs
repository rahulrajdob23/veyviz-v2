#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) {
    throw new Error(message);
  }
}

export function runMobileV1FinalIntegrationAuditCheck() {
  const audit = read('docs/mobile-v1/final-integration-audit.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const externalInputs = read('docs/mobile-v1/external-proof-inputs.md');

  assertIncludes(audit, 'NOT READY.', 'Final audit must not claim readiness.');
  for (const section of [
    'Executive Verdict',
    'Passed Local Gates',
    'Failed Or Incomplete Gates',
    'Web Regression Status',
    'Security Status',
    'Performance Status',
    'Native App Readiness',
    'Remaining Blockers',
    'Required Fixes Before Live Release',
    'Final Release Recommendation',
  ]) {
    assertIncludes(audit, `## ${section}`, `Final audit missing section: ${section}.`);
  }
  for (const blocker of [
    'Real OIDC',
    'Android native WebView Phase 1 screen proof exists on emulator',
    'Real camera/WHEP',
    'FCM/APNs',
    'Storage/export',
    'Pilot tenant',
    'UAT/canary',
    'Data-backed e2e/audit',
  ]) {
    assertIncludes(audit, blocker, `Final audit must list blocker: ${blocker}.`);
  }
  assertIncludes(
    audit,
    'Keep mobile feature flags disabled by default',
    'Final audit must recommend flags remain disabled.',
  );
  assertIncludes(
    audit,
    'full Android auth/media/push/export proof remains pending',
    'Final audit must keep full Android runtime proof as pending after screen proof.',
  );
  assertIncludes(
    audit,
    'iOS requires macOS or an external iOS evidence artifact',
    'Final audit must keep iOS proof as an external platform evidence gap.',
  );
  assertIncludes(
    audit,
    'artifacts/screens/android-emulator/native-phase1-manifest.md',
    'Final audit must reference the Android Phase 1 screen proof manifest.',
  );
  for (const localSecurityProof of [
    'notification deep-link denied paths',
    'WHEP upstream header stripping',
    'tenant/camera-bound WHEP session location checks',
    'playback/export token-confusion denials',
    'exact export job/recording binding',
    'private-storage failure scrubbing',
  ]) {
    assertIncludes(
      audit,
      localSecurityProof,
      `Final audit must mention local security proof: ${localSecurityProof}.`,
    );
  }  assertIncludes(
    audit,
    'hash-backed Stitch source crosswalk',
    'Final audit must state that Android screen proof is hash-backed to exact Stitch assets.',
  );
  if (audit.includes('no authorized Android device/emulator is attached')) {
    throw new Error('Final audit must not contain stale Android no-device wording after emulator proof.');
  }
  assertIncludes(
    releaseGates,
    'Status: not release-ready.',
    'Release gates must still say not release-ready.',
  );
  assertIncludes(
    externalInputs,
    'Status: blocked until operators provide these inputs',
    'External proof inputs must remain parked.',
  );
  return { status: 'passed', checks: 37 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1FinalIntegrationAuditCheck();
    console.log(`mobile-v1-final-integration-audit PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-final-integration-audit FAILED: ${error.message}`);
    process.exit(1);
  }
}
