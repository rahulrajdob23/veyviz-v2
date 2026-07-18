import { Counter, Histogram } from 'prom-client';
import { metricsRegistry } from '../common/metrics';

export const iamAuthorizationDenyTotal = new Counter({
  name: 'veyviz_api_iam_authorization_deny_total',
  help: 'Count of valid IAM authorization resolutions that deny access.',
  labelNames: ['command'],
  registers: [metricsRegistry],
});

export const iamAuthorizationUnavailableTotal = new Counter({
  name: 'veyviz_api_iam_authorization_unavailable_total',
  help: 'Count of IAM authorization resolutions unavailable by reason.',
  labelNames: ['command', 'reason'],
  registers: [metricsRegistry],
});

export const iamAuthorizationRetryTotal = new Counter({
  name: 'veyviz_api_iam_authorization_retry_total',
  help: 'Count of bounded IAM authorization safe-read retries.',
  labelNames: ['command'],
  registers: [metricsRegistry],
});

export const iamAuthorizationCacheHitTotal = new Counter({
  name: 'veyviz_api_iam_authorization_cache_hit_total',
  help: 'Count of fresh signed IAM authorization snapshot cache hits.',
  labelNames: ['command'],
  registers: [metricsRegistry],
});

export const iamAuthorizationCacheStaleTotal = new Counter({
  name: 'veyviz_api_iam_authorization_cache_stale_total',
  help: 'Count of signed IAM authorization snapshots served stale on owner error.',
  labelNames: ['command'],
  registers: [metricsRegistry],
});

export const iamAuthorizationCacheRejectTotal = new Counter({
  name: 'veyviz_api_iam_authorization_cache_reject_total',
  help: 'Count of IAM authorization snapshot cache rejects by reason.',
  labelNames: ['command', 'reason'],
  registers: [metricsRegistry],
});

export const iamAuthorizationCircuitOpenTotal = new Counter({
  name: 'veyviz_api_iam_authorization_circuit_open_total',
  help: 'Count of IAM authorization reads rejected by the open circuit breaker.',
  labelNames: ['command'],
  registers: [metricsRegistry],
});

export const iamAuthorizationLatencySeconds = new Histogram({
  name: 'veyviz_api_iam_authorization_latency_seconds',
  help: 'IAM authorization resolution latency by outcome.',
  labelNames: ['command', 'outcome'],
  registers: [metricsRegistry],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 3],
});

export function observeIamAuthorizationLatency(
  command: string,
  outcome: 'allow' | 'deny' | 'unavailable' | 'cache_hit' | 'cache_stale',
  durationMs: number,
) {
  iamAuthorizationLatencySeconds.observe(
    { command, outcome },
    Math.max(0, durationMs) / 1_000,
  );
}
