import { CircuitBreaker } from './circuit-breaker';
import { InternalRpcError, InternalRpcTimeoutError } from './errors';
import type {
  InternalRpcOptions,
  InternalRpcRequest,
  InternalRpcTransport,
  RetryBudget,
  RpcTimeoutPolicy,
} from './types';

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function defaultRetryable(error: unknown) {
  if (error instanceof InternalRpcError) {
    return error.retryable;
  }
  return false;
}

function resolveTimeoutMs(options: InternalRpcOptions): number | undefined {
  return options.timeoutPolicy?.timeoutMs ?? options.timeoutMs;
}

function resolveRetryBudget(options: InternalRpcOptions): Required<RetryBudget> {
  return {
    maxRetries: Math.max(0, options.retryBudget?.maxRetries ?? options.retries ?? 0),
    retryDelayMs: Math.max(0, options.retryBudget?.retryDelayMs ?? options.retryDelayMs ?? 100),
    retryable: options.retryBudget?.retryable ?? options.retryable ?? defaultRetryable,
  };
}

export async function sendWithTimeout<T>(
  command: string,
  timeoutPolicy: RpcTimeoutPolicy | number | undefined,
  operation: Promise<T>,
  trace?: InternalRpcRequest['trace'],
): Promise<T> {
  const timeoutMs = typeof timeoutPolicy === 'number' ? timeoutPolicy : timeoutPolicy?.timeoutMs;
  if (!timeoutMs || timeoutMs <= 0) {
    return operation;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      reject(new InternalRpcTimeoutError(command, timeoutMs, undefined, trace));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function executeInternalRpc<TResponse>(
  transport: InternalRpcTransport,
  request: InternalRpcRequest,
  options: InternalRpcOptions & { circuitBreaker?: CircuitBreaker } = {},
): Promise<TResponse> {
  const retryBudget = resolveRetryBudget(options);
  const sleep = options.sleep ?? defaultSleep;
  const breaker = options.circuitBreaker;

  let attempt = 0;
  let lastError: unknown;

  while (attempt <= retryBudget.maxRetries) {
    attempt += 1;

    try {
      breaker?.beforeRequest(request.command, request.trace);
      const result = await sendWithTimeout(
        request.command,
        resolveTimeoutMs(options),
        transport<TResponse>(request),
        request.trace,
      );
      breaker?.recordSuccess();
      return result;
    } catch (error) {
      lastError = error;
      // Only an explicit `false` skips recording. `undefined?.(...)` is `undefined`, so a caller
      // that supplies no classifier records — as does one whose classifier returns any other
      // falsy value (`0`, `''`, `NaN`, `null`); the doc says false, and `!== false` means false,
      // not `?? true`, which would also skip on those.
      if (options.recordFailure?.(error) !== false) {
        breaker?.recordFailure();
      }

      if (attempt > retryBudget.maxRetries || !retryBudget.retryable(error, attempt)) {
        throw error;
      }

      if (retryBudget.retryDelayMs > 0) {
        await sleep(retryBudget.retryDelayMs);
      }
    }
  }

  throw lastError;
}
