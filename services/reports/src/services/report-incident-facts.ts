import { z } from 'zod';

const count = z.number().int().nonnegative();
const breakdown = z.array(
  z.object({
    id: z.string(),
    name: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    count,
  }),
);
const buckets = z.array(
  z.object({ from: z.number(), to: z.number(), incidentCount: count, detectionCount: count }),
);

// New owner fields are optional during rollout; missing breakdowns remain absent, never inferred
// from the truncated items array or from the legacy detection mirror.
export const ReportIncidentFactsSchema = z.object({
  tenantId: z.string(),
  from: z.number(),
  to: z.number(),
  metric: z.literal('grouped_incidents'),
  timeBasis: z.literal('detection_event_time'),
  completeness: z.enum(['complete', 'partial']),
  total: count,
  detectionTotal: count,
  byFloor: breakdown,
  byZone: breakdown,
  byCategory: z.array(z.object({ category: z.string(), count })).optional(),
  byType: z.array(z.object({ type: z.string(), count })).optional(),
  hourly: buckets.optional(),
  daily: buckets.optional(),
  timezone: z.literal('UTC').optional(),
});

export type ReportIncidentFacts = z.infer<typeof ReportIncidentFactsSchema>;
