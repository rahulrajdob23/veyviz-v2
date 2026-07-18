import type { Request } from 'express';

export type MobileMeta = {
  requestId?: string;
  generatedAt: string;
  page?: number;
  limit?: number;
  total?: number;
  warnings?: string[];
};

export function mobileEnvelope<T>(
  data: T,
  req?: Request & { id?: string },
  meta: Omit<MobileMeta, 'requestId' | 'generatedAt'> = {},
) {
  return {
    data,
    meta: {
      requestId: req?.id,
      generatedAt: new Date().toISOString(),
      ...meta,
    },
  };
}

export function responseData(value: unknown): unknown {
  const record = asRecord(value);
  return record && 'data' in record ? record.data : value;
}

export function responseRows(value: unknown): Record<string, unknown>[] {
  const data = responseData(value);
  if (Array.isArray(data)) return data.map(asRecord).filter(isRecord);
  const record = asRecord(data);
  const rows = record?.items ?? record?.rows ?? record?.results;
  return Array.isArray(rows) ? rows.map(asRecord).filter(isRecord) : [];
}

export function responseMeta(value: unknown): Record<string, unknown> {
  return asRecord(asRecord(value)?.meta) ?? {};
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isRecord(
  value: Record<string, unknown> | undefined,
): value is Record<string, unknown> {
  return Boolean(value);
}

export function stringField(
  record: Record<string, unknown>,
  ...keys: string[]
) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export function numberField(
  record: Record<string, unknown>,
  ...keys: string[]
) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}
