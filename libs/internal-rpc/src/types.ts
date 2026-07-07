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

export type InternalRpcTransport = <TResponse>(
  request: InternalRpcRequest,
) => Promise<TResponse>;

export type InternalRpcRetryDecision = (error: unknown, attempt: number) => boolean;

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
};
