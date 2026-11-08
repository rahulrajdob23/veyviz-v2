import { z } from 'zod';

const durationMs = z.number().int().positive().safe();

// Business timing is separate from source freshness, lateness and retention.
export const ResponseConditionTimingV2Schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unrestricted') }).strict(),
  z.object({ kind: z.literal('within'), durationMs }).strict(),
  z.object({ kind: z.literal('after_at_least'), durationMs }).strict(),
  z.object({ kind: z.literal('active_for'), durationMs }).strict(),
]);
export type ResponseConditionTimingV2 = z.infer<typeof ResponseConditionTimingV2Schema>;

export const ResponseConditionTimingUnitV2Schema = z.enum([
  'milliseconds', 'seconds', 'minutes', 'hours', 'days',
]);
const unitMs = { milliseconds: 1, seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 };
const operator = z.enum(['within', 'after_at_least', 'active_for']);
const amount = z.union([z.number(), z.string()]).optional().nullable();

/** Only new timing semantics use this parser; existing policy revisions are not reinterpreted. */
export function parseResponseConditionTimingV2(input: {
  value?: number | string | null;
  unit: z.infer<typeof ResponseConditionTimingUnitV2Schema>;
  operator: z.infer<typeof operator>;
}): ResponseConditionTimingV2 {
  const selectedOperator = operator.parse(input.operator);
  const unit = ResponseConditionTimingUnitV2Schema.parse(input.unit);
  const raw = amount.parse(input.value);
  if (raw === undefined || raw === null || typeof raw === 'string' && raw.trim() === '') {
    return { kind: 'unrestricted' };
  }
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (text.length > 128 || typeof raw === 'number' && (!Number.isFinite(raw) || raw < 0) ||
      typeof raw === 'string' && !/^\d+(?:\.\d+)?$/.test(text)) throw new Error('INVALID_CONDITION_TIMING');
  const parts = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(text);
  if (!parts) throw new Error('INVALID_CONDITION_TIMING');
  // Exact decimal scaling prevents underflow becoming unrestricted or fractional milliseconds being rounded.
  const fraction = parts[2] ?? '';
  const scale = fraction.length - Number(parts[3] ?? 0);
  const numerator = BigInt(parts[1] + fraction) * BigInt(unitMs[unit]);
  const divisor = scale > 0 ? 10n ** BigInt(scale) : 1n;
  if (numerator % divisor !== 0n) throw new Error('INVALID_CONDITION_TIMING');
  const milliseconds = numerator / divisor * (scale < 0 ? 10n ** BigInt(-scale) : 1n);
  if (milliseconds === 0n) return { kind: 'unrestricted' };
  if (milliseconds > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('INVALID_CONDITION_TIMING');
  return ResponseConditionTimingV2Schema.parse({ kind: selectedOperator, durationMs: Number(milliseconds) });
}

export const ResponseConditionDeadlineV2Schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unrestricted') }).strict(),
  z.object({ kind: z.literal('within'), durationMs }).strict(),
]);

/** An unrestricted absence has no deadline and must remain pending. */
export function responseConditionDeadlineV2(anchorUpperAt: number, timing: unknown): number | null {
  const anchor = z.number().int().nonnegative().safe().parse(anchorUpperAt);
  const selected = ResponseConditionDeadlineV2Schema.parse(timing);
  if (selected.kind === 'unrestricted') return null;
  const dueAt = anchor + selected.durationMs;
  if (!Number.isSafeInteger(dueAt)) throw new Error('CONDITION_DEADLINE_UNREPRESENTABLE');
  return dueAt;
}
