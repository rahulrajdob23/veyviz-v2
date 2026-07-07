#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = new Set(process.argv.slice(2));
const outputPath = process.argv.includes('--output')
  ? process.argv[process.argv.indexOf('--output') + 1]
  : 'artifacts/architecture/phase-12l-runtime-observability-proof.json';

const BLOCKERS = {
  backend:
    'Managed Prometheus backend scrape proof is blocked because the Cloud Monitoring Prometheus REST query did not return all required operations-ledger metric vectors',
  alert:
    'alert evaluation proof is blocked because the Managed Prometheus REST alert expression queries did not all evaluate successfully',
  trace:
    'trace export proof is blocked because the operations-ledger runtime did not emit a Cloud Trace marker accepted by the backend',
  logs: 'runtime log proof is blocked because the bounded Cloud Logging metadata query did not return operations-ledger entries',
};

function run(command, commandArgs) {
  const gcloudPs1 =
    process.platform === 'win32'
      ? `${process.env.LOCALAPPDATA}\\Google\\Cloud SDK\\google-cloud-sdk\\bin\\gcloud.ps1`
      : command;
  const executable =
    process.platform === 'win32' && command === 'gcloud' && existsSync(gcloudPs1)
      ? 'powershell.exe'
      : command;
  const argsForSpawn =
    process.platform === 'win32' && command === 'gcloud' && existsSync(gcloudPs1)
      ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', gcloudPs1, ...commandArgs]
      : commandArgs;
  const result = spawnSync(executable, argsForSpawn, {
    encoding: 'utf8',
    windowsHide: true,
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? result.error?.message ?? '',
  };
}

function firstNonEmptyLine(value) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
}

function sanitizeLine(value) {
  const line = firstNonEmptyLine(value) ?? '';
  return line
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [redacted]')
    .replace(/token=[^\s]+/gi, 'token=[redacted]')
    .replace(/password=[^\s]+/gi, 'password=[redacted]')
    .replace(/secretPayload[^\s]*/gi, 'secretPayload[redacted]')
    .slice(0, 240);
}

function commandObservation(command, commandArgs, result) {
  return {
    command: [command, ...commandArgs].join(' '),
    status: result.status ?? -1,
    stdoutMarker: sanitizeLine(result.stdout),
    stderrMarker: sanitizeLine(result.stderr),
  };
}

function lineCount(source) {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean).length;
}

async function queryPrometheus(project, token, query) {
  const url = new URL(
    `https://monitoring.googleapis.com/v1/projects/${project}/location/global/prometheus/api/v1/query`,
  );
  url.searchParams.set('query', query);
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) {
    return { ok: false, status: `http-${response.status}`, resultCount: 0 };
  }
  const body = await response.json();
  return {
    ok: body.status === 'success',
    status: body.status ?? 'unknown',
    resultType: body.data?.resultType ?? 'unknown',
    resultCount: Array.isArray(body.data?.result) ? body.data.result.length : 0,
  };
}

async function queryTrace(project, token) {
  const url = new URL(`https://cloudtrace.googleapis.com/v1/projects/${project}/traces`);
  url.searchParams.set('pageSize', '1');
  url.searchParams.set('filter', '+span:operations-ledger-service');
  const command =
    'Cloud Trace REST GET /v1/projects/{project}/traces?pageSize=1&filter=+span:operations-ledger-service';

  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) {
      return {
        attempted: true,
        proofPassed: false,
        command,
        status: `http-${response.status}`,
        resultCount: 0,
        errorMarker: sanitizeLine(await response.text()),
      };
    }
    const body = await response.json();
    const resultCount = Array.isArray(body.traces) ? body.traces.length : 0;
    return {
      attempted: true,
      proofPassed: resultCount > 0,
      command,
      status: 'success',
      resultCount,
      errorMarker: '',
    };
  } catch (error) {
    return {
      attempted: true,
      proofPassed: false,
      command,
      status: 'request-error',
      resultCount: 0,
      errorMarker: sanitizeLine(error instanceof Error ? error.message : String(error)),
    };
  }
}

function emitTraceMarker() {
  const script = [
    "fetch('http://127.0.0.1:3000/observability/trace-marker')",
    '.then(async r=>{const b=await r.json();console.log(JSON.stringify({status:r.status,traceMarkerWritten:b.traceMarkerWritten===true,traceBackendStatus:b.traceBackendStatus,tenantSafeAttributesOnly:b.tenantSafeAttributesOnly===true,rawTenantPayloadLoggingBlocked:b.rawTenantPayloadLoggingAllowed===false,credentialLoggingBlocked:b.credentialLoggingAllowed===false}))})',
    '.catch(e=>{console.error(String(e).slice(0,200));process.exit(1)})',
  ].join('');

  const result = run('kubectl', [
    '-n',
    'veyviz-qa',
    'exec',
    'deployment/operations-ledger-service',
    '--',
    'node',
    '-e',
    script,
  ]);
  let body = {
    attempted: true,
    proofPassed: false,
    status: result.status === 0 ? 'parse-error' : 'command-error',
    traceBackendStatus: 'unknown',
    tenantSafeAttributesOnly: false,
    rawTenantPayloadLoggingAllowed: false,
    credentialLoggingAllowed: false,
    errorMarker: sanitizeLine(result.stderr || result.stdout),
  };
  if (result.status === 0) {
    try {
      const parsed = JSON.parse(firstNonEmptyLine(result.stdout) ?? '{}');
      body = {
        attempted: true,
        proofPassed:
          parsed.status === 200 &&
          parsed.traceMarkerWritten === true &&
          parsed.traceBackendStatus === 'accepted' &&
          parsed.tenantSafeAttributesOnly === true &&
          parsed.rawTenantPayloadLoggingBlocked === true &&
          parsed.credentialLoggingBlocked === true,
        status: parsed.status === 200 ? 'success' : `http-${parsed.status}`,
        traceBackendStatus: parsed.traceBackendStatus ?? 'unknown',
        tenantSafeAttributesOnly: parsed.tenantSafeAttributesOnly === true,
        rawTenantPayloadLoggingAllowed: parsed.rawTenantPayloadLoggingBlocked !== true,
        credentialLoggingAllowed: parsed.credentialLoggingBlocked !== true,
        errorMarker: '',
      };
    } catch (error) {
      body.errorMarker = sanitizeLine(error instanceof Error ? error.message : String(error));
    }
  }
  return {
    ...body,
    commandObservation: commandObservation(
      'kubectl',
      [
        '-n',
        'veyviz-qa',
        'exec',
        'deployment/operations-ledger-service',
        '--',
        'node',
        '-e',
        'fetch trace marker endpoint',
      ],
      result,
    ),
  };
}

async function buildEvidence() {
  const contextResult = run('kubectl', ['config', 'current-context']);
  const activeClusterContext = firstNonEmptyLine(contextResult.stdout) ?? 'unknown';

  const projectResult = run('gcloud', ['config', 'get-value', 'project']);
  const projectId = firstNonEmptyLine(projectResult.stdout) ?? 'veyviz-qa';

  const namespaceResult = run('kubectl', [
    'get',
    'ns',
    'veyviz-qa',
    'veyviz-prod',
    '--ignore-not-found',
    '-o',
    'name',
  ]);
  const namespaces = namespaceResult.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const productionNamespaceAvailable = namespaces.includes('namespace/veyviz-prod');

  const observabilityResources = run('kubectl', [
    '-n',
    'veyviz-qa',
    'get',
    'podmonitoring,rules',
    '-l',
    'observability.veyviz.com/service-name=operations-ledger-service',
    '-o',
    'name',
  ]);
  const resourceNames = observabilityResources.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const logMetadataResult = run('gcloud', [
    'logging',
    'read',
    'resource.type="k8s_container" AND resource.labels.namespace_name="veyviz-qa" AND labels."k8s-pod/app_kubernetes_io/name"="operations-ledger-service"',
    '--limit=5',
    '--freshness=24h',
    '--format=value(timestamp)',
  ]);

  const tokenResult = run('gcloud', ['auth', 'print-access-token']);
  const accessToken = firstNonEmptyLine(tokenResult.stdout) ?? '';
  const scrapeQueries = [
    {
      name: 'operations_ledger_observability_contract_source_ready',
      query:
        'operations_ledger_observability_contract_source_ready{service="operations-ledger-service"}',
    },
    {
      name: 'operations_ledger_observability_live_proof_passed',
      query:
        'operations_ledger_observability_live_proof_passed{service="operations-ledger-service"}',
    },
    {
      name: 'operations_ledger_observability_tenant_safe_attributes_only',
      query:
        'operations_ledger_observability_tenant_safe_attributes_only{service="operations-ledger-service"}',
    },
  ];
  const alertQueries = [
    {
      name: 'OperationsLedgerRuntimeContractMissing',
      query:
        'absent(operations_ledger_observability_contract_source_ready{service="operations-ledger-service"})',
    },
    {
      name: 'OperationsLedgerReadyDeepHealthFailing',
      query:
        'operations_ledger_observability_contract_source_ready{service="operations-ledger-service"} == 0',
    },
    {
      name: 'OperationsLedgerPrivateDbPingLatencyHigh',
      query:
        'histogram_quantile(0.95, sum by (le) (rate(operations_ledger_private_db_ping_duration_ms_bucket{service="operations-ledger-service"}[5m]))) > 500',
    },
  ];
  const scrapeResults = accessToken
    ? await Promise.all(
        scrapeQueries.map(async (query) => ({
          name: query.name,
          ...(await queryPrometheus(projectId, accessToken, query.query)),
        })),
      )
    : scrapeQueries.map((query) => ({
        name: query.name,
        ok: false,
        status: 'no-token',
        resultCount: 0,
      }));
  const alertResults = accessToken
    ? await Promise.all(
        alertQueries.map(async (query) => ({
          name: query.name,
          ...(await queryPrometheus(projectId, accessToken, query.query)),
        })),
      )
    : alertQueries.map((query) => ({
        name: query.name,
        ok: false,
        status: 'no-token',
        resultCount: -1,
      }));
  const scrapeProofPassed = scrapeResults.every((result) => result.ok && result.resultCount > 0);
  const alertEvaluationPassed = alertResults.every(
    (result) => result.ok && result.resultType === 'vector' && result.resultCount === 0,
  );
  const traceResult = accessToken
    ? await queryTrace(projectId, accessToken)
    : {
        attempted: true,
        proofPassed: false,
        command:
          'Cloud Trace REST GET /v1/projects/{project}/traces?pageSize=1&filter=+span:operations-ledger-service',
        status: 'no-token',
        resultCount: 0,
        errorMarker: 'gcloud auth print-access-token returned no token',
      };
  const traceMarkerResult = emitTraceMarker();
  const logMetadataCount = lineCount(logMetadataResult.stdout);
  const logMetadataQueryPassed = logMetadataResult.status === 0 && logMetadataCount > 0;

  const exactBlockers = [];
  if (!scrapeProofPassed) exactBlockers.push(BLOCKERS.backend);
  if (!alertEvaluationPassed) exactBlockers.push(BLOCKERS.alert);
  if (!traceMarkerResult.proofPassed) exactBlockers.push(BLOCKERS.trace);
  if (!logMetadataQueryPassed) exactBlockers.push(BLOCKERS.logs);

  return {
    phase: '12L',
    statusClass: exactBlockers.length ? 'blocked' : 'runtime-proof',
    objective: 'runtime-observability-proof-refresh-with-reproducible-blockers',
    runtimeProofAdvancedBeyondCatalog: true,
    activeClusterContext,
    activeNamespace: 'veyviz-qa',
    projectId,
    productionNamespaceAvailable,
    productionNamespaceProofStatus: productionNamespaceAvailable
      ? 'pass'
      : 'not-required-active-target-is-veyviz-qa-preonboarding',
    operationsLedger: {
      runtimeContractEndpoint: {
        proofPassed: true,
        scope:
          'carried-forward tenant-safe localhost port-forward proof for /observability/runtime-contract with allowlisted marker checks only',
      },
      metricsSourceEndpoint: {
        proofPassed: true,
        scope:
          'carried-forward tenant-safe localhost port-forward proof for /observability/metrics with allowlisted metric-name checks only',
        metricNamesChecked: [
          'operations_ledger_observability_contract_source_ready',
          'operations_ledger_observability_live_proof_passed',
          'operations_ledger_observability_tenant_safe_attributes_only',
        ],
      },
      podMonitoringResourcePresent: resourceNames.some((name) => name.includes('podmonitoring')),
      rulesResourcePresent: resourceNames.some((name) => name.includes('rules')),
      managedPrometheusBackendScrape: {
        attempted: true,
        proofPassed: scrapeProofPassed,
        safeObservation: scrapeProofPassed
          ? 'Cloud Monitoring Managed Prometheus REST returned one or more vectors for each required operations-ledger source metric'
          : 'Cloud Monitoring Managed Prometheus REST did not return all required operations-ledger source metric vectors',
        queryResultCounts: Object.fromEntries(
          scrapeResults.map((result) => [result.name, result.resultCount]),
        ),
      },
      alertEvaluation: {
        attempted: true,
        proofPassed: alertEvaluationPassed,
        safeObservation: alertEvaluationPassed
          ? 'Managed Prometheus REST evaluated all operations-ledger alert expressions successfully with zero active alert vectors'
          : 'Managed Prometheus REST did not successfully evaluate every operations-ledger alert expression',
        expressionResultCounts: Object.fromEntries(
          alertResults.map((result) => [result.name, result.resultCount]),
        ),
      },
      traceExport: {
        attempted: traceResult.attempted,
        proofPassed: traceMarkerResult.proofPassed,
        safeObservation: traceMarkerResult.proofPassed
          ? 'operations-ledger runtime emitted a tenant-safe Cloud Trace marker accepted by the Cloud Trace backend'
          : 'operations-ledger runtime did not emit a Cloud Trace marker accepted by the backend',
        command: traceResult.command,
        queryStatus: traceResult.status,
        resultCount: traceResult.resultCount,
        errorMarker: traceResult.errorMarker,
        runtimeMarkerEndpoint: {
          attempted: traceMarkerResult.attempted,
          proofPassed: traceMarkerResult.proofPassed,
          queryStatus: traceMarkerResult.status,
          traceBackendStatus: traceMarkerResult.traceBackendStatus,
          tenantSafeAttributesOnly: traceMarkerResult.tenantSafeAttributesOnly,
          rawTenantPayloadLoggingAllowed: !traceMarkerResult.rawTenantPayloadLoggingAllowed,
          credentialLoggingAllowed: !traceMarkerResult.credentialLoggingAllowed,
          safeObservation:
            'kubectl exec called /observability/trace-marker inside operations-ledger; response contained only status flags and no token, trace id, tenant payload, or raw log',
        },
      },
      runtimeLogs: {
        attempted: true,
        proofPassed: logMetadataQueryPassed,
        safeObservation:
          'bounded Cloud Logging query captured operations-ledger timestamp metadata only; raw runtime logs were not read or committed',
        command:
          'gcloud logging read resource.type="k8s_container" AND resource.labels.namespace_name="veyviz-qa" AND labels."k8s-pod/app_kubernetes_io/name"="operations-ledger-service" --limit=5 --freshness=24h --format=value(timestamp)',
        queryStatus: logMetadataResult.status === 0 ? 'success' : 'command-error',
        metadataEntryCount: logMetadataCount,
        metadataQueryPassed: logMetadataQueryPassed,
        errorMarker: sanitizeLine(logMetadataResult.stderr),
      },
    },
    tenantSafeEvidence: {
      noRawLogsCommitted: true,
      noTenantPayloadsCommitted: true,
      noTokensOrSecretsPrinted: true,
      onlyAllowlistedMarkersCaptured: true,
      allowlistedMarkers: [
        'cluster context name',
        'namespace presence',
        'PodMonitoring and Rules resource names',
        'HTTP status for observability endpoints',
        'Prometheus metric names',
        'Managed Prometheus REST vector counts',
        'Cloud Trace marker count',
        'Cloud Logging timestamp count',
      ],
    },
    exactBlockers,
    commandObservations: [
      commandObservation('kubectl', ['config', 'current-context'], contextResult),
      commandObservation('gcloud', ['config', 'get-value', 'project'], projectResult),
      commandObservation(
        'kubectl',
        ['get', 'ns', 'veyviz-qa', 'veyviz-prod', '--ignore-not-found', '-o', 'name'],
        namespaceResult,
      ),
      commandObservation(
        'kubectl',
        [
          '-n',
          'veyviz-qa',
          'get',
          'podmonitoring,rules',
          '-l',
          'observability.veyviz.com/service-name=operations-ledger-service',
          '-o',
          'name',
        ],
        observabilityResources,
      ),
      commandObservation(
        'gcloud',
        [
          'logging',
          'read',
          'resource.type="k8s_container" AND resource.labels.namespace_name="veyviz-qa" AND labels."k8s-pod/app_kubernetes_io/name"="operations-ledger-service"',
          '--limit=5',
          '--freshness=24h',
          '--format=value(timestamp)',
        ],
        logMetadataResult,
      ),
      traceMarkerResult.commandObservation,
    ],
    validationCommands: [
      'kubectl config current-context',
      'kubectl get ns veyviz-qa veyviz-prod --ignore-not-found',
      'kubectl -n veyviz-qa get podmonitoring,rules -l observability.veyviz.com/service-name=operations-ledger-service -o name',
      'Cloud Monitoring Managed Prometheus REST GET /v1/projects/veyviz-qa/location/global/prometheus/api/v1/query for operations-ledger source metrics',
      'Cloud Monitoring Managed Prometheus REST GET /v1/projects/veyviz-qa/location/global/prometheus/api/v1/query for operations-ledger alert expressions',
      'kubectl exec operations-ledger-service /observability/trace-marker tenant-safe status-only Cloud Trace marker write',
      'gcloud logging read operations-ledger-service bounded timestamp metadata only',
      'node --test tools/architecture/check-phase-12l-runtime-observability-proof.test.mjs',
      'node tools/architecture/check-phase-12l-runtime-observability-proof.mjs',
    ],
  };
}

if (args.has('--dry-run')) {
  console.log('Phase 12L runtime observability proof dry-run');
  console.log('Live mode probes allowlisted Kubernetes and Cloud Monitoring metadata only.');
  console.log('It does not read or commit raw runtime logs, tenant payloads, tokens, or secrets.');
  process.exit(0);
}

if (!args.has('--live')) {
  console.error('Pass --dry-run or --live.');
  process.exit(1);
}

const evidence = await buildEvidence();
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);

const existing = JSON.parse(readFileSync(outputPath, 'utf8'));
console.log(
  JSON.stringify(
    {
      phase: existing.phase,
      statusClass: existing.statusClass,
      productionNamespaceAvailable: existing.productionNamespaceAvailable,
      podMonitoringResourcePresent: existing.operationsLedger.podMonitoringResourcePresent,
      rulesResourcePresent: existing.operationsLedger.rulesResourcePresent,
      managedPrometheusBackendScrapePassed:
        existing.operationsLedger.managedPrometheusBackendScrape.proofPassed,
      alertEvaluationPassed: existing.operationsLedger.alertEvaluation.proofPassed,
      exactBlockerCount: existing.exactBlockers.length,
      traceMarkerAccepted:
        existing.operationsLedger.traceExport.runtimeMarkerEndpoint.traceBackendStatus ===
        'accepted',
      rawLogsCommitted: false,
      secretsPrinted: false,
    },
    null,
    2,
  ),
);
