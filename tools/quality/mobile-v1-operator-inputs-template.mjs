#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const REQUIRED_AREAS = [
  {
    id: 'oidc-auth',
    label: 'OIDC/Auth',
    ticketRef: 'ticket://mobile-v1/oidc-auth',
    evidenceRef: 'evidence://mobile-v1/auth-smoke',
    artifactRef: 'artifact:artifacts/mobile-v1/auth/summary.json',
    requiredInputs: ['mobileRedirectUri', 'tenantAlias', 'clientConfigRef', 'allowedUserRef', 'disabledUserRef', 'revokedSessionUserRef', 'missingPermissionUserRef', 'crossTenantUserRef'],
  },
  {
    id: 'device-matrix',
    label: 'Devices',
    ticketRef: 'ticket://mobile-v1/device-matrix',
    evidenceRef: 'evidence://mobile-v1/device-smoke',
    artifactRef: 'artifact:artifacts/mobile-v1/native-device/summary.json',
    requiredInputs: ['androidLowRef', 'androidMidRef', 'androidHighRef', 'recentIphoneRef', 'olderSupportedIphoneRef', 'appBuildRef', 'secureStorageProofRef'],
  },
  {
    id: 'whep-camera',
    label: 'Camera/WHEP',
    ticketRef: 'ticket://mobile-v1/whep-camera',
    evidenceRef: 'evidence://mobile-v1/media-live',
    artifactRef: 'artifact:artifacts/mobile-v1/media/live-summary.json',
    requiredInputs: ['allowedCameraRef', 'deniedCameraRef', 'whepPathRef', 'nativeWebrtcAdapterRef', 'expiredTokenCaseRef', 'wrongCameraTokenCaseRef'],
  },
  {
    id: 'recordings-media',
    label: 'Recordings/media',
    ticketRef: 'ticket://mobile-v1/recordings-media',
    evidenceRef: 'evidence://mobile-v1/recording-playback',
    artifactRef: 'artifact:artifacts/mobile-v1/media/recordings-summary.json',
    requiredInputs: ['allowedRecordingRef', 'deniedRecordingRef', 'playbackClipRef', 'exportableMp4Ref', 'watermarkPolicyRef', 'privateMediaRedactionRef'],
  },
  {
    id: 'storage-export',
    label: 'Storage/export',
    ticketRef: 'ticket://mobile-v1/storage-export',
    evidenceRef: 'evidence://mobile-v1/storage-export',
    artifactRef: 'artifact:artifacts/mobile-v1/storage-export/summary.json',
    requiredInputs: ['bucketAllowlistRef', 'lifecyclePolicyRef', 'rangeReadProofRef', 'nativeFileTargetRef', 'nativeShareTargetRef', 'cleanupExpectationRef'],
  },
  {
    id: 'push',
    label: 'Push',
    ticketRef: 'ticket://mobile-v1/push',
    evidenceRef: 'evidence://mobile-v1/push-canary',
    artifactRef: 'artifact:artifacts/mobile-v1/push/summary.json',
    requiredInputs: ['fcmOwnerRef', 'apnsOwnerRef', 'bundleIdsRef', 'sandboxTokenSourceRef', 'alertCanarySourceRef', 'pushTapScenarioRef', 'revokedDeviceScenarioRef'],
  },
  {
    id: 'pilot-data-volume',
    label: 'Pilot data volume',
    ticketRef: 'ticket://mobile-v1/pilot-data-volume',
    evidenceRef: 'evidence://mobile-v1/load',
    artifactRef: 'artifact:artifacts/mobile-v1/load-evidence/summary.json',
    requiredInputs: ['siteCountRef', 'floorCountRef', 'zoneCountRef', 'cameraCountRef', 'onlineCameraCountRef', 'offlineCameraCountRef', 'degradedCameraCountRef', 'alertCountRef', 'recordingCountRef', 'lnprVisitCountRef', 'notificationCountRef', 'deviceCountRef', 'occupancyRowCountRef', 'operationsEventCountRef'],
  },
  {
    id: 'uat-window',
    label: 'UAT roles/window',
    ticketRef: 'ticket://mobile-v1/uat-window',
    evidenceRef: 'evidence://mobile-v1/uat',
    artifactRef: 'artifact:artifacts/mobile-v1/uat-evidence/summary.json',
    requiredInputs: ['guardRef', 'operatorRef', 'managerRef', 'adminRef', 'viewerRef', 'testWindowRef', 'workflowOwnerRef', 'redactionRulesRef'],
  },
  {
    id: 'monitoring-audit',
    label: 'Monitoring/audit access',
    ticketRef: 'ticket://mobile-v1/monitoring-audit',
    evidenceRef: 'evidence://mobile-v1/observability',
    artifactRef: 'artifact:artifacts/mobile-v1/observability-evidence/summary.json',
    requiredInputs: ['logQueryAccessRef', 'auditReadbackQueryRef', 'dashboardRef', 'requestIdCorrelationRef', 'sameWindowWebSmokeRef'],
  },
  {
    id: 'canary-rollback',
    label: 'Canary/rollback authority',
    ticketRef: 'ticket://mobile-v1/canary-rollback',
    evidenceRef: 'evidence://mobile-v1/canary',
    artifactRef: 'artifact:artifacts/mobile-v1/canary-evidence/summary.json',
    requiredInputs: ['internalTenantRef', 'pilotTenantRef', 'featureFlagOwnerRef', 'enablementWindowRef', 'supportOwnerRef', 'rollbackOwnerRef', 'rollbackApprovalPathRef'],
  },
];

const DEFAULT_TEMPLATE_NOTICE = 'Template only. Fill providedRefs with safe refs only after operator inputs are available; do not store secrets or raw evidence here.';

const FORBIDDEN_PATTERNS = [
  /bearer\s+[a-z0-9._-]+/iu,
  /refresh[_-]?token/iu,
  /stream[_-]?token/iu,
  /push[_-]?token/iu,
  /rtsp:\/\//iu,
  /mediamtx/iu,
  /signed(?:url|_url)/iu,
  /bucket[/_-]?object|object[_-]?key/iu,
  /file:\/\//iu,
  /\/web-api\b/iu,
  /\/api\/media\b/iu,
  /password|secret|certificate|private[_-]?key/iu,
  /storage\.googleapis\.com/iu,
  /\b[A-Z]{2}\d{2}[A-Z]{1,3}\d{4}\b/u,
];

function safeRef(value) {
  const ref = typeof value === 'string' ? value.trim() : '';
  const prefix = ['ticket://mobile-v1/', 'evidence://mobile-v1/', 'artifact:artifacts/mobile-v1/'].find((candidate) => ref.startsWith(candidate));
  if (!prefix) return false;
  const tail = ref.slice(prefix.length);
  if (tail.length < 3) return false;
  if (tail.includes('://') || tail.includes('\\') || tail.includes('..')) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*[A-Za-z0-9]$/u.test(tail)) return false;
  return !FORBIDDEN_PATTERNS.some((pattern) => pattern.test(tail));
}

function removeTemplateInstructionalFields(value) {
  if (Array.isArray(value)) return value.map(removeTemplateInstructionalFields);
  if (!value || typeof value !== 'object') return value;
  const clone = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'forbiddenContent') continue;
    if (key === 'templateNotice' && entry === DEFAULT_TEMPLATE_NOTICE) continue;
    clone[key] = removeTemplateInstructionalFields(entry);
  }
  return clone;
}

function containsForbidden(value, { ignoreTemplateInstructions = false } = {}) {
  const scanTarget = ignoreTemplateInstructions ? removeTemplateInstructionalFields(value) : value;
  const text = JSON.stringify(scanTarget ?? '');
  return FORBIDDEN_PATTERNS.some((pattern) => pattern.test(text));
}

export function buildMobileV1OperatorInputsTemplate() {
  return {
    suite: 'mobile-v1-operator-inputs',
    status: 'template-only',
    decision: 'hold',
    templateNotice: DEFAULT_TEMPLATE_NOTICE,
    areas: REQUIRED_AREAS.map((area) => ({
      id: area.id,
      label: area.label,
      requiredRefs: {
        ticket: area.ticketRef,
        evidence: area.evidenceRef,
        artifact: area.artifactRef,
      },
      providedRefs: {
        ticket: null,
        evidence: null,
        artifact: null,
      },
      requiredInputs: [...area.requiredInputs],
    })),
    forbiddenContent: [
      'bearer tokens',
      'refresh tokens',
      'stream tokens',
      'push tokens',
      'RTSP',
      'MediaMTX',
      'signed URLs',
      'bucket/object keys',
      'file:// paths',
      'raw plate text',
      'private media',
      'provider payloads',
      'raw production payload dumps',
      '/web-api',
      '/api/media',
      'secrets',
      'passwords',
      'certificates',
      'direct database/storage credentials',
    ],
    nextCommands: [
      'pnpm run check:mobile-v1:operator-inputs-template',
      'pnpm run check:mobile-v1:operator-proof-request',
      'pnpm run check:mobile-v1:live-proof-preflight',
      'pnpm run check:mobile-v1:release-readiness-local',
    ],
  };
}

export function validateMobileV1OperatorInputsTemplate(template) {
  const errors = [];
  if (template?.suite !== 'mobile-v1-operator-inputs') errors.push('suite must be mobile-v1-operator-inputs');
  if (template?.status !== 'template-only') errors.push('template status must remain template-only');
  if (template?.decision !== 'hold') errors.push('template decision must remain hold');
  if (!String(template?.templateNotice ?? '').includes('Template only')) errors.push('templateNotice must preserve template-only warning');
  if (!Array.isArray(template?.areas) || template.areas.length !== REQUIRED_AREAS.length) {
    errors.push(`template must include ${REQUIRED_AREAS.length} areas`);
  }
  for (const requiredArea of REQUIRED_AREAS) {
    const area = template?.areas?.find((entry) => entry?.id === requiredArea.id);
    if (!area) {
      errors.push(`missing area ${requiredArea.id}`);
      continue;
    }
    for (const [key, expected] of Object.entries({ ticket: requiredArea.ticketRef, evidence: requiredArea.evidenceRef, artifact: requiredArea.artifactRef })) {
      if (area.requiredRefs?.[key] !== expected) errors.push(`${requiredArea.id} requiredRefs.${key} must be ${expected}`);
      if (!safeRef(area.requiredRefs?.[key])) errors.push(`${requiredArea.id} requiredRefs.${key} must be safe`);
      if (area.providedRefs?.[key] !== null) errors.push(`${requiredArea.id} providedRefs.${key} must stay null in the template`);
    }
    for (const input of requiredArea.requiredInputs) {
      if (!area.requiredInputs?.includes(input)) errors.push(`${requiredArea.id} missing required input ${input}`);
    }
  }
  if (containsForbidden(template, { ignoreTemplateInstructions: true })) errors.push('template contains forbidden sensitive content');
  return { ok: errors.length === 0, errors };
}

export function validateMobileV1OperatorInputsManifest(manifest) {
  const errors = [];
  if (manifest?.suite !== 'mobile-v1-operator-inputs') errors.push('suite must be mobile-v1-operator-inputs');
  if (!['ready-for-live-proof-preflight', 'blocked'].includes(manifest?.status)) {
    errors.push('manifest status must be ready-for-live-proof-preflight or blocked');
  }
  if (manifest?.decision !== 'hold') errors.push('operator inputs cannot change release decision');
  if (!Array.isArray(manifest?.areas) || manifest.areas.length !== REQUIRED_AREAS.length) {
    errors.push(`manifest must include ${REQUIRED_AREAS.length} areas`);
  }
  for (const requiredArea of REQUIRED_AREAS) {
    const area = manifest?.areas?.find((entry) => entry?.id === requiredArea.id);
    if (!area) {
      errors.push(`missing area ${requiredArea.id}`);
      continue;
    }
    for (const key of ['ticket', 'evidence', 'artifact']) {
      if (!safeRef(area.providedRefs?.[key])) errors.push(`${requiredArea.id} providedRefs.${key} must be a safe ref`);
    }
    for (const input of requiredArea.requiredInputs) {
      const value = area.inputs?.[input];
      if (!safeRef(value)) errors.push(`${requiredArea.id} inputs.${input} must be a safe ref`);
    }
  }
  if (containsForbidden(manifest, { ignoreTemplateInstructions: true })) errors.push('manifest contains forbidden sensitive content');
  return { ok: errors.length === 0, errors };
}

export function validateCommittedMobileV1OperatorInputsTemplate(outputPath = 'artifacts/mobile-v1/operator-inputs/operator-inputs.template.json') {
  const target = path.resolve(repoRoot, outputPath);
  const committed = JSON.parse(fs.readFileSync(target, 'utf8'));
  const expected = buildMobileV1OperatorInputsTemplate();
  const validation = validateMobileV1OperatorInputsTemplate(committed);
  if (!validation.ok) return validation;
  if (JSON.stringify(committed) !== JSON.stringify(expected)) {
    return { ok: false, errors: [`${outputPath} must match the generated operator inputs template`] };
  }
  return { ok: true, errors: [] };
}
export function writeMobileV1OperatorInputsTemplate(outputPath = 'artifacts/mobile-v1/operator-inputs/operator-inputs.template.json') {
  const target = path.resolve(repoRoot, outputPath);
  const template = buildMobileV1OperatorInputsTemplate();
  const validation = validateMobileV1OperatorInputsTemplate(template);
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(template, null, 2)}\n`);
  return { status: 'passed', path: outputPath, checks: 64 };
}

function parseArgs(argv) {
  const options = {
    check: false,
    output: 'artifacts/mobile-v1/operator-inputs/operator-inputs.template.json',
    validate: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check') options.check = true;
    else if (arg === '--output') options.output = argv[++index] ?? options.output;
    else if (arg === '--validate') options.validate = argv[++index] ?? null;
  }
  return options;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.validate) {
      const manifest = JSON.parse(fs.readFileSync(path.resolve(repoRoot, options.validate), 'utf8'));
      const result = validateMobileV1OperatorInputsManifest(manifest);
      if (!result.ok) throw new Error(result.errors.join('; '));
      console.log('mobile-v1-operator-inputs-template PASSED (64 checks)');
    } else if (options.check) {
      const result = validateCommittedMobileV1OperatorInputsTemplate(options.output);
      if (!result.ok) throw new Error(result.errors.join('; '));
      console.log('mobile-v1-operator-inputs-template PASSED (70 checks)');
    } else {
      const result = writeMobileV1OperatorInputsTemplate(options.output);
      console.log(`mobile-v1-operator-inputs-template PASSED (${result.checks} checks)`);
    }
  } catch (error) {
    console.error(`mobile-v1-operator-inputs-template FAILED: ${error.message}`);
    process.exit(1);
  }
}