#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11i-analytics-dashboard-read-model-ownership.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11i-analytics-dashboard-read-model-ownership.md';

const GATEWAY_DASHBOARD_SERVICE = 'services/api-gateway/src/api/dashboard/dashboard.service.ts';
const ANALYTICS_CORE_CONTROLLER =
  'services/analytics/src/domains/analytics-core/analytics-core.controller.ts';
const DASHBOARD_COMMANDS =
  'services/analytics/src/domains/analytics-core/dashboard-read-model.commands.ts';
const DASHBOARD_READ_MODEL_SERVICE =
  'services/analytics/src/services/dashboard-read-model.service.ts';
const ANALYTICS_RUNTIME_MODULE = 'services/analytics/src/modules/analytics-runtime.module.ts';
const QA_PREONBOARDING_VALUES = 'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml';

const REQUIRED_COMMANDS = ['dashboard.snapshot', 'dashboard.history', 'dashboard.events'];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11I',
  'Objective',
  'Gateway Dashboard Routing',
  'Analytics-Core Ownership',
  'No Route, DB, Redis, Or Write Change',
  'CQRS And JetStream',
  'Live Smoke',
  'Guardrails',
  'Validation',
  'Residual Risks',
  'liveMutationPerformed=true',
  'gatewayDashboardRoutesTargetAnalytics=true',
  'liveDashboardReadSmokeStatus=pass',
  'legalAcceptanceSatisfiedThroughRealApi=true',
  'apiGatewayTypedResponseObserved=true',
  'legalPreconditionObserved=false',
  'liveRolloutProven=true',
  'dashboardReadIamBootstrapApplied=true',
  'dashboardPermissionCatalogSeeded=true',
  'dashboardReadIamDurableHelmBootstrapReconciled=true',
  'qaPrimaryViewerBootstrapUsername=tenant-a-read-only-user@veyviz.com',
  'qaSecondaryViewerBootstrapUsername=tenant-b-read-only-user@veyviz.com',
  'tenantADashboardSmokeStatus=pass',
  'tenantBDashboardSmokeStatus=pass',
  'topologyDashboardSourcePreserved=true',
  'productionReady=false',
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
    errors.push(`Missing required Phase 11I file: ${filePath}`);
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);
const gatewaySource = readRequiredFile(GATEWAY_DASHBOARD_SERVICE);
const controllerSource = readRequiredFile(ANALYTICS_CORE_CONTROLLER);
const commandsSource = readRequiredFile(DASHBOARD_COMMANDS);
const readModelSource = readRequiredFile(DASHBOARD_READ_MODEL_SERVICE);
const runtimeModuleSource = readRequiredFile(ANALYTICS_RUNTIME_MODULE);
const qaPreonboardingSource = readRequiredFile(QA_PREONBOARDING_VALUES);

if (result) {
  requireExactValue(result, 'phase', '11I');
  requireExactValue(result, 'objective', 'analytics-dashboard-read-model-ownership');
  requireExactValue(result, 'dashboardReadModelOwner', 'analytics-core');
  requireExactValue(result, 'liveMutationPerformed', true);
  requireExactValue(result, 'gatewayDashboardRoutesTargetAnalytics', true);
  requireExactValue(result, 'analyticsCoreDashboardCommandsRegistered', true);
  requireExactValue(result, 'dashboardReadModelServiceCreated', true);
  requireExactValue(result, 'liveDashboardReadSmokeExecuted', true);
  requireExactValue(result, 'liveDashboardReadSmokeStatus', 'pass');
  requireExactValue(result, 'liveRolloutProven', true);
  requireExactValue(result, 'dashboardReadIamBootstrapApplied', true);
  requireExactValue(result, 'dashboardPermissionCatalogSeeded', true);
  requireExactValue(result, 'dashboardReadIamDurableHelmBootstrapReconciled', true);
  requireExactValue(
    result,
    'qaPrimaryViewerBootstrapUsername',
    'tenant-a-read-only-user@veyviz.com',
  );
  requireExactValue(
    result,
    'qaSecondaryViewerBootstrapUsername',
    'tenant-b-read-only-user@veyviz.com',
  );
  requireExactValue(result, 'tenantADashboardSmokeStatus', 'pass');
  requireExactValue(result, 'tenantBDashboardSmokeStatus', 'pass');
  requireExactValue(result, 'legalAcceptanceSatisfiedThroughRealApi', true);
  requireExactValue(result, 'apiGatewayTypedResponseObserved', true);
  requireExactValue(result, 'webHtml404Observed', false);
  requireExactValue(result, 'legalPreconditionObserved', false);
  requireExactValue(result, 'oidcMismatchObserved', false);
  requireExactValue(result, 'topologyDashboardSourcePreserved', true);
  requireExactValue(result, 'topologyTrafficSwitched', false);
  requireExactValue(result, 'publicRouteChanged', false);
  requireExactValue(result, 'dbMigrationPerformed', false);
  requireExactValue(result, 'redisStreamChanged', false);
  requireExactValue(result, 'writeEndpointsAdded', false);
  requireExactValue(result, 'tenantAuthPreserved', true);
  requireExactValue(result, 'jetstreamDecision', 'deferred');
  requireExactValue(result, 'productionReady', false);
  requireExactValue(result, 'gatewayServiceFile', GATEWAY_DASHBOARD_SERVICE);
  requireExactValue(result, 'analyticsControllerFile', ANALYTICS_CORE_CONTROLLER);
  requireExactValue(result, 'dashboardCommandContractFile', DASHBOARD_COMMANDS);
  requireExactValue(result, 'dashboardReadModelServiceFile', DASHBOARD_READ_MODEL_SERVICE);
  requireExactValue(result, 'analyticsRuntimeModuleFile', ANALYTICS_RUNTIME_MODULE);
  requireArrayIncludes(result, 'dashboardReadModelCommands', REQUIRED_COMMANDS);
  requireExactValue(result, 'liveDashboardReadSmokeBlocker', '');
  if (
    !Array.isArray(result.dashboardLiveSmokeRoutes) ||
    result.dashboardLiveSmokeRoutes.length !== 4
  ) {
    errors.push('dashboardLiveSmokeRoutes must include tenant A/B snapshot and history results.');
  } else {
    const routeStatuses = new Map(
      result.dashboardLiveSmokeRoutes.map((route) => [
        `${route.tenant}:${route.route}`,
        route.status,
      ]),
    );
    for (const tenant of ['tenant-a', 'tenant-b']) {
      for (const route of ['/web-api/dashboard/snapshot', '/web-api/dashboard/history']) {
        if (routeStatuses.get(`${tenant}:${route}`) !== 200) {
          errors.push(`${tenant} ${route} live smoke status must be 200 JSON.`);
        }
      }
    }
    for (const route of result.dashboardLiveSmokeRoutes) {
      if (route.bodyKind !== 'json') {
        errors.push(`${route.tenant} ${route.route} live smoke bodyKind must be json.`);
      }
    }
  }
  requireArrayIncludes(result, 'guardrails', [
    'Gateway dashboard routes target analytics-service, not topology-service.',
    'Analytics-core owns dashboard snapshot, history, and events command handlers.',
    'Topology dashboard behavior is preserved as an upstream source dependency for this phase.',
    'No public HTTP route path was changed.',
    'No database migration, Redis stream change, or write endpoint was introduced.',
    'No auth bypass, auth disablement, tenant shortcut, secret value, token, or storage-state artifact was introduced.',
    'JetStream remains deferred until durable projection replay requirements are proven.',
  ]);
}

if (!gatewaySource.includes("hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST']")) {
  errors.push(`${GATEWAY_DASHBOARD_SERVICE} must target analytics-service host env keys.`);
}
if (!gatewaySource.includes("portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT']")) {
  errors.push(`${GATEWAY_DASHBOARD_SERVICE} must target analytics-service port env keys.`);
}
if (gatewaySource.includes("hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST']")) {
  errors.push(`${GATEWAY_DASHBOARD_SERVICE} must not route dashboard directly to topology.`);
}
if (!controllerSource.includes('DASHBOARD_READ_MODEL_COMMANDS')) {
  errors.push(`${ANALYTICS_CORE_CONTROLLER} must consume dashboard read-model command contract.`);
}
for (const command of REQUIRED_COMMANDS) {
  if (!commandsSource.includes(command)) {
    errors.push(`${DASHBOARD_COMMANDS} must include ${command}.`);
  }
}
if (!readModelSource.includes('DashboardReadModelService')) {
  errors.push(`${DASHBOARD_READ_MODEL_SERVICE} must declare DashboardReadModelService.`);
}
if (!readModelSource.includes("hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST']")) {
  errors.push(`${DASHBOARD_READ_MODEL_SERVICE} must preserve topology upstream source.`);
}
if (!runtimeModuleSource.includes('DashboardReadModelService')) {
  errors.push(`${ANALYTICS_RUNTIME_MODULE} must provide DashboardReadModelService.`);
}
if (!qaPreonboardingSource.includes('viewerUsername: tenant-a-read-only-user@veyviz.com')) {
  errors.push(
    `${QA_PREONBOARDING_VALUES} must set tenant A read-only user as primary bootstrap viewer.`,
  );
}
if (!qaPreonboardingSource.includes('viewerUsername: tenant-b-read-only-user@veyviz.com')) {
  errors.push(
    `${QA_PREONBOARDING_VALUES} must keep tenant B read-only user as secondary bootstrap viewer.`,
  );
}
if (!qaPreonboardingSource.includes('adminUsername: tenant-a-admin@veyviz.com')) {
  errors.push(
    `${QA_PREONBOARDING_VALUES} must set tenant A admin bootstrap username for primary QA realm.`,
  );
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);
scanForbiddenFragments(QA_PREONBOARDING_VALUES, qaPreonboardingSource);

if (errors.length) {
  console.error('Phase 11I analytics dashboard read-model ownership failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11I analytics dashboard read-model ownership passed.');
