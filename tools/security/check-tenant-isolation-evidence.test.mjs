import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { validateEvidenceBundle } from './check-tenant-isolation-evidence.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const artifactDir = path.join(repoRoot, 'artifacts/tenant-isolation-audit-20260624-071102');
const oneTenantHelmValues = [
  'runtimePlaceholders:',
  '  keycloak-allowed-tenants-overlay: kgf-studio',
  'tenantCatalog:',
  '  tenants:',
  '    - realm: kgf-studio',
].join('\n');
const deferredBlockersFor = (rows = ['TI-001']) => [
  {
    rows,
    scope: 'test-only open proof row',
    owner: 'test fixture',
    expiry: 'before production-complete sign-off',
    proof: 'test fixture proof',
    reason: 'test fixture keeps an open proof row for negative validation coverage',
  },
];

test('current tenant-isolation evidence bundle is internally consistent', () => {
  const result = validateEvidenceBundle({
    artifactDir,
    contextPath: path.join(repoRoot, 'context/CURRENT_TASK.md'),
    worklistPath: path.join(artifactDir, 'WORKLIST.md'),
  });

  assert.deepEqual(result.errors, []);
  assert.ok(result.summary.latestRevision >= 66);
  assert.deepEqual(result.summary.openProofRows, [
    'TI-005',
    'TI-007',
    'TI-009',
    'TI-025',
    'TI-026',
  ]);
});

test('evidence validation rejects open proof rows without deferred blocker records', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-open-rows-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio'],
      },
      latestVerifiedHelm: { revision: 68, status: 'deployed' },
      openProofRows: ['TI-001'],
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(
      path.join(tmp, 'README.md'),
      [
        '# Tenant Isolation Audit Evidence',
        '',
        '- Last verified Helm revision: `68`',
        '- Expected tenants:',
        '  - `kgf-studio`',
      ].join('\n'),
    );
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `68`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(helmValuesPath, oneTenantHelmValues);

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(result.errors.join('\n'), /openProofRows require deferredBlockers/i);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects stale README and context revisions', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: 'tenant-isolation-audit-test',
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio'],
      },
      latestVerifiedHelm: { revision: 66, status: 'deployed' },
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(path.join(tmp, 'README.md'), '- Last verified Helm revision: `64`\n');
    const worklist = [
      '| ID | Boundary | Required invariant | Evidence | Status |',
      '| --- | --- | --- | --- | --- |',
      '| TI-001 | boundary | invariant | evidence | PARTIAL: needs UAT. |',
      '',
      '## Closure Rule',
      '',
      'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
    ].join('\n');
    writeFileSync(path.join(tmp, 'WORKLIST.md'), worklist);
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      '- Latest verified Helm status: release `vevyiz-tenants`, revision `65`, status `deployed`.\n',
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(helmValuesPath, oneTenantHelmValues);

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(result.errors.join('\n'), /README.*revision.*64.*does not match.*66/i);
    assert.match(result.errors.join('\n'), /CURRENT_TASK.*revision.*65.*does not match.*66/i);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects context pointing at a different artifact', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-context-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio'],
      },
      latestVerifiedHelm: { revision: 66, status: 'deployed' },
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(path.join(tmp, 'README.md'), '- Last verified Helm revision: `66`\n');
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        '- Current audit artifact: `artifacts/tenant-isolation-audit-other/README.md`.',
        '- Current boundary worklist: `artifacts/tenant-isolation-audit-other/WORKLIST.md`.',
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `66`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(helmValuesPath, oneTenantHelmValues);

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(result.errors.join('\n'), /CURRENT_TASK.*audit artifact/i);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects CloudBuild digests that drift from Helm pins', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-digests-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio'],
      },
      latestVerifiedHelm: { revision: 67, status: 'deployed' },
      cloudBuilds: [
        {
          service: 'alerts-service',
          buildId: 'build-1',
          digest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
      ],
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(
      path.join(tmp, 'README.md'),
      [
        '- Last verified Helm revision: `67`',
        '- `alerts-service`: build `build-1`, digest `sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`.',
      ].join('\n'),
    );
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `67`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(
      helmValuesPath,
      [
        'runtimePlaceholders:',
        '  keycloak-allowed-tenants-overlay: kgf-studio',
        'tenantCatalog:',
        '  tenants:',
        '    - realm: kgf-studio',
        'images:',
        '  alerts-service:',
        '    repository: asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/alerts-service',
        '    digest: sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      ].join('\n'),
    );

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(
      result.errors.join('\n'),
      /alerts-service.*Helm digest.*does not match.*EVIDENCE\.json/i,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects CloudBuild digests that are missing from README proof', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-readme-digests-'));
  try {
    const digest = 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio'],
      },
      latestVerifiedHelm: { revision: 67, status: 'deployed' },
      cloudBuilds: [
        {
          service: 'alerts-service',
          buildId: 'build-1',
          digest,
        },
      ],
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(
      path.join(tmp, 'README.md'),
      [
        '- Last verified Helm revision: `67`',
        '- `alerts-service`: build `build-1`, digest `sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd`.',
      ].join('\n'),
    );
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `67`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(
      helmValuesPath,
      [
        'runtimePlaceholders:',
        '  keycloak-allowed-tenants-overlay: kgf-studio',
        'tenantCatalog:',
        '  tenants:',
        '    - realm: kgf-studio',
        'images:',
        '  alerts-service:',
        '    repository: asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/alerts-service',
        `    digest: ${digest}`,
      ].join('\n'),
    );

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(
      result.errors.join('\n'),
      /alerts-service.*README\.md.*does not include.*CloudBuild digest/i,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects expected tenants that drift from Helm tenant catalog', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-catalog-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio', 'bhive-workspace'],
      },
      latestVerifiedHelm: { revision: 67, status: 'deployed' },
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(path.join(tmp, 'README.md'), '- Last verified Helm revision: `67`\n');
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `67`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(
      helmValuesPath,
      [
        'runtimePlaceholders:',
        '  keycloak-allowed-tenants-overlay: kgf-studio,bhive-workspace',
        'tenantCatalog:',
        '  tenants:',
        '    - realm: kgf-studio',
        '    - realm: indian-oil-corp',
        '    - realm: bhive-workspace',
      ].join('\n'),
    );

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(
      result.errors.join('\n'),
      /environment\.expectedTenants \(kgf-studio, bhive-workspace\).*tenantCatalog.*\(kgf-studio, indian-oil-corp, bhive-workspace\)/i,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects expected tenants that drift from Keycloak allowed tenants overlay', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-allowed-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio', 'indian-oil-corp', 'bhive-workspace'],
      },
      latestVerifiedHelm: { revision: 67, status: 'deployed' },
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(path.join(tmp, 'README.md'), '- Last verified Helm revision: `67`\n');
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `67`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(
      helmValuesPath,
      [
        'runtimePlaceholders:',
        '  keycloak-allowed-tenants-overlay: kgf-studio,bhive-workspace',
        'tenantCatalog:',
        '  tenants:',
        '    - realm: kgf-studio',
        '    - realm: indian-oil-corp',
        '    - realm: bhive-workspace',
      ].join('\n'),
    );

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(
      result.errors.join('\n'),
      /environment\.expectedTenants \(kgf-studio, indian-oil-corp, bhive-workspace\).*keycloak-allowed-tenants-overlay \(kgf-studio, bhive-workspace\)/i,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects README expected tenants that drift from evidence', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-readme-tenants-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio', 'indian-oil-corp', 'bhive-workspace'],
      },
      latestVerifiedHelm: { revision: 67, status: 'deployed' },
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(
      path.join(tmp, 'README.md'),
      [
        '# Tenant Isolation Audit Evidence',
        '',
        '- Last verified Helm revision: `67`',
        '- Expected tenants:',
        '  - `kgf-studio`',
        '  - `bhive-workspace`',
      ].join('\n'),
    );
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `67`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(
      helmValuesPath,
      [
        'runtimePlaceholders:',
        '  keycloak-allowed-tenants-overlay: kgf-studio,indian-oil-corp,bhive-workspace',
        'tenantCatalog:',
        '  tenants:',
        '    - realm: kgf-studio',
        '    - realm: indian-oil-corp',
        '    - realm: bhive-workspace',
      ].join('\n'),
    );

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(
      result.errors.join('\n'),
      /README\.md expected tenants \(kgf-studio, bhive-workspace\).*EVIDENCE\.json environment\.expectedTenants \(kgf-studio, indian-oil-corp, bhive-workspace\)/i,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects operational tenants outside configured tenant proof scope', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-operational-tenants-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio', 'pukalakkatt-builders'],
        operationalTenants: ['kgf-studio', 'rogue-tenant'],
      },
      latestVerifiedHelm: { revision: 67, status: 'deployed' },
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(
      path.join(tmp, 'README.md'),
      [
        '# Tenant Isolation Audit Evidence',
        '',
        '- Last verified Helm revision: `67`',
        '- Expected tenants:',
        '  - `kgf-studio`',
        '  - `pukalakkatt-builders`',
        '- Operational proof tenants:',
        '  - `kgf-studio`',
        '  - `rogue-tenant`',
      ].join('\n'),
    );
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `67`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(
      helmValuesPath,
      [
        'runtimePlaceholders:',
        '  keycloak-allowed-tenants-overlay: kgf-studio,pukalakkatt-builders',
        'tenantCatalog:',
        '  tenants:',
        '    - realm: kgf-studio',
        '    - realm: pukalakkatt-builders',
      ].join('\n'),
    );

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(
      result.errors.join('\n'),
      /environment\.operationalTenants.*must be a subset of expectedTenants/i,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('evidence validation rejects README operational proof tenants that drift from evidence', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tenant-evidence-readme-operational-tenants-'));
  try {
    const evidence = {
      schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
      artifactId: path.basename(tmp),
      environment: {
        namespace: 'vevyiz-tenants',
        helmRelease: 'vevyiz-tenants',
        expectedTenants: ['kgf-studio', 'pukalakkatt-builders'],
        operationalTenants: ['kgf-studio', 'pukalakkatt-builders'],
      },
      latestVerifiedHelm: { revision: 67, status: 'deployed' },
      openProofRows: ['TI-001'],
      deferredBlockers: deferredBlockersFor(),
      verifiedCommands: [
        {
          name: 'release gate',
          command: 'pnpm run check:tenant-isolation:release-gate',
          result: 'pass',
        },
      ],
    };
    writeFileSync(path.join(tmp, 'EVIDENCE.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(
      path.join(tmp, 'README.md'),
      [
        '# Tenant Isolation Audit Evidence',
        '',
        '- Last verified Helm revision: `67`',
        '- Expected tenants:',
        '  - `kgf-studio`',
        '  - `pukalakkatt-builders`',
        '- Operational proof tenants:',
        '  - `kgf-studio`',
      ].join('\n'),
    );
    writeFileSync(
      path.join(tmp, 'WORKLIST.md'),
      [
        '| ID | Boundary | Required invariant | Evidence | Status |',
        '| --- | --- | --- | --- | --- |',
        '| TI-001 | boundary | invariant | evidence | PARTIAL: four-tenant UAT remains required. |',
        '',
        '## Closure Rule',
        '',
        'Do not call the tenant-isolation goal complete until every `DEFERRED` row is converted to `PASS` with command/runtime evidence, or a human-approved production exception is recorded with scope and expiry; `pnpm run check:tenant-isolation:release-gate:strict` passes; the load-test preflight and selected load scenarios run; and four-tenant product UAT runs with real users and operational topology.',
      ].join('\n'),
    );
    const contextPath = path.join(tmp, 'CURRENT_TASK.md');
    writeFileSync(
      contextPath,
      [
        `- Current audit artifact: \`artifacts/${path.basename(tmp)}/README.md\`.`,
        `- Current boundary worklist: \`artifacts/${path.basename(tmp)}/WORKLIST.md\`.`,
        '- Latest verified Helm status: release `vevyiz-tenants`, revision `67`, status `deployed`.',
      ].join('\n'),
    );
    const helmValuesPath = path.join(tmp, 'values.yaml');
    writeFileSync(
      helmValuesPath,
      [
        'runtimePlaceholders:',
        '  keycloak-allowed-tenants-overlay: kgf-studio,pukalakkatt-builders',
        'tenantCatalog:',
        '  tenants:',
        '    - realm: kgf-studio',
        '    - realm: pukalakkatt-builders',
      ].join('\n'),
    );

    const result = validateEvidenceBundle({
      artifactDir: tmp,
      contextPath,
      worklistPath: path.join(tmp, 'WORKLIST.md'),
      helmValuesPath,
    });

    assert.match(
      result.errors.join('\n'),
      /README\.md operational proof tenants.*must match EVIDENCE\.json environment\.operationalTenants/i,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
