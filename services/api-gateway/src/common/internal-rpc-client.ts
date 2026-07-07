import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  CircuitBreaker,
  executeInternalRpc,
  type InternalRpcOptions,
  type InternalRpcRequest,
  type InternalRpcTransport,
} from '@veyviz/internal-rpc';

export type NestTcpInternalRpcOptions = InternalRpcOptions & {
  circuitBreaker?: CircuitBreaker;
};

const TRANSIENT_NEST_TCP_ERROR_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
]);

export const SINGLE_TRANSIENT_TCP_RETRY: NestTcpInternalRpcOptions = {
  retryBudget: {
    maxRetries: 1,
    retryDelayMs: 50,
    retryable: isTransientNestTcpError,
  },
};

function readPayloadTenantId(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') {
    return undefined;
  }

  const value = (payload as { tenantId?: unknown }).tenantId;
  return typeof value === 'string' ? value : undefined;
}

export function assertInternalRpcTenantConsistency(
  request: InternalRpcRequest,
) {
  const tenantId = request.tenantId?.trim();
  if (!tenantId) {
    throw new Error('tenantId is required for internal RPC calls.');
  }

  const payloadTenantId = readPayloadTenantId(request.payload);
  if (payloadTenantId && payloadTenantId !== tenantId) {
    throw new Error(
      'Internal RPC payload tenantId does not match request tenantId.',
    );
  }
}

export function createNestTcpInternalRpcTransport(
  client: ClientProxy,
): InternalRpcTransport {
  return async <TResponse>(request: InternalRpcRequest) => {
    assertInternalRpcTenantConsistency(request);
    return firstValueFrom(
      client.send<TResponse, unknown>(
        { cmd: request.command },
        request.payload,
      ),
    );
  };
}

export async function sendNestTcpInternalRpc<TResponse>(
  client: ClientProxy,
  request: InternalRpcRequest,
  options: NestTcpInternalRpcOptions = {},
): Promise<TResponse> {
  assertInternalRpcTenantConsistency(request);

  return executeInternalRpc<TResponse>(
    createNestTcpInternalRpcTransport(client),
    request,
    options,
  );
}

export function isTransientNestTcpError(error: unknown): boolean {
  const nodes = collectErrorNodes(error);
  for (const node of nodes) {
    const code = node.code;
    if (typeof code === 'string' && TRANSIENT_NEST_TCP_ERROR_CODES.has(code)) {
      return true;
    }

    const message =
      node.message instanceof Error
        ? node.message.message
        : typeof node.message === 'string'
          ? node.message
          : '';
    if (/\b(?:ECONNRESET|EPIPE|ETIMEDOUT)\b/i.test(message)) {
      return true;
    }
    if (/connection closed/i.test(message)) {
      return true;
    }
  }
  return false;
}

function collectErrorNodes(error: unknown): Record<string, unknown>[] {
  if (!error || typeof error !== 'object') {
    return [];
  }

  const seen = new Set<unknown>();
  const queue: unknown[] = [error];
  const nodes: Record<string, unknown>[] = [];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) {
      continue;
    }
    seen.add(current);
    nodes.push(current as Record<string, unknown>);
    const record = current as Record<string, unknown>;
    for (const key of ['response', 'error', 'cause', 'message']) {
      const next = record[key];
      if (next && typeof next === 'object' && !seen.has(next)) {
        queue.push(next);
      }
    }
  }
  return nodes;
}
