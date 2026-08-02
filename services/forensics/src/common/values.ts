// Shared coercions. `readPositiveInt` existed as four byte-identical private
// copies (db service, outbox store, processor adapter, dispatch worker) and
// `asIsoString` as two; each copy was one more place a tuning rule could be
// changed in isolation and silently disagree with the others.

export function readPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.floor(parsed);
}

export function asIsoString(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}
