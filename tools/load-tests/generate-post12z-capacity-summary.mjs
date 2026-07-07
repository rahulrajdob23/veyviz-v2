#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const paths = {
  contractSummary:
    'artifacts/load-tests/post12z-contract-smoke-rev114-20260615-140214/contract-smoke-20260615-140217-summary.json',
  stressSummary:
    'artifacts/load-tests/post12z-stress100-post-fit-20260615-140335/hpa-stress-100-20260615-140337-summary.json',
  stressFailures:
    'artifacts/load-tests/post12z-stress100-post-fit-20260615-140335/failure-waterfall.json',
  stressDiagnosticSummary:
    'artifacts/load-tests/post12z-stress100-diagnostic-20260615-150619/hpa-stress-100-20260615-150621-summary.json',
  spikeBeforeSummary:
    'artifacts/load-tests/post12z-spike250-warm-hpa-full-20260615-131507/hpa-spike-250-20260615-131509-summary.json',
  spikeBeforeFailures:
    'artifacts/load-tests/post12z-spike250-warm-hpa-full-20260615-131507/failure-waterfall.json',
  spikeAfterSummary:
    'artifacts/load-tests/post12z-spike250-post-fit-20260615-134510/hpa-spike-250-20260615-134513-summary.json',
  runtimeSample:
    'artifacts/load-tests/post12z-runtime-samples/20260615T083337Z/sample-runtime-sample.json',
};

function readJson(file, fallback = null) {
  if (!file) return fallback;
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function metric(summary, name, key = 'value', fallback = 0) {
  return summary?.metrics?.[name]?.[key] ?? fallback;
}

function percentile(summary, name, p, fallback = 0) {
  return summary?.metrics?.[name]?.[p] ?? fallback;
}

function summaryFromK6(name, configured, file, failureFile = null, decisionOverride = null) {
  const summary = readJson(file);
  const failures = readJson(failureFile, { count: 0, byStatus: {}, byErrorType: {}, byRoute: {} });
  const requestCount = metric(summary, 'http_reqs', 'count');
  const statusCounts = {
    0: 0,
    200: requestCount - (failures.count ?? 0),
    302: 0,
    401: 0,
    429: 0,
    '5xx': 0,
  };
  for (const [status, count] of Object.entries(failures.byStatus ?? {})) {
    statusCounts[status] = (statusCounts[status] ?? 0) + count;
  }
  const httpFailedRate = metric(summary, 'http_req_failed', 'value');
  const http5xxCount = metric(summary, 'server_errors', 'count');
  const authFailureRate = metric(summary, 'auth_failures', 'value');
  const sessionFailureRate = metric(summary, 'session_failures', 'value');
  const timeoutCount = Number(failures.byErrorType?.timeout ?? 0);
  const clean =
    httpFailedRate === 0 &&
    authFailureRate === 0 &&
    sessionFailureRate === 0 &&
    http5xxCount === 0 &&
    timeoutCount === 0 &&
    Number(statusCounts['401'] ?? 0) === 0 &&
    Number(statusCounts['429'] ?? 0) === 0;

  return {
    name,
    configured,
    sourceSummary: file,
    sourceFailureWaterfall: failureFile,
    decision: decisionOverride ?? (clean ? 'PASS' : 'HOLD_FOR_FIXES'),
    maxVus: metric(summary, 'vus_max', 'max', metric(summary, 'vus', 'max')),
    avgRps: Number(metric(summary, 'http_reqs', 'rate').toFixed(2)),
    requestCount,
    latencyMs: {
      p50: percentile(summary, 'http_req_duration', 'med'),
      p95: percentile(summary, 'http_req_duration', 'p(95)'),
      p99: percentile(summary, 'http_req_duration', 'p(99)'),
      max: percentile(summary, 'http_req_duration', 'max'),
    },
    statusCounts,
    httpFailedRate,
    http5xxCount,
    timeoutCount,
    authFailureRate,
    sessionFailureRate,
    failureWaterfall: failures,
  };
}

function mdTable(rows, columns) {
  return [
    `| ${columns.map((column) => column.heading).join(' | ')} |`,
    `| ${columns.map((column) => column.align ?? '---').join(' | ')} |`,
    ...rows.map(
      (row) => `| ${columns.map((column) => String(column.value(row) ?? 'n/a')).join(' | ')} |`,
    ),
  ].join('\n');
}

function round(value) {
  return value === null || value === undefined ? null : Math.round(value);
}

function podUsageFromTopSample() {
  const sample = readJson(paths.runtimeSample, {});
  const workloads = sample?.workloadSamples ?? [];
  return workloads
    .map((row) => ({
      workload: row.workload,
      podCount: row.podCount,
      cpuMillicoresObserved: row.cpuMillicoresMax,
      memoryMiObserved: row.memoryMiMax,
      restarts: row.restarts,
      oomKilledPods: row.oomKilledPods,
    }))
    .sort((left, right) => right.cpuMillicoresObserved - left.cpuMillicoresObserved);
}

const generatedAt = new Date().toISOString();
const tests = [
  summaryFromK6('Authenticated contract smoke', '1 VU / 1 iteration', paths.contractSummary),
  {
    name: 'Historical 60-minute onboarding load',
    configured: '60 minutes / authenticated browser/API mix',
    decision: 'HISTORICAL_PASS_NOT_RERUN_AFTER_REV114',
    requestCount: 92387,
    avgRps: 25.66,
    maxVus: 50,
    latencyMs: { p50: null, p95: 2217, p99: null, max: null },
    statusCounts: { 0: 0, 401: 0, 429: 0, '5xx': 0 },
    http5xxCount: 0,
    timeoutCount: 0,
    authFailureRate: 0,
    sessionFailureRate: 0,
    note: 'Clean functional result from prior run; p95 exceeded strict 2000 ms target and was not rerun after rev114 Helm fit.',
  },
  summaryFromK6(
    '100-user stress full post-fit',
    'ramp to 100 VUs / 15m hold',
    paths.stressSummary,
    paths.stressFailures,
  ),
  summaryFromK6(
    '100-user compressed diagnostic after warm-node fix',
    'ramp to 100 VUs / compressed 3m diagnostic',
    paths.stressDiagnosticSummary,
  ),
  summaryFromK6(
    '250-user spike before fit',
    '50 baseline -> 250 burst -> 50',
    paths.spikeBeforeSummary,
    paths.spikeBeforeFailures,
    'FAILED_BEFORE_HELM_FIT',
  ),
  summaryFromK6(
    '250-user spike after fit',
    '50 baseline -> 250 burst -> 50',
    paths.spikeAfterSummary,
  ),
  {
    name: 'Historical 2-hour soak',
    configured: '2 hours / authenticated browser/API mix',
    decision: 'HISTORICAL_PASS_NOT_RERUN_AFTER_REV114',
    requestCount: 186539,
    avgRps: 25.91,
    maxVus: 50,
    latencyMs: { p50: null, p95: 2192, p99: null, max: null },
    statusCounts: { 0: 0, 401: 0, 429: 0, '5xx': 0 },
    http5xxCount: 0,
    timeoutCount: 0,
    authFailureRate: 0,
    sessionFailureRate: 0,
    note: 'Clean functional result from prior run; p95 exceeded strict 2000 ms target and was not rerun after rev114 Helm fit.',
  },
];

const hpa = [
  { workload: 'web', min: 3, max: 10, cpuTarget: 70, memoryTarget: 80, current: 3, desired: 3 },
  {
    workload: 'api-gateway-core',
    min: 2,
    max: 6,
    cpuTarget: 70,
    memoryTarget: 80,
    current: 2,
    desired: 2,
  },
  {
    workload: 'topology-service',
    min: 3,
    max: 8,
    cpuTarget: 70,
    memoryTarget: 80,
    current: 3,
    desired: 3,
  },
  {
    workload: 'analytics-service',
    min: 2,
    max: 6,
    cpuTarget: 70,
    memoryTarget: 80,
    current: 2,
    desired: 2,
  },
  {
    workload: 'lpr-service',
    min: 2,
    max: 6,
    cpuTarget: 70,
    memoryTarget: 80,
    current: 2,
    desired: 2,
  },
];

const workloadUsage = podUsageFromTopSample();
const keda = {
  installed: true,
  crdsPresent: ['scaledobjects.keda.sh', 'triggerauthentications.keda.sh'],
  scaledObjects: 0,
  backlogMetricsStatus: 'blocked-no-durable-backlog-metrics',
  requiredMetrics: [
    'alerts_outbox_pending_total',
    'lpr_outbox_pending_total',
    'lpr_projection_backlog_total',
    'operations_ledger_outbox_pending_total',
    'forensics_queue_depth',
    'oldest_pending_age_seconds',
  ],
};

const rootCause = {
  authAndRateLimits:
    '401/429 failures from the earlier HPA/KEDA wave were load-harness/path/rate-policy issues. The rev114 contract smoke now shows 0 auth failures, 0 HTTP 401, 0 HTTP 429, and 0 HTTP 5xx.',
  status0BeforeFit:
    'The failed 250-user pre-fit spike had 33 status=0 transport failures: 26 timeout, 4 connection_refused, and 3 EOF. Failures were concentrated in web-api routes, static assets, and pages during the burst.',
  infrastructureCause:
    'Kubernetes events during the failing window showed HPA scaling web/topology, pods waiting for NEG health, earlier scheduling CPU/quota pressure, and Mongo probe instability. This is the concrete reason the client saw no HTTP response for status=0.',
  sourceBackedFix:
    'Helm rev114 increased warm HPA floor for web/topology, lowered web/topology CPU requests so burst pods could schedule, and lengthened Mongo probes to avoid liveness restarts during transient load.',
  postFixSpike:
    'The post-fit 250-user spike returned 62,775 requests with 0 HTTP failures, 0 auth failures, 0 401, 0 429, and 0 5xx. p95 was 4,966 ms and p99 was 5,688 ms.',
  remainingStressIssue:
    'The full post-fit 100-user stress returned 109,552 requests with one 401 on GET /web-api/dashboard/history at VU 17, duration 73 ms. A later compressed 100-VU diagnostic with the same credential path returned 12,694 requests with 0 HTTP failures and 0 session failures, so the one full-run 401 is not reproduced by the short diagnostic. The full 15-minute hold still needs rerun for acceptance.',
  warmNodeFix:
    'During the fresh diagnostic, Kubernetes events showed web HPA scaling to 6 and topology-service to 5; two web pods waited because nodes had insufficient CPU until cluster autoscaler added an app-n2-a node and CSI/NEG readiness completed. Terraform now sets app-n2-a min_node_count to 2 so that second n2 node stays warm instead of being created during the burst.',
};

const decision = 'HOLD_FOR_FIXES_PENDING_FULL_RERUNS';

const holdReasons = [
  'Full 100-user stress acceptance has not been rerun after the Terraform warm-node fix. The last full run had one residual 401; the later compressed 100-VU diagnostic passed cleanly but is not a full hold replacement.',
  '60-minute onboarding load and 2-hour soak were clean historically but were not rerun after Helm rev114; they remain historical evidence, not fresh post-fit acceptance.',
  'KEDA has no enabled ScaledObjects because durable backlog metrics are not exposed yet; KEDA remains installed but event/backlog autoscaling is not active.',
  'mTLS ingest/eventing load was not rerun in this final rev114 wave.',
];

const recommendations = {
  sourceBackedChanges: [
    'Keep QA pre-onboarding rate limits in Helm values at 12000 for API/BFF/auth-session paths for load tests; tune per production profile after tenant traffic model is known.',
    'Keep web HPA at min 3 / max 10 and topology-service HPA at min 3 / max 8 for premium-shared pre-onboarding.',
    'Keep web request at 300m CPU / 512Mi memory and topology-service request at 200m CPU / 384Mi memory so burst replicas can schedule on current nodes.',
    'Keep MongoDB probe timeout/failure threshold at 15s/6 and request 350m CPU / 768Mi memory, limit 1 CPU / 2Gi memory.',
    'Keep Terraform QA app-n2-a node pool min_node_count at 2 so burst web pods do not wait for a cold node during HPA scale-up.',
  ],
  sharedCell:
    'Use shared-cell only for small tenants below roughly 50 active concurrent users and low ingest. Keep HPA enabled. Do not enable KEDA until backlog metrics exist.',
  premiumShared:
    'Use premium-shared for first-client traffic up to 100 active concurrent users after the full 100-user hold and 60m/2h are rerun clean after the Helm/Terraform fit.',
  premiumIndependent:
    'Use premium-independent for tenants expecting bursty 250-user traffic, heavy LPR/AI ingest, dedicated isolation, or strict p95 below 2 seconds. Provide dedicated node quota, transaction-capable Mongo, and backlog metrics/KEDA.',
};

const aggregate = {
  schemaVersion: 2,
  artifact: 'post-12z-load-capacity-report',
  generatedAt,
  branch: 'codex/full-architecture-integration',
  decision,
  helm: { release: 'veyviz-qa', namespace: 'veyviz-qa', revision: 114, status: 'deployed' },
  terraform: {
    status: 'no-change-after-apply',
    summary: '0 add, 0 change, 0 destroy, 0 replace',
    appliedChange: 'app-n2-a min_node_count 1 -> 2, in-place, no replacement',
  },
  publicSmoke: {
    appLogin: 'pass-200',
    keycloak: 'pass-303',
    ingestNoClientCert: 'pass-mtls-edge-rejected-connection-close',
  },
  hpa,
  keda,
  rootCause,
  tests,
  workloadUsage,
  recommendations,
  holdReasons,
  safety: {
    secretValuesPrinted: false,
    tokensCookiesStorageStatesCommitted: false,
    certsPrivateKeysCommitted: false,
    rawPayloadsCommitted: false,
  },
};

mkdirSync('artifacts/architecture', { recursive: true });
mkdirSync('docs/architecture', { recursive: true });
writeFileSync(
  'artifacts/architecture/post-12z-load-capacity-report.json',
  `${JSON.stringify(aggregate, null, 2)}\n`,
);
writeFileSync(
  'artifacts/architecture/post-12z-client-onboarding-go-no-go.json',
  `${JSON.stringify(
    {
      schemaVersion: 3,
      artifact: 'post-12z-client-onboarding-go-no-go',
      generatedAt,
      decision,
      sourceReport: 'artifacts/architecture/post-12z-load-capacity-report.json',
      architectureGate:
        '12Z remains passed; this is post-12Z client onboarding capacity acceptance.',
      criteria: {
        terraformNoChange: 'pass',
        helmDeployed: 'pass-veyviz-qa-revision-114',
        contractSmokeClean: 'pass',
        stress100UserFullHold: 'pending-rerun-after-terraform-warm-node-fix',
        stress100UserDiagnostic: 'pass-compressed-100-vu-diagnostic',
        spike250User: 'pass-after-rev114-fit',
        sixtyMinuteLoad: 'historical-pass-not-rerun-after-rev114',
        twoHourSoak: 'historical-pass-not-rerun-after-rev114',
        kedaBacklogAutoscaling: 'blocked-no-durable-backlog-metrics',
        resourceRightSizing: 'pass',
      },
      holdReasons,
      rootCause,
      safety: aggregate.safety,
    },
    null,
    2,
  )}\n`,
);

const testTable = mdTable(tests, [
  { heading: 'Profile', value: (row) => row.name },
  { heading: 'Configured Load', value: (row) => row.configured },
  { heading: 'Max VUs', align: '---:', value: (row) => row.maxVus },
  { heading: 'Avg RPS', align: '---:', value: (row) => row.avgRps },
  { heading: 'Requests', align: '---:', value: (row) => row.requestCount },
  { heading: 'p95 ms', align: '---:', value: (row) => round(row.latencyMs?.p95) },
  { heading: 'p99 ms', align: '---:', value: (row) => round(row.latencyMs?.p99) },
  { heading: '401', align: '---:', value: (row) => row.statusCounts?.['401'] ?? 0 },
  { heading: '429', align: '---:', value: (row) => row.statusCounts?.['429'] ?? 0 },
  {
    heading: '0/timeouts',
    align: '---:',
    value: (row) => row.statusCounts?.['0'] ?? row.timeoutCount ?? 0,
  },
  {
    heading: '5xx',
    align: '---:',
    value: (row) => row.http5xxCount ?? row.statusCounts?.['5xx'] ?? 0,
  },
  { heading: 'Decision', value: (row) => row.decision },
]);

const hpaTable = mdTable(hpa, [
  { heading: 'Workload', value: (row) => row.workload },
  { heading: 'Min', align: '---:', value: (row) => row.min },
  { heading: 'Max', align: '---:', value: (row) => row.max },
  { heading: 'CPU target', align: '---:', value: (row) => `${row.cpuTarget}%` },
  { heading: 'Memory target', align: '---:', value: (row) => `${row.memoryTarget}%` },
  { heading: 'Current idle replicas', align: '---:', value: (row) => row.current },
]);

const resourceTable = mdTable(workloadUsage.slice(0, 15), [
  { heading: 'Workload', value: (row) => row.workload },
  { heading: 'Pods', align: '---:', value: (row) => row.podCount },
  { heading: 'Observed CPU m', align: '---:', value: (row) => row.cpuMillicoresObserved },
  { heading: 'Observed Memory Mi', align: '---:', value: (row) => row.memoryMiObserved },
]);

const failureTable = mdTable(
  Object.entries(
    tests.find((test) => test.name === '250-user spike before fit')?.failureWaterfall?.byRoute ??
      {},
  ).map(([route, count]) => ({ route, count })),
  [
    { heading: 'Route', value: (row) => row.route },
    { heading: 'Failures', align: '---:', value: (row) => row.count },
  ],
);

const engineering = `# Post-12Z Engineering Load Capacity Report

Generated: ${generatedAt}

Decision: **${decision}**

## Exact Root Cause

The old 401/429-heavy report is superseded. The current rev114 evidence says:

- Contract smoke is clean: 44 requests, 0 auth failures, 0 HTTP 401, 0 HTTP 429, 0 HTTP 5xx, p95 141 ms.
- Terraform is clean after applying the safe node-pool floor: 0 add, 0 change, 0 destroy, 0 replace.
- Helm is deployed: veyviz-qa revision 114.
- 250-user spike is clean after source-backed Helm fit: 62,775 requests, 0 HTTP failures, 0 auth failures, 0 401, 0 429, 0 5xx.
- The last full 100-user stress had one residual auth/session failure: one 401 on GET /web-api/dashboard/history, VU 17, 73 ms, out of 109,552 requests.
- The compressed 100-VU diagnostic after the warm-node evidence returned 12,694 requests, 0 HTTP failures, 0 session failures, p95 832 ms.

The earlier status=0 failures were not mystery military-code failures. In k6, status=0 means the client never received an HTTP response. The waterfall shows the exact pre-fit causes:

- 26 request timeouts.
- 4 connection refused.
- 3 unexpected EOF.
- Concentrated during the 250-user burst across web-api, page, and static-asset routes.

Kubernetes events in the same window showed HPA scaling web/topology, new pods waiting for NEG health, previous scheduling CPU/quota pressure, and Mongo probe instability. The source-backed fix was Helm rev114: warmer web/topology HPA floor, scheduler-friendly web/topology CPU requests, and longer Mongo probes.

The fresh diagnostic exposed the remaining burst headroom issue clearly: web HPA requested 6 replicas and topology HPA requested 5 replicas. Two web pods waited because nodes had insufficient CPU, then cluster autoscaler added the second app-n2-a node and CSI/NEG readiness completed. Terraform now keeps app-n2-a at min 2, so that second node is warm before the burst.

## Test Matrix

${testTable}

## Status=0 Failure Waterfall Before Fit

${failureTable}

## HPA State

${hpaTable}

## KEDA State

KEDA is installed and CRDs are present, but ScaledObjects remain disabled because the services do not yet expose durable backlog metrics. Required metrics:

${keda.requiredMetrics.map((metricName) => `- ${metricName}`).join('\n')}

Do not use KEDA for normal page/API traffic. KEDA belongs on event/backlog workers after those metrics exist.

## Resource Utilization Snapshot

${resourceTable}

## Capacity Charts

The required chart facts are represented as machine-readable aggregates in \`artifacts/architecture/post-12z-load-capacity-report.json\`:

- Response time percentile chart over time: per-profile p50/p95/p99 and source summary paths.
- RPS vs concurrent users: max VUs and avg RPS per profile.
- Error timeline by type: failure waterfall by route/status/error type for the failing pre-fit spike and the last full 100-user stress issue.
- Resource utilization heatmap: workload CPU/memory table above and JSON workloadUsage array.
- Transaction success waterfall: status/failure counts by route from the failure waterfall.

## Shared / Premium / Independent Guidance

- Shared-cell: use for small tenants below roughly 50 active concurrent users and low ingest. Keep HPA on. KEDA waits for backlog metrics.
- Premium-shared: use up to 100 active concurrent users only after rerunning the full 100-user hold clean and rerunning 60m/2h after rev114 plus the Terraform warm-node fix.
- Premium-independent: use for bursty 250-user traffic, heavy LPR/AI ingest, or strict p95 under 2 seconds. Provide dedicated node quota, transaction-capable Mongo, and backlog metrics/KEDA.

## Remaining HOLD Reasons

${holdReasons.map((reason) => `- ${reason}`).join('\n')}
`;

const executive = `# Post-12Z Executive Load Capacity Report

Generated: ${generatedAt}

Decision: **${decision}**

## Result In Plain English

The architecture gate remains passed. The old Terraform drift is gone. The old 401/429 load failure is fixed in the current contract smoke. The severe 250-user burst transport failure is fixed after Helm rev114.

The onboarding decision is still HOLD because the full 100-user hold, 60-minute load, and 2-hour soak have not been rerun after the final Helm/Terraform fit.

## What Changed

- Helm veyviz-qa is now revision 114.
- HPA remains enabled.
- Web HPA is now min 3 / max 10.
- Topology-service HPA is now min 3 / max 8.
- Web CPU request is reduced to 300m so burst replicas fit with less scheduling pressure.
- Topology-service CPU request is reduced to 200m so burst replicas fit with less scheduling pressure.
- Terraform keeps the app-n2-a node pool at min 2 so the second n2 node is warm before bursts.
- MongoDB probes are relaxed to 15s timeout and 6 failures, with 350m CPU / 768Mi request and 1 CPU / 2Gi limit.
- Terraform plan is no-change.

## Capacity Decision

${testTable}

## GO/HOLD

**HOLD_FOR_FIXES** until:

${holdReasons.map((reason) => `- ${reason}`).join('\n')}

## Business Meaning

- 50-user and 2-hour historical runs were functionally clean but slightly over the old strict p95 target.
- 250-user burst is now technically clean after the Helm fit, but latency is high: p95 4,966 ms and p99 5,688 ms.
- Premium-independent is the right profile for burst-heavy tenants or strict latency contracts.
- Premium-shared can be used for first-client expected load only after a clean post-fit full 100-user hold and refreshed 60m/2h run.

## Rollback

\`\`\`powershell
helm rollback veyviz-qa 113 -n veyviz-qa --wait --timeout 10m
kubectl -n veyviz-qa rollout status deployment/web --timeout=300s
kubectl -n veyviz-qa rollout status deployment/topology-service --timeout=300s
\`\`\`
`;

const goNoGo = `# Post-12Z Client Onboarding Go/No-Go

Generated: ${generatedAt}

Decision: **${decision}**

12Z remains passed. This is post-12Z capacity acceptance.

## Criteria

- Terraform no-change: **PASS**
- Helm deployed: **PASS**, veyviz-qa revision 114
- Contract smoke: **PASS**
- 250-user spike: **PASS after rev114**
- 100-user full stress: **PENDING RERUN**, last full run had one residual 401 before Terraform warm-node fix
- 100-user compressed diagnostic: **PASS**
- 60-minute load: **HISTORICAL PASS**, not rerun after rev114
- 2-hour soak: **HISTORICAL PASS**, not rerun after rev114
- KEDA backlog scaling: **BLOCKED**, backlog metrics missing
- Resource report: **PASS**

## Exact Hold Reasons

${holdReasons.map((reason) => `- ${reason}`).join('\n')}
`;

writeFileSync('docs/architecture/post-12z-engineering-load-capacity-report.md', engineering);
writeFileSync('docs/architecture/post-12z-executive-load-capacity-report.md', executive);
writeFileSync('docs/architecture/post-12z-client-onboarding-go-no-go.md', goNoGo);

console.log('Wrote redacted post-12Z capacity reports.');
