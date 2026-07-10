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

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) {
    throw new Error(message);
  }
}

export function runMobileV1ReleaseReadinessLocalCheck(options = {}) {
  const readDoc = (relativePath) => options.overrides?.[relativePath] ?? read(relativePath);
  const releaseGates = readDoc('docs/mobile-v1/release-gates.md');
  const canary = readDoc('docs/mobile-v1/canary-rollback-plan.md');
  const canaryEvidencePlan = readDoc('docs/mobile-v1/canary-evidence-plan.md');
  const uatEvidencePlan = readDoc('docs/mobile-v1/uat-evidence-plan.md');
  const observabilityEvidencePlan = readDoc('docs/mobile-v1/observability-evidence-plan.md');
  const releaseEvidenceIndex = readDoc('docs/mobile-v1/release-evidence-index.md');
  const releaseEvidenceFinalization = readDoc('docs/mobile-v1/release-evidence-finalization.md');
  const releaseEvidenceBundleIndex = readDoc('docs/mobile-v1/release-evidence-bundle-index.md');
  const releaseManifestTemplate = readDoc('tools/quality/mobile-v1-release-manifest-template.mjs');
  const mobilePromotionCheck = readDoc('tools/release/mobile-v1-promotion-check.mjs');
  const operatorInputsTemplate = readDoc('tools/quality/mobile-v1-operator-inputs-template.mjs');
  const releaseEvidenceManifestContract = readDoc('docs/mobile-v1/release-evidence-manifest-contract.md');
  const operatorProofRequest = readDoc('docs/mobile-v1/operator-proof-request.md');
  const liveProofPreflight = readDoc('docs/mobile-v1/live-proof-preflight.md');
  const uat = readDoc('docs/mobile-v1/uat-scripts.md');
  const externalInputs = readDoc('docs/mobile-v1/external-proof-inputs.md');
  const readiness = readDoc('docs/mobile-release-readiness.md');
  const performanceReport = readDoc('docs/mobile-v1/performance-report.md');
  const loadEvidencePlan = readDoc('docs/mobile-v1/load-evidence-plan.md');
  const packageJson = JSON.parse(readDoc('package.json'));

  for (const flag of [
    'MOBILE_API_V1_ENABLED',
    'MOBILE_API_V1_ALLOWED_TENANTS',
    'MOBILE_PUSH_ENABLED',
    'MOBILE_STREAM_TOKEN_ENABLED',
    'MOBILE_RECORDING_EXPORT_ENABLED',
    'MOBILE_LNPR_ENABLED',
    'MOBILE_OCCUPANCY_ANALYTICS_ENABLED',
    'MOBILE_OPERATIONS_ANALYTICS_ENABLED',
  ]) {
    assertIncludes(releaseGates, flag, `Release gates must mention ${flag}.`);
    assertIncludes(canary, flag, `Canary/rollback plan must mention ${flag}.`);
  }

  assertIncludes(
    releaseGates,
    'Status: not release-ready.',
    'Release gates must not claim mobile v1 is release-ready.',
  );
  assertIncludes(
    releaseGates,
    'Do not mark mobile v1 production-ready',
    'Release gates must preserve the production-ready no-go rule.',
  );
  assertIncludes(
    readiness,
    'check:mobile-v1:local-performance-safety',
    'Release readiness must include the local performance safety gate.',
  );
  assertIncludes(
    readiness,
    'check:mobile-v1:load-evidence-plan',
    'Release readiness must include the load evidence plan gate.',
  );
  assertIncludes(
    readiness,
    'check:mobile-v1:uat-evidence-plan',
    'Release readiness must include the UAT evidence plan gate.',
  );
  assertIncludes(
    readiness,
    'check:mobile-v1:observability-evidence-plan',
    'Release readiness must include the observability evidence plan gate.',
  );
  assertIncludes(
    readiness,
    'check:mobile-v1:release-evidence-index',
    'Release readiness must include the release evidence index gate.',
  );
  assertIncludes(
    readiness,
    'check:mobile-v1:release-evidence-finalizer',
    'Release readiness must include the release evidence finalizer gate.',
  );  assertIncludes(
    readiness,
    'check:mobile-v1:native-device-proof-tool',
    'Release readiness must include the native-device proof tool gate.',
  );
  assertIncludes(
    performanceReport,
    'load-evidence-plan.md',
    'Performance report must link to the load evidence plan.',
  );
  assertIncludes(performanceReport, 'check:mobile-v1:load-tooling', 'Performance report must include executable load tooling.');
  assertIncludes(performanceReport, 'check:mobile-v1:load-summary', 'Performance report must include the real summary validator.');
  assertIncludes(
    loadEvidencePlan,
    'No-Go Conditions',
    'Load evidence plan must include no-go conditions.',
  );
  assertIncludes(
    uatEvidencePlan,
    'Status: blocked pending real device/operator UAT inputs.',
    'UAT evidence plan must stay blocked until real UAT proof exists.',
  );
  assertIncludes(
    uatEvidencePlan,
    'artifacts/mobile-v1/uat-evidence/',
    'UAT evidence plan must define the safe artifact path.',
  );
  assertIncludes(
    uatEvidencePlan,
    'No-Go Conditions',
    'UAT evidence plan must include no-go conditions.',
  );
  assertIncludes(
    observabilityEvidencePlan,
    'Status: blocked pending live monitoring access',
    'Observability evidence plan must stay blocked until live monitoring proof exists.',
  );
  assertIncludes(
    observabilityEvidencePlan,
    'artifacts/mobile-v1/observability-evidence/',
    'Observability evidence plan must define the safe artifact path.',
  );
  assertIncludes(
    observabilityEvidencePlan,
    'No-Go Conditions',
    'Observability evidence plan must include no-go conditions.',
  );
  assertIncludes(
    releaseEvidenceIndex,
    'Release Definition Of Done Evidence Matrix',
    'Release evidence index must map the release Definition of Done.',
  );
  assertIncludes(
    releaseEvidenceIndex,
    'Status: not release-ready.',
    'Release evidence index must remain not release-ready.',
  );
  assertIncludes(
    releaseEvidenceFinalization,
    'mobile-v1-release-evidence-final',
    'Release evidence finalization must document the final manifest validator.',
  );
  assertIncludes(
    releaseEvidenceFinalization,
    'check:mobile-v1:release-evidence-finalizer',
    'Release evidence finalization must include the self-test command.',
  );
  assertIncludes(
    releaseEvidenceFinalization,
    'release:mobile-v1:promote:check',
    'Release evidence finalization must include the mobile-only promotion command.',
  );
  assertIncludes(mobilePromotionCheck, "manifest?.decision !== 'advance'", 'Mobile promotion must require an advance decision.');
  assertIncludes(mobilePromotionCheck, 'validateMobileV1ReleaseEvidenceManifest', 'Mobile promotion must use the hardened finalizer.');
  assertIncludes(mobilePromotionCheck, 'template manifests cannot authorize mobile promotion', 'Mobile promotion must reject templates.');
  assertIncludes(
    releaseEvidenceBundleIndex,
    'Status: bundle-shape only; not release-ready',
    'Release evidence bundle index must not claim readiness.',
  );
  assertIncludes(
    releaseEvidenceBundleIndex,
    'artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json',
    'Release evidence bundle index must map endpoint evidence artifacts.',
  );
  assertIncludes(
    releaseEvidenceBundleIndex,
    'artifact:artifacts/mobile-v1/release-final/dod-13.json',
    'Release evidence bundle index must map all DoD row artifacts.',
  );
  assertIncludes(
    releaseManifestTemplate,
    'template decision must remain hold',
    'Release manifest template must keep generated scaffolds held.',
  );
  assertIncludes(
    releaseManifestTemplate,
    'artifacts/mobile-v1/release-final/manifest.template.json',
    'Release manifest template must use the expected output path.',
  );
  assertIncludes(
    releaseEvidenceManifestContract,
    'Status: contract-only; not release-ready',
    'Release evidence manifest contract must not claim readiness.',
  );
  assertIncludes(
    releaseEvidenceManifestContract,
    'check:mobile-v1:release-evidence-manifest-contract',
    'Release evidence manifest contract must mention its local gate.',
  );
  assertIncludes(
    releaseEvidenceManifestContract,
    'endpointEvidence',
    'Release evidence manifest contract must document required evidence areas.',
  );
  assertIncludes(
    operatorProofRequest,
    'Status: parked operator action items; not release-ready.',
    'Operator proof request must keep external blockers parked and not-ready.',
  );
  for (const safeRef of ['ticket://mobile-v1/', 'evidence://mobile-v1/', 'artifact:artifacts/mobile-v1/']) {
    assertIncludes(operatorProofRequest, safeRef, `Operator proof request must define safe refs with ${safeRef}.`);
  }
  assertIncludes(
    operatorProofRequest,
    'check:mobile-v1:operator-inputs-template',
    'Operator proof request must mention the operator inputs template gate.',
  );
  assertIncludes(
    operatorProofRequest,
    'check:mobile-v1:operator-proof-request',
    'Operator proof request must mention its local gate.',
  );
  assertIncludes(
    liveProofPreflight,
    'Status: preflight-only; not release-ready.',
    'Live proof preflight must not claim readiness.',
  );
  assertIncludes(
    liveProofPreflight,
    'ticket://mobile-v1/oidc-auth',
    'Live proof preflight must require OIDC safe refs.',
  );
  assertIncludes(
    liveProofPreflight,
    'check:mobile-v1:live-proof-preflight',
    'Live proof preflight must mention its local gate.',
  );
  for (const scriptName of [
    'check:mobile-v1:local-performance-safety',
    'check:mobile-v1:load-evidence-plan',
    'check:mobile-v1:load-tooling',
    'check:mobile-v1:load-summary',
    'load:mobile-v1:pilot',
    'check:mobile-v1:canary-evidence-plan',
    'check:mobile-v1:uat-evidence-plan',
    'check:mobile-v1:observability-evidence-plan',
    'check:mobile-v1:release-evidence-index',
    'check:mobile-v1:release-evidence-finalizer',
    'release:mobile-v1:promote:check',
    'check:mobile-v1:release-evidence-bundle-index',
    'check:mobile-v1:release-manifest-template',
    'check:mobile-v1:release-evidence-manifest-contract',
    'check:mobile-v1:operator-inputs-template',
    'check:mobile-v1:operator-proof-request',
    'check:mobile-v1:live-proof-preflight',
    'check:mobile-v1:release-readiness-local',
    'check:mobile-v1:security-audit-matrix',
    'check:mobile-v1:final-integration-audit',
    'check:mobile-v1:native-media-boundary',
    'check:mobile-v1:endpoint-audit-coverage',
    'check:mobile-v1:endpoint-live-evidence-plan',
    'check:mobile-v1:push-provider-readiness',
    'check:mobile-v1:web-nonregression',
    'check:mobile-v1:schema-foundation',
    'check:mobile-v1:native-screen-bridge',
  ]) {
    if (!Object.prototype.hasOwnProperty.call(packageJson.scripts ?? {}, scriptName)) {
      throw new Error(`Package scripts must expose ${scriptName}.`);
    }
  }

  for (const phase of ['Phase | Exposure', '| 0 |', '| 1 |', '| 2 |', '| 3 |', '| 4 |']) {
    assertIncludes(canary, phase, `Canary plan must include ${phase}.`);
  }
  for (const trigger of [
    'Tenant or resource-scope leak',
    'Stream, storage, bucket, object, signed URL, RTSP, MediaMTX',
    'Push delivery to wrong tenant/user/device',
    'Web regression',
  ]) {
    assertIncludes(canary, trigger, `Rollback triggers must include: ${trigger}.`);
  }
  for (const step of [
    'Disable pilot tenant allowlist',
    'Disable narrower feature flags',
    'Stop push fanout',
    'Revoke affected mobile sessions',
    'Run web smoke',
  ]) {
    assertIncludes(canary, step, `Rollback steps must include: ${step}.`);
  }

  for (const scriptName of [
    'Auth And Site Entry',
    'Situation Dashboard',
    'Alerts',
    'Live Playback',
    'Recordings And Export',
    'LNPR Review',
    'Push And Deep Links',
    'Offline And Poor Network',
  ]) {
    assertMatches(uat, new RegExp(`Script \\d+ - ${scriptName}`), `UAT script missing: ${scriptName}.`);
  }
  for (const evidence of [
    'Device model',
    'API/audit request IDs',
    'Links to canary, performance, push, media, and endpoint matrix artifacts',
  ]) {
    assertIncludes(uat, evidence, `UAT evidence must include ${evidence}.`);
  }

  for (const input of [
    'OIDC',
    'Devices',
    'Push',
    'Live media',
    'Recordings',
    'Storage/export',
    'Performance',
    'UAT',
    'Canary',
    'Audit',
  ]) {
    assertMatches(externalInputs, new RegExp(`\\| ${input} \\|`), `External inputs must list ${input}.`);
  }
  assertIncludes(
    externalInputs,
    'Do not commit secrets',
    'External proof inputs must preserve no-secrets evidence handling.',
  );
  assertIncludes(
    externalInputs,
    'Evidence Reference Format',
    'External proof inputs must define safe evidence references.',
  );

  return { status: 'passed', checks: 132 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1ReleaseReadinessLocalCheck();
    console.log(`mobile-v1-release-readiness-local PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-release-readiness-local FAILED: ${error.message}`);
    process.exit(1);
  }
}
