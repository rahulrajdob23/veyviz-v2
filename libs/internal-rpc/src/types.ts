import type { InternalCommandName } from '@veyviz/contracts';

export type InternalRpcTraceContext = {
  correlationId?: string;
  causationId?: string;
  traceparent?: string;
  tracestate?: string;
  requestId?: string;
  spanId?: string;
  sampled?: boolean;
};

export type InternalRpcRequest<TPayload = unknown> = {
  command: InternalCommandName | string;
  payload: TPayload;
  tenantId: string;
  idempotencyKey?: string;
  trace?: InternalRpcTraceContext;
};

export type InternalRpcTransport = <TResponse>(request: InternalRpcRequest) => Promise<TResponse>;

export type InternalRpcRetryDecision = (error: unknown, attempt: number) => boolean;

/**
 * Whether a rejection counts against the circuit breaker (contract request l1-1 §2).
 *
 * The breaker asks one question — "is the upstream unhealthy?" — and not every rejection answers
 * it yes. An upstream `404` proves the owner service is alive, reachable and answering; counting
 * it as a breaker failure means five refusals open the circuit and the sixth caller is told `503
 * CIRCUIT_OPEN` about a service that is perfectly healthy. That is the product stating something
 * false with confidence (delivery/03 class 2).
 *
 * Return `false` for rejections that prove the upstream is healthy (4xx, validation refusals).
 *
 * Deliberately NOT folded into `retryable`. Retry asks "would doing it again help?"; the breaker
 * asks "is the upstream sick?". A 404 answers no to both, but a timeout answers yes to both and a
 * non-retryable transport error answers no-then-yes. The answers do not coincide, so they are two
 * hooks rather than one reused one.
 */
export type InternalRpcFailureClassifier = (error: unknown) => boolean;

export type InternalRpcSleep = (ms: number) => Promise<void>;

export type RpcTimeoutPolicy = {
  timeoutMs: number;
  budgetName?: string;
};

export type RetryBudget = {
  maxRetries: number;
  retryDelayMs: number;
  retryable?: InternalRpcRetryDecision;
};

export type InternalRpcOptions = {
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  retryable?: InternalRpcRetryDecision;
  sleep?: InternalRpcSleep;
  now?: () => number;
  timeoutPolicy?: RpcTimeoutPolicy;
  retryBudget?: RetryBudget;
  /**
   * Consulted in place of the unconditional `breaker.recordFailure()` in `executeInternalRpc`.
   * Absent means record every rejection, which is what every caller got before this existed.
   */
  recordFailure?: InternalRpcFailureClassifier;
};
