#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const RUNBOOK_PATHS = [
  'docs/architecture/reports-db-opt-in-manual-nonprod-runbook.md',
  'docs/architecture/reports-db-opt-in-manual-validation-runbook.md',
];
const EVIDENCE_TEMPLATE_PATHS = [
  'artifacts/architecture/reports-db-opt-in-manual-nonprod-evidence-template.json',
  'artifacts/architecture/reports-db-opt-in-manual-validation-evidence-template.json',
];
const OVERLAY_PATH = 'deploy/k8s/overlays/reports-db-opt-in/nonprod';
const OPERATOR_ONLY_APPLY_COMMAND =
  'kubectl apply -k deploy/k8s/overlays/reports-db-opt-in/nonprod --context <nonprod-context> --namespace <nonprod-namespace>';

const REQUIRED_RUNBOOK_SECTIONS = [
  'Status',
  'What This Validates',
  'What This Does Not Validate',
  'Prerequisites',
  'Preflight Commands',
  'Render-Only Review',
  'Manual Non-Production Apply',
  'Runtime Verification',
  'Rollback',
  'Evidence To Capture',
  'Abort Conditions',
  'External Contract Boundary',
];

const REQUIRED_APPROVAL_FIELDS = [
  'changeRecordId',
  'operator',
  'nonprodContext',
  'nonprodNamespace',
  'reportsImageTag',
  'renderedYamlSha256',
];

const REQUIRED_EVIDENCE_FIELDS = [
  'renderedYamlSha256',
  'architectureGuardrailsPassed',
  'contractsGuardrailsPassed',
  'reportsUnitTestsPassed',
  'kustomizeRenderPassed',
  'secretFilesAvailable',
  'reportsPodReady',
  'reportsApiSmokePassed',
  'tenantNegativeTestPassed',
  'rollbackTestPassed',
  'externalContractsUnchanged',
];

const REQUIRED_ABORT_CONDITIONS = [
  'production context detected',
  'plaintext secret rendered',
  'missing reports DB secret file',
  'reports readiness failure',
  'reports API smoke failure',
  'cross-tenant data visibility',
  'external contract regression',
];

const REQUIRED_RUNBOOK_FRAGMENTS = [
  'Phase 3G',
  'phase: 3G',
  'Manual non-production validation',
  'operator-run non-production validation only',
  'do not apply this overlay as part of Phase 3G',
  'Do not apply this overlay to production',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  OVERLAY_PATH,
  `kubectl kustomize ${OVERLAY_PATH}`,
  ...REQUIRED_RUNBOOK_SECTIONS,
  ...REQUIRED_APPROVAL_FIELDS,
  ...REQUIRED_EVIDENCE_FIELDS,
  ...REQUIRED_ABORT_CONDITIONS,
  'Codex must not perform this step',
  OPERATOR_ONLY_APPLY_COMMAND,
  'approvedRunbookSections',
  'Phase 3D, 3E, 3F approved',
  '/run/secrets/veyviz/reports-mongo-uri',
  '/run/secrets/veyviz/reports-mongo-password',
  'reports image contains Phase 3D resolver',
  'Tenant authorization validation',
  'production config is unchanged',
  'tenant authorization is unchanged',
  'DB isolation does not replace tenant authorization',
  'no AI/service-client/mTLS/Redis contract change',
  'no NATS/service mesh change',
  'no Helm, Terraform, ArgoCD, Docker Compose, or .env.vm change',
  'rollback',
  'evidence template',
];

const REQUIRED_TEMPLATE_VALUES = {
  phase: '3G',
  service: 'reports',
  manualValidationOnly: true,
  overlayPath: OVERLAY_PATH,
  optInFlag: 'REPORTS_DATABASE_CONFIG_OPT_IN',
  validationType: 'manual-non-production',
  requiresHumanOperator: true,
  operatorOnlyApplyCommand: OPERATOR_ONLY_APPLY_COMMAND,
  overlayApplicationPerformedByThisPhase: false,
  deploymentPerformedByCodex: false,
  productionConfigChanged: false,
  runtimeWiringChanged: false,
  tenantAuthorizationChanged: false,
  deploymentAppliedByCodex: false,
};

const REQUIRED_EVIDENCE_IDS = [
  'operator-approval',
  'production-path-grep',
  'kustomize-render',
  'nonprod-namespace',
  'secret-file-proof',
  'reports-service-health',
  'tenant-authorization',
  'rollback',
];

const REQUIRED_TEMPLATE_ARRAY_FIELDS = [
  'approvedRunbookSections',
  'requiredApprovalFields',
  'requiredEvidenceFields',
  'abortConditions',
];

const PRODUCTION_REFERENCE_SCAN_PATHS = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];

const FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
  'reports-db-opt-in/nonprod',
  'deploy/k8s/overlays/reports-db-opt-in/nonprod',
  'overlays/reports-db-opt-in/nonprod',
];

const errors = [];

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 3G reports DB opt-in manual validation file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function listFiles(path) {
  if (!existsSync(path)) {
    return [];
  }

  const stats = statSync(path);
  if (stats.isFile()) {
    return [path];
  }

  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }

    const childPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(childPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt|md)$/.test(entry.name)) {
      files.push(childPath);
    }
  }
  return files;
}

function requireFragments(source, fragments, label) {
  const lowerSource = source.toLowerCase();
  for (const fragment of fragments) {
    if (!lowerSource.includes(fragment.toLowerCase())) {
      errors.push(`${label} must include: ${fragment}`);
    }
  }
}

function requireRunbookSectionHeadings(source, sections, label) {
  for (const section of sections) {
    const headingPattern = new RegExp(
      `^## ${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
      'm',
    );
    if (!headingPattern.test(source)) {
      errors.push(`${label} must include exact section heading: ## ${section}`);
    }
  }
}

function requireExactArray(template, fieldName, expectedValues, templatePath) {
  if (!Array.isArray(template[fieldName])) {
    errors.push(`Phase 3G evidence template ${templatePath} must include ${fieldName} array.`);
    return;
  }

  const actual = JSON.stringify(template[fieldName]);
  const expected = JSON.stringify(expectedValues);
  if (actual !== expected) {
    errors.push(
      `Phase 3G evidence template ${templatePath} must set ${fieldName} exactly to ${expected}.`,
    );
  }
}

for (const runbookPath of RUNBOOK_PATHS) {
  const runbook = readRequiredFile(runbookPath);
  requireFragments(
    runbook,
    REQUIRED_RUNBOOK_FRAGMENTS,
    `Phase 3G reports DB opt-in runbook ${runbookPath}`,
  );
  requireRunbookSectionHeadings(
    runbook,
    REQUIRED_RUNBOOK_SECTIONS,
    `Phase 3G reports DB opt-in runbook ${runbookPath}`,
  );
}

for (const templatePath of EVIDENCE_TEMPLATE_PATHS) {
  const templateJson = readRequiredFile(templatePath);

  try {
    const template = JSON.parse(templateJson);

    for (const [key, value] of Object.entries(REQUIRED_TEMPLATE_VALUES)) {
      if (template[key] !== value) {
        errors.push(
          `Phase 3G evidence template ${templatePath} must set ${key}: ${JSON.stringify(value)}.`,
        );
      }
    }

    for (const fieldName of REQUIRED_TEMPLATE_ARRAY_FIELDS) {
      if (!Array.isArray(template[fieldName]) || template[fieldName].length === 0) {
        errors.push(`Phase 3G evidence template ${templatePath} must include ${fieldName} array.`);
      }
    }

    requireExactArray(template, 'requiredApprovalFields', REQUIRED_APPROVAL_FIELDS, templatePath);
    requireExactArray(template, 'requiredEvidenceFields', REQUIRED_EVIDENCE_FIELDS, templatePath);
    requireExactArray(template, 'abortConditions', REQUIRED_ABORT_CONDITIONS, templatePath);
    requireExactArray(template, 'approvedRunbookSections', REQUIRED_RUNBOOK_SECTIONS, templatePath);

    if (!Array.isArray(template.requiredEvidence)) {
      errors.push(
        `Phase 3G evidence template ${templatePath} must include requiredEvidence array.`,
      );
    } else {
      const evidenceIds = new Set(template.requiredEvidence.map((entry) => entry.id));
      for (const evidenceId of REQUIRED_EVIDENCE_IDS) {
        if (!evidenceIds.has(evidenceId)) {
          errors.push(
            `Phase 3G evidence template ${templatePath} must require evidence id: ${evidenceId}.`,
          );
        }
      }
    }
  } catch (error) {
    errors.push(`Phase 3G evidence template JSON is invalid at ${templatePath}: ${error.message}`);
  }
}

for (const guardedPath of PRODUCTION_REFERENCE_SCAN_PATHS) {
  for (const filePath of listFiles(guardedPath)) {
    const source = readFileSync(filePath, 'utf8');
    for (const fragment of FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS) {
      if (source.includes(fragment)) {
        errors.push(
          `${fragment} must not appear in production config path: ${toPosixPath(filePath)}`,
        );
      }
    }
  }
}

if (errors.length) {
  console.error('reports DB opt-in manual non-production runbook check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('reports DB opt-in manual non-production runbook check PASSED');
for (const runbookPath of RUNBOOK_PATHS) {
  console.log(`- runbook: ${runbookPath}`);
}
for (const templatePath of EVIDENCE_TEMPLATE_PATHS) {
  console.log(`- evidence template: ${templatePath}`);
}
console.log(`- overlay: ${OVERLAY_PATH}`);
