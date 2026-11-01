import { createHash } from 'node:crypto';
import { z } from 'zod';

const reference = z.string().trim().min(1).max(200);
const instant = z.string().max(64).datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const evidence = z.record(z.string().max(200), z.unknown()).refine((value) => {
  let nodes = 0;
  const json = (item: unknown, depth: number): boolean => {
    if (++nodes > 4096 || depth > 12) return false;
    if (item === null || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item === 'string') return item.length <= 8192;
    if (Array.isArray(item)) return item.length <= 256 && item.every((entry) => json(entry, depth + 1));
    if (!item || typeof item !== 'object' || Object.getPrototypeOf(item) !== Object.prototype) return false;
    return Object.entries(item).every(([key, entry]) => key.length <= 200 && json(entry, depth + 1));
  };
  return json(value, 0) && Buffer.byteLength(JSON.stringify(value)) <= 65_536;
}, 'measuredEvidence must be bounded JSON');
const identity = { tenantId: reference, ruleId: reference, episodeId: reference };

export const RuleEpisodeOpenSchema = z.object({
  ...identity,
  ruleRevisionId: reference,
  ruleHash: reference,
  registryId: reference,
  cameraId: reference,
  siteId: reference,
  calibrationVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  geometryId: reference,
  geometryRevisionId: reference,
  geometryHash: reference,
  alertTypeKey: reference,
  severityOverride: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  openedAt: instant,
  sourceEventId: reference,
  measurementBindingIds: z.array(reference).min(1).max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'measurementBindingIds must be unique'),
  measuredEvidence: evidence,
}).strict();

export const RuleEpisodeObserveSchema = z.object({
  ...identity, registryId: reference.optional(), sourceEventId: reference, occurredAt: instant, measuredEvidence: evidence,
}).strict();
export const RuleEpisodeCloseSchema = z.object({
  ...identity,
  registryId: reference.optional(),
  closedAt: instant,
  reason: z.enum(['condition_cleared', 'schedule_ended', 'configuration_changed']),
  sourceEventId: reference.optional(),
}).strict();
export type RuleEpisodeOpen = z.infer<typeof RuleEpisodeOpenSchema>;
export type RuleEpisodeObserve = z.infer<typeof RuleEpisodeObserveSchema>;
export type RuleEpisodeClose = z.infer<typeof RuleEpisodeCloseSchema>;
export type RuleEpisodeOperation = 'open' | 'observe' | 'close';
export type RuleEpisodeAck = {
  data: { status: 'accepted' | 'duplicate'; tenantId: string; ruleId: string; episodeId: string;
    operation: RuleEpisodeOperation; incidentId: string; sourceEventId?: string };
};

// Object-key ordering is transport trivia; array ordering remains part of the approved facts.
export function ruleEpisodeHash(value: unknown): string {
  const ordered = (item: unknown): unknown => Array.isArray(item) ? item.map(ordered)
    : item && typeof item === 'object'
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))
        .filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, ordered(entry)]))
      : item;
  return createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
}

export function ruleEpisodeEventId(input: { tenantId: string; ruleId: string; episodeId: string; registryId?: string },
  operation: 'open' | 'observe', sourceEventId?: string): string {
  // Consumer-first rollouts keep the old namespace until the camera-aware producer mints a new episode.
  return `rule-episode:${ruleEpisodeHash([input.tenantId, ...(input.registryId && input.episodeId.startsWith('ep-camera-') ? [input.registryId] : []), input.ruleId, input.episodeId, operation,
    operation === 'observe' ? sourceEventId : null])}`;
}
