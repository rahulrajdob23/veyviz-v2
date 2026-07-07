import type { InternalRpcTraceContext } from './types';

export type RpcErrorEnvelope = {
  code: string;
  message: string;
  statusCode: number;
  retryable: boolean;
  command?: string;
  trace?: InternalRpcTraceContext;
  details?: Record<string, unknown>;
};

export class InternalRpcError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly cause?: unknown;
  readonly command?: string;
  readonly trace?: InternalRpcTraceContext;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    options: {
      code: string;
      statusCode: number;
      retryable?: boolean;
      cause?: unknown;
      command?: string;
      trace?: InternalRpcTraceContext;
      details?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = 'InternalRpcError';
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
    this.cause = options.cause;
    this.command = options.command;
    this.trace = options.trace;
    this.details = options.details;
  }

  toEnvelope(): RpcErrorEnvelope {
    return {
      code: this.code,
      message: this.message,
      statusCode: this.statusCode,
      retryable: this.retryable,
      command: this.command,
      trace: this.trace,
      details: this.details,
    };
  }
}

export class InternalRpcTimeoutError extends InternalRpcError {
  constructor(
    command: string,
    timeoutMs: number,
    cause?: unknown,
    trace?: InternalRpcTraceContext,
  ) {
    super(`Internal RPC command "${command}" timed out after ${timeoutMs}ms.`, {
      code: 'TIMEOUT',
      statusCode: 504,
      retryable: true,
      cause,
      command,
      trace,
      details: { timeoutMs },
    });
    this.name = 'InternalRpcTimeoutError';
  }
}

export class InternalRpcCircuitOpenError extends InternalRpcError {
  constructor(command: string, trace?: InternalRpcTraceContext) {
    super(`Internal RPC circuit is open for command "${command}".`, {
      code: 'CIRCUIT_OPEN',
      statusCode: 503,
      retryable: true,
      command,
      trace,
    });
    this.name = 'InternalRpcCircuitOpenError';
  }
}

export function toRpcErrorEnvelope(error: unknown): RpcErrorEnvelope {
  if (error instanceof InternalRpcError) {
    return error.toEnvelope();
  }

  if (error instanceof Error) {
    return {
      code: 'INTERNAL_RPC_ERROR',
      message: error.message,
      statusCode: 500,
      retryable: false,
    };
  }

  return {
    code: 'INTERNAL_RPC_ERROR',
    message: 'Internal RPC request failed.',
    statusCode: 500,
    retryable: false,
  };
}
