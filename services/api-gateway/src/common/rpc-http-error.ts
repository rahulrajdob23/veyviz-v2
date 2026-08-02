import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';

export type RpcHttpErrorOptions = {
  badRequestMessagePattern?: RegExp;
  notFoundMessagePattern?: RegExp;
  fallbackMessage?: string;
};

/**
 * Legacy owner services answer validation failures as a plain message with no
 * status code. Legal and Operations Ledger both carried this exact pattern as
 * their own private copy.
 */
export const OWNER_VALIDATION_MESSAGE_PATTERN =
  /(required|invalid|unknown|not found)/i;

type RpcErrorRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RpcErrorRecord {
  return Boolean(value && typeof value === 'object');
}

function parseSerializedRecord(value: unknown): RpcErrorRecord | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function walkRpcErrorRecords(error: unknown) {
  const records: RpcErrorRecord[] = [];
  const seen = new Set<unknown>();
  const queue = [error];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!isRecord(current) || seen.has(current)) {
      continue;
    }
    seen.add(current);
    records.push(current);

    for (const key of ['response', 'error', 'cause', 'message']) {
      const nested = current[key];
      if (isRecord(nested)) {
        queue.push(nested);
      } else {
        const serialized = parseSerializedRecord(nested);
        if (serialized) {
          queue.push(serialized);
        }
      }
    }
  }

  return records;
}

function toStatusCode(value: unknown) {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseInt(value, 10)
        : Number.NaN;
  return Number.isInteger(parsed) && parsed >= 100 && parsed <= 599
    ? parsed
    : undefined;
}

function toMessage(value: unknown) {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  if (Array.isArray(value)) {
    const messages = value
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter(Boolean);
    return messages.length > 0 ? messages.join('; ') : undefined;
  }
  return undefined;
}

export function extractRpcStatusCode(error: unknown): number | undefined {
  for (const record of walkRpcErrorRecords(error)) {
    for (const key of ['statusCode', 'status', 'code']) {
      const status = toStatusCode(record[key]);
      if (status) {
        return status;
      }
    }
  }
  return undefined;
}

export function extractRpcErrorMessage(error: unknown): string | undefined {
  for (const record of walkRpcErrorRecords(error)) {
    for (const key of ['message', 'detail', 'error_description']) {
      const value = record[key];
      if (parseSerializedRecord(value)) {
        continue;
      }
      const message = toMessage(value);
      if (message) {
        return message;
      }
    }
  }
  return error instanceof Error && error.message ? error.message : undefined;
}

export function throwRpcHttpException(
  error: unknown,
  options: RpcHttpErrorOptions = {},
): never {
  if (error instanceof HttpException) {
    throw error;
  }

  const statusCode = extractRpcStatusCode(error);
  const message = extractRpcErrorMessage(error) ?? options.fallbackMessage;

  if (statusCode === 400) {
    throw new BadRequestException(message ?? 'invalid request');
  }
  if (statusCode === 401) {
    throw new UnauthorizedException(message ?? 'unauthorized');
  }
  if (statusCode === 403) {
    throw new ForbiddenException(message ?? 'forbidden');
  }
  if (statusCode === 404) {
    throw new NotFoundException(message ?? 'not found');
  }
  if (statusCode === 409) {
    throw new ConflictException(message ?? 'conflict');
  }

  if (message && options.badRequestMessagePattern?.test(message)) {
    throw new BadRequestException(message);
  }
  if (message && options.notFoundMessagePattern?.test(message)) {
    throw new NotFoundException(message);
  }

  if (error instanceof Error) {
    throw error;
  }
  throw new Error(
    message ?? options.fallbackMessage ?? 'internal service call failed',
  );
}
