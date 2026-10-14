import { siteIncidentDay, todayIncidentWindow } from '../home/incidentDay';

export type IncidentWindowParams = { from?: number; to?: number; windowIntent?: 'today' | 'absolute'; requestKey?: number };
export type IncidentWindow = { key: string; siteId?: string; dayFrom?: number; from?: number; to?: number; nextDayAt?: number };

// Keep the counted bounds on arrival; only a real place/day change asks a new Today question.
export function resolveIncidentWindow(params: IncidentWindowParams, siteId: string | undefined, timezone: string | undefined, now: Date, previous?: IncidentWindow): IncidentWindow | null {
  const key = JSON.stringify([params.from, params.to, params.windowIntent, params.requestKey]);
  if (params.windowIntent !== 'today' || params.from === undefined || params.to === undefined) return previous?.key === key && previous.siteId === siteId ? previous : { key, siteId, from: params.from, to: params.to };
  const day = siteIncidentDay(now, siteId ? timezone : undefined);
  if (!day) return null;
  if (previous?.key === key && previous.siteId === siteId && previous.dayFrom === day.from) return previous;
  const window = !previous || previous.key !== key
    ? { from: params.from, to: params.to }
    : siteId ? { from: day.from, to: day.to } : todayIncidentWindow(now);
  return { key, siteId, dayFrom: day.from, nextDayAt: day.nextDayAt, ...window };
}
