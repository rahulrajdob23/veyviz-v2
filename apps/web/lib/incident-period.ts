export type IncidentPeriod = { from: number; to: number };

export function readIncidentPeriod(query: Pick<URLSearchParams, 'getAll'> | null):
  | { status: 'pending' }
  | { status: 'default' }
  | { status: 'fixed'; period: IncidentPeriod }
  | { status: 'invalid' } {
  if (query === null) return { status: 'pending' };
  const from = query.getAll('from');
  const to = query.getAll('to');
  if (!from.length && !to.length) return { status: 'default' };
  if (from.length !== 1 || to.length !== 1) return { status: 'invalid' };
  const values = [from[0], to[0]];
  if (values.some((value) => !/^-?\d+$/.test(value))) return { status: 'invalid' };
  const [start, end] = values.map(Number);
  if ([start, end].some((value) => !Number.isSafeInteger(value) || !Number.isFinite(new Date(value).getTime())) || start > end) {
    return { status: 'invalid' };
  }
  return { status: 'fixed', period: { from: start, to: end } };
}
