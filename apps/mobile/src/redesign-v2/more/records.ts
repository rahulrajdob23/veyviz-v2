// Local reader primitives for the More tab (recordings, notifications, settings).
//
// state/records.ts does not exist in the committed foundation - see the sibling
// note in home/records.ts for the same gap. This is a second scoped copy rather
// than importing from home/, so the More tab stays free of a cross-tab
// dependency on a sibling plan's own directory while the shared module remains
// unbuilt. Behaviour matches the payload ground truth spec; only the location
// differs from the plan text.

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

// Unknown is never fabricated: a row that is not an object, or a key that is
// missing or not a non-empty string, returns null rather than a default.
export function readString(record: unknown, ...keys: string[]): string | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return null;
}

// Unknown is never zero: a missing or non-finite value returns null, never 0.
export function readNumber(record: unknown, ...keys: string[]): number | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

// Unknown is never false: a missing or non-boolean value returns null, never false.
export function readBoolean(record: unknown, ...keys: string[]): boolean | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}
