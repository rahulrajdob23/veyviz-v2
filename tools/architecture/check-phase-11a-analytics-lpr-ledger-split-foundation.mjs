#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11a-analytics-lpr-ledger-split-foundation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11a-analytics-lpr-ledger-split-foundation.md';

const REQUIRED_MODULES = [
  {
    name: 'analytics-core',
    owner: 'analytics-core-service',
    moduleFile: 'services/analytics/src/modules/analytics-core.module.ts',
    controllerFile: 'services/analytics/src/domains/analytics-core/analytics-core.controller.ts',
    compatibilityCommands: [
      'analytics.perimeters',
      'analytics.history',
      'analytics.kpis',
      'analytics.trends',
      'analytics.ai_rule_measurements.ingest',
      'analytics.delete_perimeter',
      'analytics.reset_camera',
    ],
  },
  {
    name: 'lpr',
    owner: 'lpr-service',
    moduleFile: 'services/analytics/src/modules/lpr.module.ts',
    controllerFile: 'services/analytics/src/domains/lpr/lpr.controller.ts',
    compatibilityCommands: [
      'analytics.lnpr_events',
      'analytics.lnpr_stats',
      'analytics.lpr_visit_sessions',
      'analytics.lpr_recognitions.ingest',
      'analytics.lpr_vehicle_policies.list',
      'analytics.lpr_purposes.replace',
      'analytics.lpr_visit_sessions.rebuild',
    ],
  },
  {
    name: 'operations-ledger',
    owner: 'operations-ledger-service',
    moduleFile: 'services/analytics/src/modules/operations-ledger.module.ts',
    controllerFile:
      'services/analytics/src/domains/operations-ledger/operations-ledger.controller.ts',
    compatibilityCommands: [
      'operations.ledger.events',
      'operations.ledger.events.review',
      'operations.ledger.exceptions.get',
      'operations.ledger.rule_instances.create',
      'operations.ledger.evidence_health',
      'operations.ledger.reports.create',
    ],
  },
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11A',
  'Objective',
  'Internal Split Foundation',
  'Contract Names And Ownership',
  'No Route, DB, Or Redis Change',
  'Guardrails',
  'Validation',
  'Residual Risks',
  'analytics-core-service',
  'lpr-service',
  'operations-ledger-service',
  'liveMutationPerformed=false',
  'routeChangesPerformed=false',
  'dbChangePerformed=false',
  'redisStreamMutationPerformed=false',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11A file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequiredFile(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireExactValue(result, key, expected) {
  if (result?.[key] !== expected) {
    errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireMinArrayLength(result, key, minLength) {
  const actual = key.split('.').reduce((value, part) => value?.[part], result);
  if (!Array.isArray(actual) || actual.length < minLength) {
    errors.push(`${key} must contain at least ${minLength} entries.`);
  }
}

function requireArrayIncludes(result, path, requiredValues) {
  const actual = path.split('.').reduce((value, key) => value?.[key], result);
  if (!Array.isArray(actual)) {
    errors.push(`${path} must be an array.`);
    return;
  }
  for (const required of requiredValues) {
    if (!actual.includes(required)) {
      errors.push(`${path} must include ${JSON.stringify(required)}.`);
    }
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function requireSourceCommand(controllerFile, command) {
  const source = readRequiredFile(controllerFile);
  if (!source.includes(`@MessagePattern({ cmd: '${command}' })`)) {
    errors.push(`${controllerFile} must own compatibility command ${command}.`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireExactValue(result, 'phase', '11A');
  requireExactValue(result, 'objective', 'analytics-lpr-ledger-split-foundation');
  requireExactValue(result, 'liveMutationPerformed', false);
  requireExactValue(result, 'routeChangesPerformed', false);
  requireExactValue(result, 'dbChangePerformed', false);
  requireExactValue(result, 'redisStreamMutationPerformed', false);
  requireExactValue(result, 'productionReady', false);
  requireMinArrayLength(result, 'guardrails', 6);
  requireMinArrayLength(result, 'validationPlan', 3);
  requireMinArrayLength(result, 'residualRisks', 3);

  if (!Array.isArray(result.internalModules)) {
    errors.push('internalModules must be an array.');
  } else {
    for (const required of REQUIRED_MODULES) {
      const module = result.internalModules.find((item) => item.name === required.name);
      if (!module) {
        errors.push(`internalModules must include ${required.name}.`);
        continue;
      }
      if (module.owner !== required.owner) {
        errors.push(`${required.name}.owner must be ${required.owner}.`);
      }
      if (module.moduleFile !== required.moduleFile) {
        errors.push(`${required.name}.moduleFile must be ${required.moduleFile}.`);
      }
      if (module.controllerFile !== required.controllerFile) {
        errors.push(`${required.name}.controllerFile must be ${required.controllerFile}.`);
      }
      requireArrayIncludes(
        { module },
        'module.compatibilityCommands',
        required.compatibilityCommands,
      );
      readRequiredFile(required.moduleFile);
      for (const command of required.compatibilityCommands) {
        requireSourceCommand(required.controllerFile, command);
      }
    }
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11A analytics LPR ledger split foundation failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11A analytics LPR ledger split foundation passed.');
