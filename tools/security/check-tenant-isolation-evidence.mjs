#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

import { parseWorklist } from './check-tenant-isolation-worklist.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
const DEFAULT_ARTIFACT_DIR = path.join(
  repoRoot,
  'artifacts/tenant-isolation-audit-20260624-071102',
);
const DEFAULT_HELM_VALUES_PATH = path.join(
  repoRoot,
  'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
);

function readJson(filePath, errors) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    errors.push(`${filePath}: failed to read JSON evidence (${error.message})`);
    return null;
  }
}

function readYaml(filePath, errors) {
  try {
    return yaml.load(readFileSync(filePath, 'utf8')) ?? {};
  } catch (error) {
    errors.push(`${filePath}: failed to read YAML evidence (${error.message})`);
    return null;
  }
}

function statusKinds(status) {
  const upper = String(status ?? '').toUpperCase();
  return ['PARTIAL', 'DEFERRED'].filter((token) => new RegExp(`\\b${token}\\b`).test(upper));
}

function extractRevision(label, markdown, pattern, errors) {
  const match = markdown.match(pattern);
  if (!match) {
    errors.push(`${label}: could not find latest verified Helm revision`);
    return null;
  }
  return Number.parseInt(match[1], 10);
}

function hasCommand(evidence, pattern) {
  return Array.isArray(evidence.verifiedCommands)
    ? evidence.verifiedCommands.some((entry) => pattern.test(String(entry.command ?? '')))
    : false;
}

function normalizeTenantList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((tenant) => String(tenant ?? '').trim()).filter(Boolean);
}

function parseCommaList(value) {
  return String(value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function formatList(values) {
  return values.length ? values.join(', ') : '(none)';
}

function listEquals(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function extractReadmeTenants(readme) {
  return extractReadmeList(readme, /^-\s*Expected tenants:\s*$/i);
}

function extractReadmeOperationalTenants(readme) {
  return extractReadmeList(readme, /^-\s*Operational proof tenants:\s*$/i);
}

function extractReadmeList(readme, headerPattern) {
  const lines = readme.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => headerPattern.test(line.trim()));
  if (headerIndex === -1) return [];

  const tenants = [];
  for (const line of lines.slice(headerIndex + 1)) {
    const match = line.match(/^\s+-\s+`([^`]+)`\s*$/);
    if (match) {
      tenants.push(match[1].trim());
      continue;
    }
    if (line.trim() === '') continue;
    break;
  }
  return tenants.filter(Boolean);
}

function validateTenantEvidence({ evidence, helmValues, readme, errors }) {
  const expectedTenants = normalizeTenantList(evidence.environment?.expectedTenants);
  if (
    !Array.isArray(evidence.environment?.expectedTenants) ||
    expectedTenants.length < 1 ||
    expectedTenants.length !== evidence.environment.expectedTenants.length
  ) {
    errors.push('EVIDENCE.json: environment.expectedTenants must list non-empty tenant ids');
    return;
  }

  const duplicateTenants = expectedTenants.filter(
    (tenant, index) => expectedTenants.indexOf(tenant) !== index,
  );
  if (duplicateTenants.length > 0) {
    errors.push(
      `EVIDENCE.json: environment.expectedTenants must not contain duplicates (${formatList([
        ...new Set(duplicateTenants),
      ])})`,
    );
  }

  const readmeTenants = normalizeTenantList(extractReadmeTenants(readme));
  if (!listEquals(expectedTenants, readmeTenants)) {
    errors.push(
      `README.md expected tenants (${formatList(
        readmeTenants,
      )}) must match EVIDENCE.json environment.expectedTenants (${formatList(expectedTenants)})`,
    );
  }

  const catalogTenants = normalizeTenantList(
    helmValues?.tenantCatalog?.tenants?.map((tenant) => tenant?.realm),
  );
  if (!listEquals(expectedTenants, catalogTenants)) {
    errors.push(
      `EVIDENCE.json environment.expectedTenants (${formatList(
        expectedTenants,
      )}) must match Helm tenantCatalog.tenants realms (${formatList(catalogTenants)})`,
    );
  }

  const allowedTenants = parseCommaList(
    helmValues?.runtimePlaceholders?.['keycloak-allowed-tenants-overlay'],
  );
  if (!listEquals(expectedTenants, allowedTenants)) {
    errors.push(
      `EVIDENCE.json environment.expectedTenants (${formatList(
        expectedTenants,
      )}) must match Helm runtimePlaceholders.keycloak-allowed-tenants-overlay (${formatList(
        allowedTenants,
      )})`,
    );
  }

  if (evidence.environment?.operationalTenants !== undefined) {
    const operationalTenants = normalizeTenantList(evidence.environment.operationalTenants);
    if (
      !Array.isArray(evidence.environment.operationalTenants) ||
      operationalTenants.length < 1 ||
      operationalTenants.length !== evidence.environment.operationalTenants.length
    ) {
      errors.push('EVIDENCE.json: environment.operationalTenants must list non-empty tenant ids');
      return;
    }

    const duplicateOperationalTenants = operationalTenants.filter(
      (tenant, index) => operationalTenants.indexOf(tenant) !== index,
    );
    if (duplicateOperationalTenants.length > 0) {
      errors.push(
        `EVIDENCE.json: environment.operationalTenants must not contain duplicates (${formatList([
          ...new Set(duplicateOperationalTenants),
        ])})`,
      );
    }

    const unknownOperationalTenants = operationalTenants.filter(
      (tenant) => !expectedTenants.includes(tenant),
    );
    if (unknownOperationalTenants.length > 0) {
      errors.push(
        `EVIDENCE.json environment.operationalTenants (${formatList(
          operationalTenants,
        )}) must be a subset of expectedTenants (${formatList(expectedTenants)})`,
      );
    }

    const readmeOperationalTenants = normalizeTenantList(extractReadmeOperationalTenants(readme));
    if (!listEquals(operationalTenants, readmeOperationalTenants)) {
      errors.push(
        `README.md operational proof tenants (${formatList(
          readmeOperationalTenants,
        )}) must match EVIDENCE.json environment.operationalTenants (${formatList(
          operationalTenants,
        )})`,
      );
    }
  }
}

function validateCloudBuildDigestEvidence({ evidence, helmValues, readme, errors }) {
  const cloudBuilds = Array.isArray(evidence.cloudBuilds) ? evidence.cloudBuilds : [];
  const imagePins =
    helmValues?.images && typeof helmValues.images === 'object' ? helmValues.images : {};

  for (const build of cloudBuilds) {
    const service = String(build?.service ?? '').trim();
    const digest = String(build?.digest ?? '').trim();
    if (!service) {
      errors.push('EVIDENCE.json: every cloudBuilds entry must include a non-empty service');
      continue;
    }
    if (!/^sha256:[a-f0-9]{64}$/i.test(digest)) {
      errors.push(`EVIDENCE.json: cloudBuilds entry for ${service} must include a sha256 digest`);
      continue;
    }

    const pinnedDigest = String(imagePins?.[service]?.digest ?? '').trim();
    if (!pinnedDigest) {
      errors.push(
        `${service}: Helm values must pin a digest for every EVIDENCE.json cloudBuilds entry`,
      );
    } else if (pinnedDigest !== digest) {
      errors.push(
        `${service}: Helm digest ${pinnedDigest} does not match EVIDENCE.json CloudBuild digest ${digest}`,
      );
    }

    if (!readme.includes(digest)) {
      errors.push(`${service}: README.md does not include CloudBuild digest ${digest}`);
    }
  }
}

function normalizeRowIds(value) {
  if (!Array.isArray(value)) return [];
  return value.map((row) => String(row ?? '').trim()).filter(Boolean);
}

function validateDeferredBlockerEvidence({ evidence, openProofRows, errors }) {
  const blockers = Array.isArray(evidence.deferredBlockers) ? evidence.deferredBlockers : [];
  if (openProofRows.length === 0) {
    if (blockers.length > 0) {
      errors.push('EVIDENCE.json: deferredBlockers must be empty when no openProofRows remain');
    }
    return;
  }

  if (blockers.length === 0) {
    errors.push(
      'EVIDENCE.json: openProofRows require deferredBlockers with scope, owner, expiry, proof, and reason',
    );
    return;
  }

  const openSet = new Set(openProofRows);
  const covered = new Set();
  for (const [index, blocker] of blockers.entries()) {
    const label = `EVIDENCE.json deferredBlockers[${index}]`;
    const rows = normalizeRowIds(blocker?.rows);
    if (rows.length === 0) {
      errors.push(`${label}: rows must list at least one open proof row`);
    }

    for (const row of rows) {
      if (!openSet.has(row)) {
        errors.push(
          `${label}: row ${row} is not listed in openProofRows (${formatList(openProofRows)})`,
        );
      }
      covered.add(row);
    }

    for (const field of ['scope', 'owner', 'expiry', 'proof', 'reason']) {
      if (!String(blocker?.[field] ?? '').trim()) {
        errors.push(`${label}: ${field} must be non-empty`);
      }
    }
  }

  const missing = openProofRows.filter((row) => !covered.has(row));
  if (missing.length > 0) {
    errors.push(
      `EVIDENCE.json deferredBlockers must cover every openProofRows entry; missing ${formatList(missing)}`,
    );
  }
}

export function validateEvidenceBundle({
  artifactDir = DEFAULT_ARTIFACT_DIR,
  contextPath = path.join(repoRoot, 'context/CURRENT_TASK.md'),
  worklistPath = path.join(artifactDir, 'WORKLIST.md'),
  helmValuesPath = DEFAULT_HELM_VALUES_PATH,
} = {}) {
  const errors = [];
  const evidencePath = path.join(artifactDir, 'EVIDENCE.json');
  const readmePath = path.join(artifactDir, 'README.md');
  const evidence = readJson(evidencePath, errors);
  const readme = readFileSync(readmePath, 'utf8');
  const context = readFileSync(contextPath, 'utf8');
  const worklist = readFileSync(worklistPath, 'utf8');
  const helmValues = readYaml(helmValuesPath, errors);
  const worklistRows = parseWorklist(worklist);

  if (!evidence || !helmValues) {
    return { errors, summary: { latestRevision: 0, openProofRows: [] } };
  }

  if (evidence.schemaVersion !== 'veyviz.tenantIsolationEvidence.v1') {
    errors.push('EVIDENCE.json: schemaVersion must be veyviz.tenantIsolationEvidence.v1');
  }
  if (!evidence.artifactId || !artifactDir.replaceAll('\\', '/').includes(evidence.artifactId)) {
    errors.push('EVIDENCE.json: artifactId must match the artifact directory name');
  }

  const latestRevision = Number(evidence.latestVerifiedHelm?.revision);
  if (!Number.isInteger(latestRevision) || latestRevision <= 0) {
    errors.push('EVIDENCE.json: latestVerifiedHelm.revision must be a positive integer');
  }
  if (evidence.latestVerifiedHelm?.status !== 'deployed') {
    errors.push('EVIDENCE.json: latestVerifiedHelm.status must be deployed');
  }

  const readmeRevision = extractRevision(
    'README.md',
    readme,
    /Last verified Helm revision:\s*`?(\d+)`?/i,
    errors,
  );
  if (readmeRevision !== null && readmeRevision !== latestRevision) {
    errors.push(
      `README.md revision ${readmeRevision} does not match EVIDENCE.json revision ${latestRevision}`,
    );
  }

  const contextRevision = extractRevision(
    'CURRENT_TASK.md',
    context,
    /Latest verified Helm status:[^\n]*revision\s*`?(\d+)`?/i,
    errors,
  );
  if (contextRevision !== null && contextRevision !== latestRevision) {
    errors.push(
      `CURRENT_TASK.md revision ${contextRevision} does not match EVIDENCE.json revision ${latestRevision}`,
    );
  }

  const artifactId = path.basename(artifactDir);
  const normalizedContext = context.replaceAll('\\', '/');
  if (!normalizedContext.includes(`${artifactId}/README.md`)) {
    errors.push('CURRENT_TASK.md must point to the current audit artifact README.md');
  }
  if (!normalizedContext.includes(`${artifactId}/WORKLIST.md`)) {
    errors.push('CURRENT_TASK.md must point to the current audit artifact WORKLIST.md');
  }

  const expectedOpenProofRows = worklistRows
    .filter((row) => statusKinds(row.status).length > 0)
    .map((row) => row.id);
  const declaredOpenProofRows = Array.isArray(evidence.openProofRows) ? evidence.openProofRows : [];
  if (declaredOpenProofRows.join(',') !== expectedOpenProofRows.join(',')) {
    errors.push(
      `EVIDENCE.json openProofRows must match worklist open proof rows (${expectedOpenProofRows.join(', ')})`,
    );
  }
  validateDeferredBlockerEvidence({
    evidence,
    openProofRows: declaredOpenProofRows,
    errors,
  });

  validateTenantEvidence({ evidence, helmValues, readme, errors });
  if (!hasCommand(evidence, /check:tenant-isolation:release-gate\b/)) {
    errors.push('EVIDENCE.json: verifiedCommands must include the tenant-isolation release gate');
  }
  validateCloudBuildDigestEvidence({ evidence, helmValues, readme, errors });

  return {
    errors,
    summary: {
      latestRevision: Number.isInteger(latestRevision) ? latestRevision : 0,
      openProofRows: declaredOpenProofRows,
    },
  };
}

function main() {
  const artifactDir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_ARTIFACT_DIR;
  const result = validateEvidenceBundle({ artifactDir });
  if (result.errors.length) {
    console.error('Tenant isolation evidence check failed:');
    for (const error of result.errors) {
      console.error(`- ${error}`);
    }
    process.exit(1);
  }

  console.log(
    `Tenant isolation evidence check passed (Helm revision ${result.summary.latestRevision}, ${result.summary.openProofRows.length} open proof rows).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
