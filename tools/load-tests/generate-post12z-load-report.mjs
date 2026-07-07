#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);

function arg(name, fallback = undefined) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}

function readJson(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function readRuntimeSamples(input) {
  if (!input) return [];
  if (input.includes(',')) {
    return input
      .split(',')
      .flatMap((item) => readRuntimeSamples(item.trim()))
      .filter(Boolean);
  }
  const resolved = path.resolve(process.cwd(), input);
  if (!existsSync(resolved)) return [];
  if (statSync(resolved).isDirectory()) {
    return readdirSync(resolved)
      .filter((name) => name.endsWith('.json'))
      .map((name) => readJson(path.join(resolved, name)))
      .filter(Boolean);
  }
  return input
    .split(',')
    .map((item) => readJson(path.resolve(process.cwd(), item.trim())))
    .filter(Boolean);
}

function readK6TimeSeries(input) {
  if (!input || !existsSync(input)) return [];
  return readFileSync(input, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function metric(summary, name) {
  return summary?.metrics?.[name] ?? null;
}

function percentile(metricValue, key) {
  if (!metricValue) return null;
  const normalizedKey = String(key);
  const numericPercentile = normalizedKey.replace(/^p/i, '');
  const k6PercentileKey = `p(${numericPercentile})`;
  return (
    metricValue.percentiles?.[normalizedKey] ??
    metricValue.percentiles?.[k6PercentileKey] ??
    metricValue.values?.[normalizedKey] ??
    metricValue.values?.[k6PercentileKey] ??
    metricValue[k6PercentileKey] ??
    metricValue[normalizedKey] ??
    null
  );
}

function count(metricValue) {
  return metricValue?.count ?? metricValue?.values?.count ?? null;
}

function rate(metricValue) {
  return metricValue?.rate ?? metricValue?.values?.rate ?? metricValue?.value ?? null;
}

function aggregateWorkloads(samples) {
  const byWorkload = new Map();
  for (const sample of samples) {
    for (const row of sample.workloadSamples ?? []) {
      const current = byWorkload.get(row.workload) ?? {
        workload: row.workload,
        cpu: [],
        memory: [],
        restarts: 0,
        oomKilledPods: 0,
        podCountMax: 0,
      };
      current.cpu.push(...(row.cpuMillicoresInstant ?? []).filter((value) => value !== null));
      current.memory.push(...(row.memoryMiInstant ?? []).filter((value) => value !== null));
      current.restarts = Math.max(current.restarts, row.restarts ?? 0);
      current.oomKilledPods = Math.max(current.oomKilledPods, row.oomKilledPods ?? 0);
      current.podCountMax = Math.max(current.podCountMax, row.podCount ?? 0);
      byWorkload.set(row.workload, current);
    }
  }

  return [...byWorkload.values()].map((row) => ({
    workload: row.workload,
    podCountMax: row.podCountMax,
    cpuMillicoresP50: percentileOf(row.cpu, 50),
    cpuMillicoresP95: percentileOf(row.cpu, 95),
    cpuMillicoresMax: maxOf(row.cpu),
    memoryMiP50: percentileOf(row.memory, 50),
    memoryMiP95: percentileOf(row.memory, 95),
    memoryMiMax: maxOf(row.memory),
    restarts: row.restarts,
    oomKilledPods: row.oomKilledPods,
    recommendedCpuRequestMillicores: recommendation(row.cpu, 95, 1.5, 50),
    recommendedCpuLimitMillicores: recommendation(row.cpu, 100, 3, 100),
    recommendedMemoryRequestMi: recommendation(row.memory, 95, 1.3, 128),
    recommendedMemoryLimitMi: recommendation(row.memory, 100, 1.8, 256),
    recommendedHpaMinReplicas: Math.max(1, row.podCountMax),
    recommendedHpaMaxReplicas: Math.max(3, row.podCountMax * 3),
    costNote: costNote(row),
  }));
}

function bucketK6Series(points, bucketSeconds = 60) {
  const buckets = new Map();
  for (const point of points) {
    const metricName = point.metric;
    const value = point.data?.value;
    const time = point.data?.time;
    if (!metricName || typeof value !== 'number' || !time) continue;
    const epoch = Math.floor(new Date(time).getTime() / 1000);
    const bucket = Math.floor(epoch / bucketSeconds) * bucketSeconds;
    const row = buckets.get(bucket) ?? {
      bucketStart: new Date(bucket * 1000).toISOString(),
      durations: [],
      vus: [],
      requests: 0,
      errors: { http5xx: 0, timeouts: 0, failed: 0 },
      endpoint: new Map(),
    };
    if (metricName === 'http_req_duration') {
      row.durations.push(value);
      const endpoint = point.data.tags?.name ?? point.data.tags?.url ?? 'unknown';
      const current = row.endpoint.get(endpoint) ?? { endpoint, total: 0, failed: 0, statusZero: 0 };
      current.total += 1;
      if (String(point.data.tags?.status ?? '') === '0') {
        current.statusZero += 1;
      }
      row.endpoint.set(endpoint, current);
    }
    if (metricName === 'http_reqs') row.requests += 1;
    if (metricName === 'vus') row.vus.push(value);
    if (metricName === 'http_req_failed' && value > 0) row.errors.failed += 1;
    if ((metricName === 'server_errors' || metricName === 'http_5xx') && value > 0) row.errors.http5xx += value;
    if (metricName === 'timeouts' && value > 0) row.errors.timeouts += value;
    buckets.set(bucket, row);
  }

  const rows = [...buckets.values()].sort((a, b) => a.bucketStart.localeCompare(b.bucketStart));
  return {
    responseTimePercentilesOverTime: rows.map((row) => ({
      time: row.bucketStart,
      p50: percentileOf(row.durations, 50),
      p95: percentileOf(row.durations, 95),
      p99: percentileOf(row.durations, 99),
      sloMs: 2000,
    })),
    throughputVsUsers: rows.map((row) => ({
      time: row.bucketStart,
      vus: maxOf(row.vus),
      rps: Number((row.requests / bucketSeconds).toFixed(3)),
    })),
    errorRateTimeline: rows.map((row) => ({
      time: row.bucketStart,
      http5xx: row.errors.http5xx,
      timeouts: row.errors.timeouts,
      failed: row.errors.failed,
      errorRatePercent: row.requests ? Number((((row.errors.http5xx + row.errors.timeouts + row.errors.failed) / row.requests) * 100).toFixed(3)) : 0,
    })),
    endpointSuccessWaterfall: endpointWaterfall(rows),
  };
}

function endpointWaterfall(rows) {
  const endpoints = new Map();
  for (const row of rows) {
    for (const endpoint of row.endpoint.values()) {
      const current = endpoints.get(endpoint.endpoint) ?? { endpoint: endpoint.endpoint, total: 0, failed: 0 };
      current.total += endpoint.total;
      current.failed += endpoint.failed;
      current.statusZero = (current.statusZero ?? 0) + (endpoint.statusZero ?? 0);
      endpoints.set(endpoint.endpoint, current);
    }
  }
  return [...endpoints.values()]
    .map((row) => ({
      endpoint: row.endpoint,
      total: row.total,
      failed: row.failed,
      statusZero: row.statusZero ?? 0,
      successRatePercent: row.total ? Number((((row.total - row.failed) / row.total) * 100).toFixed(3)) : null,
    }))
    .sort((a, b) => (a.successRatePercent ?? 100) - (b.successRatePercent ?? 100));
}

function resourceHeatmap(workloads) {
  return workloads.map((row) => ({
    workload: row.workload,
    cpuBand: utilizationBand(row.cpuMillicoresP95, row.recommendedCpuLimitMillicores),
    memoryBand: utilizationBand(row.memoryMiP95, row.recommendedMemoryLimitMi),
    cpuP95: row.cpuMillicoresP95,
    memoryP95: row.memoryMiP95,
  }));
}

function utilizationBand(observed, limit) {
  if (observed === null || observed === undefined || !limit) return 'unknown';
  const ratio = observed / limit;
  if (ratio >= 0.85) return 'red';
  if (ratio >= 0.6) return 'amber';
  return 'green';
}

function percentileOf(values, percentile) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((percentile / 100) * sorted.length) - 1);
  return sorted[index];
}

function maxOf(values) {
  return values.length ? Math.max(...values) : null;
}

function recommendation(values, percentile, multiplier, floor) {
  const base = percentile === 100 ? maxOf(values) : percentileOf(values, percentile);
  return base === null ? null : Math.max(floor, Math.ceil(base * multiplier));
}

function costNote(row) {
  const maxCpu = maxOf(row.cpu);
  const maxMemory = maxOf(row.memory);
  if (maxCpu === null && maxMemory === null) {
    return 'No runtime sample available; keep existing request/limit until load evidence is collected.';
  }
  if ((maxCpu ?? 0) < 25 && (maxMemory ?? 0) < 128) {
    return 'Candidate for scale-down after soak confirms low usage and no cold-start risk.';
  }
  return 'Size from observed load; confirm with stress and soak before committing Helm values.';
}

const profile = arg('profile', 'contract-smoke');
const k6SummaryPath = arg('k6-summary');
const k6TimeSeriesPath = arg('k6-timeseries');
const mtlsSummaryPath = arg('mtls-summary');
const realtimeSummaryPath = arg('realtime-summary');
const runtimeSamplesPath = arg('runtime-samples');
const outputArtifact = path.resolve(
  process.cwd(),
  arg('output-artifact', `artifacts/architecture/post-12z-${profile}.json`),
);
const outputDoc = path.resolve(
  process.cwd(),
  arg('output-doc', `docs/architecture/post-12z-${profile}.md`),
);

const k6Summary = readJson(k6SummaryPath);
const k6TimeSeries = readK6TimeSeries(k6TimeSeriesPath);
const mtlsSummary = readJson(mtlsSummaryPath);
const realtimeSummary = readJson(realtimeSummaryPath);
const runtimeSamples = readRuntimeSamples(runtimeSamplesPath);
const workloads = aggregateWorkloads(runtimeSamples);
const chartData = bucketK6Series(k6TimeSeries);

const httpReqDuration = metric(k6Summary, 'http_req_duration');
const httpReqs = metric(k6Summary, 'http_reqs');
const httpFailed = metric(k6Summary, 'http_req_failed');
const serverErrors = metric(k6Summary, 'server_errors');
const authFailures = metric(k6Summary, 'auth_failures');
const apiFailures = metric(k6Summary, 'api_failures');
const sessionFailures = metric(k6Summary, 'session_failures');
const pageFailures = metric(k6Summary, 'page_failures');
const assetFailures = metric(k6Summary, 'asset_failures');
const wsFailures = metric(k6Summary, 'ws_failures');

const missing = [];
if (!k6Summary && profile !== 'mtls-ingest-eventing' && profile !== 'resource-right-sizing') {
  missing.push('k6 summary');
}
if (profile === 'mtls-ingest-eventing' && !mtlsSummary) {
  missing.push('mTLS harness summary');
}
if (!runtimeSamples.length && profile !== 'contract-smoke') {
  missing.push('runtime resource samples');
}

const http5xxCount = count(serverErrors) ?? k6Summary?.http5xxCount ?? 0;
const statusZeroTimeoutCount = chartData.endpointSuccessWaterfall.reduce((sum, row) => sum + (row.statusZero ?? 0), 0);
const timeoutCount = k6Summary?.timeoutCount ?? count(metric(k6Summary, 'timeouts')) ?? statusZeroTimeoutCount;
const authFailureCount = count(authFailures) ?? k6Summary?.authFailureCount ?? 0;
const apiFailureRate = rate(apiFailures) ?? 0;
const sessionFailureRate = rate(sessionFailures) ?? 0;
const pageFailureRate = rate(pageFailures) ?? 0;
const assetFailureRate = rate(assetFailures) ?? 0;
const websocketReconnectCount =
  realtimeSummary?.websocketReconnectCount ??
  count(wsFailures) ??
  k6Summary?.websocketReconnectCount ??
  null;

const mtlsPassCount = mtlsSummary?.mtlsPassCount ?? mtlsSummary?.passCount ?? null;
const mtlsRejectCount = mtlsSummary?.mtlsRejectCount ?? mtlsSummary?.rejectCount ?? null;
const outboxStuckCount = mtlsSummary?.outboxStuckCount ?? k6Summary?.outboxStuckCount ?? null;
const projectionLagMs = mtlsSummary?.projectionLagMs ?? k6Summary?.projectionLagMs ?? null;

const decision =
  missing.length > 0 ||
  http5xxCount > 0 ||
  authFailureCount > 0 ||
  timeoutCount > 0 ||
  (rate(httpFailed) ?? 0) >= 0.01 ||
  apiFailureRate >= 0.01 ||
  sessionFailureRate >= 0.01 ||
  pageFailureRate >= 0.01 ||
  assetFailureRate >= 0.01 ||
  (profile === 'mtls-ingest-eventing' && !(mtlsPassCount > 0))
    ? 'HOLD_FOR_FIXES'
    : 'GO_FOR_PROFILE';

const artifact = {
  schemaVersion: 1,
  profile,
  generatedAt: new Date().toISOString(),
  inputs: {
    k6SummaryPath: k6SummaryPath ?? null,
    k6TimeSeriesPath: k6TimeSeriesPath ?? null,
    mtlsSummaryPath: mtlsSummaryPath ?? null,
    realtimeSummaryPath: realtimeSummaryPath ?? null,
    runtimeSamplesPath: runtimeSamplesPath ?? null,
  },
  missingEvidence: missing,
  concurrentUsers: k6Summary?.root_group?.vus ?? k6Summary?.concurrentUsers ?? null,
  requestRate: k6Summary?.requestRate ?? null,
  transactionMix: k6Summary?.transactionMix ?? mtlsSummary?.transactionMix ?? null,
  duration: k6Summary?.duration ?? mtlsSummary?.duration ?? null,
  latencyMs: {
    p50: percentile(httpReqDuration, 'p50') ?? percentile(httpReqDuration, 'med'),
    p95: percentile(httpReqDuration, 'p95'),
    p99: percentile(httpReqDuration, 'p99'),
  },
  requestCount: count(httpReqs),
  httpFailedRate: rate(httpFailed),
  apiFailureRate,
  sessionFailureRate,
  pageFailureRate,
  assetFailureRate,
  http5xxCount,
  timeoutCount,
  authFailureCount,
  websocketReconnectCount,
  mtlsPassCount,
  mtlsRejectCount,
  outboxStuckCount,
  projectionLagMs,
  workloadResourceUsage: workloads,
  charts: {
    responseTimePercentilesOverTime: chartData.responseTimePercentilesOverTime,
    throughputVsConcurrentUsers: chartData.throughputVsUsers,
    errorRateTimeline: chartData.errorRateTimeline,
    resourceUtilizationHeatmap: resourceHeatmap(workloads),
    transactionSuccessWaterfallByEndpoint: chartData.endpointSuccessWaterfall,
  },
  autoscaling: {
    hpa: runtimeSamples.flatMap((sample) => sample.autoscaling?.hpa ?? []),
    kedaScaledObjects: runtimeSamples.flatMap((sample) => sample.autoscaling?.kedaScaledObjects ?? []),
  },
  podRestarts: workloads.reduce((sum, row) => sum + (row.restarts ?? 0), 0),
  oomKilledPods: workloads.reduce((sum, row) => sum + (row.oomKilledPods ?? 0), 0),
  dbRedisMqttIngressPressure:
    mtlsSummary?.dbRedisMqttIngressPressure ??
    k6Summary?.dbRedisMqttIngressPressure ??
    'not-collected',
  bottleneckService: inferBottleneck(workloads),
  recommendedResourceSettings: workloads.map((row) => ({
    workload: row.workload,
    cpuRequestMillicores: row.recommendedCpuRequestMillicores,
    cpuLimitMillicores: row.recommendedCpuLimitMillicores,
    memoryRequestMi: row.recommendedMemoryRequestMi,
    memoryLimitMi: row.recommendedMemoryLimitMi,
    hpaMinReplicas: row.recommendedHpaMinReplicas,
    hpaMaxReplicas: row.recommendedHpaMaxReplicas,
    costNote: row.costNote,
  })),
  costReductionNotes: workloads
    .filter((row) => row.costNote?.includes('scale-down'))
    .map((row) => `${row.workload}: ${row.costNote}`),
  decision,
  secretValuesPrinted: false,
  tokensCookiesStorageStatesCommitted: false,
  rawPayloadsPrinted: false,
};

function inferBottleneck(rows) {
  if (!rows.length) return 'not-collected';
  const sorted = [...rows].sort(
    (a, b) =>
      (b.cpuMillicoresP95 ?? b.cpuMillicoresMax ?? 0) -
      (a.cpuMillicoresP95 ?? a.cpuMillicoresMax ?? 0),
  );
  return sorted[0]?.workload ?? 'not-collected';
}

mkdirSync(path.dirname(outputArtifact), { recursive: true });
mkdirSync(path.dirname(outputDoc), { recursive: true });
writeFileSync(outputArtifact, `${JSON.stringify(artifact, null, 2)}\n`);

const markdown = `# Post-12Z ${profile} Load Report

Decision: **${decision}**

Generated: ${artifact.generatedAt}

## Evidence

- Missing evidence: ${missing.length ? missing.join(', ') : 'none'}
- Requests: ${artifact.requestCount ?? 'not collected'}
- Latency p50/p95/p99: ${artifact.latencyMs.p50 ?? 'n/a'} / ${artifact.latencyMs.p95 ?? 'n/a'} / ${
  artifact.latencyMs.p99 ?? 'n/a'
} ms
- 5xx count: ${artifact.http5xxCount ?? 'not collected'}
- Timeout count: ${artifact.timeoutCount ?? 'not collected'}
- Auth failure count: ${artifact.authFailureCount ?? 'not collected'}
- WebSocket reconnect count: ${artifact.websocketReconnectCount ?? 'not collected'}
- mTLS pass/reject: ${artifact.mtlsPassCount ?? 'not collected'} / ${artifact.mtlsRejectCount ?? 'not collected'}
- Outbox stuck count: ${artifact.outboxStuckCount ?? 'not collected'}
- Projection lag: ${artifact.projectionLagMs ?? 'not collected'} ms
- Bottleneck service: ${artifact.bottleneckService}

## Resource Recommendations

| Workload | CPU p95/max m | Mem p95/max Mi | Restarts | OOM | Recommended CPU req/limit m | Recommended mem req/limit Mi | HPA min/max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${artifact.workloadResourceUsage
  .map(
    (row) =>
      `| ${row.workload} | ${row.cpuMillicoresP95 ?? 'n/a'} / ${row.cpuMillicoresMax ?? 'n/a'} | ${
        row.memoryMiP95 ?? 'n/a'
      } / ${row.memoryMiMax ?? 'n/a'} | ${row.restarts ?? 0} | ${row.oomKilledPods ?? 0} | ${
        row.recommendedCpuRequestMillicores ?? 'n/a'
      } / ${row.recommendedCpuLimitMillicores ?? 'n/a'} | ${row.recommendedMemoryRequestMi ?? 'n/a'} / ${
        row.recommendedMemoryLimitMi ?? 'n/a'
      } | ${row.recommendedHpaMinReplicas ?? 'n/a'} / ${row.recommendedHpaMaxReplicas ?? 'n/a'} |`,
  )
  .join('\n')}

## Required Capacity Charts

### Response Time Percentiles Over Time

| Time | p50 ms | p95 ms | p99 ms | SLO ms |
| --- | ---: | ---: | ---: | ---: |
${artifact.charts.responseTimePercentilesOverTime
  .map((row) => `| ${row.time} | ${row.p50 ?? 'n/a'} | ${row.p95 ?? 'n/a'} | ${row.p99 ?? 'n/a'} | ${row.sloMs} |`)
  .join('\n') || '| n/a | n/a | n/a | n/a | 2000 |'}

### Throughput vs Concurrent Users

| Time | VUs | RPS |
| --- | ---: | ---: |
${artifact.charts.throughputVsConcurrentUsers
  .map((row) => `| ${row.time} | ${row.vus ?? 'n/a'} | ${row.rps ?? 'n/a'} |`)
  .join('\n') || '| n/a | n/a | n/a |'}

### Error Rate Timeline

| Time | 5xx | Timeouts | Failed | Error % |
| --- | ---: | ---: | ---: | ---: |
${artifact.charts.errorRateTimeline
  .map((row) => `| ${row.time} | ${row.http5xx} | ${row.timeouts} | ${row.failed} | ${row.errorRatePercent} |`)
  .join('\n') || '| n/a | n/a | n/a | n/a | n/a |'}

### Resource Utilization Heatmap

| Workload | CPU band | Memory band | CPU p95 m | Memory p95 Mi |
| --- | --- | --- | ---: | ---: |
${artifact.charts.resourceUtilizationHeatmap
  .map((row) => `| ${row.workload} | ${row.cpuBand} | ${row.memoryBand} | ${row.cpuP95 ?? 'n/a'} | ${row.memoryP95 ?? 'n/a'} |`)
  .join('\n') || '| n/a | n/a | n/a | n/a | n/a |'}

### Transaction Success Waterfall By Endpoint

| Endpoint | Total | Failed | Success % |
| --- | ---: | ---: | ---: |
${artifact.charts.transactionSuccessWaterfallByEndpoint
  .map((row) => `| ${row.endpoint} | ${row.total} | ${row.failed} | ${row.successRatePercent ?? 'n/a'} |`)
  .join('\n') || '| n/a | n/a | n/a | n/a |'}

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
`;

writeFileSync(outputDoc, markdown);
console.log(`Wrote ${outputArtifact}`);
console.log(`Wrote ${outputDoc}`);
