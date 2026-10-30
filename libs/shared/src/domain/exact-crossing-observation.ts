import { z } from 'zod';

const Identifier = z.string().min(1).max(128).refine((value) => value.trim() === value);
const PositiveInteger = z.number().int().positive().safe();
const Count = z.number().int().nonnegative().safe();
const Instant = z.string().datetime({ precision: 3 }).refine((value) =>
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value,
);
const UnknownInterval = z.object({ fromInclusive: Instant, toExclusive: Instant }).strict();

/** Authority and publisher generation come from the authenticated owner, never from this body. */
export const ExactCrossingObservationV1Schema = z.object({
  contractVersion: z.literal('analytics.crossing-observation.v1'),
  sourceEventId: Identifier,
  registryId: Identifier,
  boundaryId: Identifier,
  geometryId: Identifier,
  calibrationVersion: PositiveInteger,
  projectionSeq: PositiveInteger,
  measurementBindingId: Identifier,
  bindingRevisionId: Identifier,
  bindingHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  geometryRevisionId: Identifier,
  observedAt: Instant,
  entryDelta: Count,
  exitDelta: Count,
  observationSequence: PositiveInteger,
  progress: z.object({
    processedFrom: Instant,
    completeThrough: Instant,
    unknownIntervals: z.array(UnknownInterval).max(256),
  }).strict(),
}).strict().superRefine((observation, context) => {
  const start = Date.parse(observation.progress.processedFrom);
  const through = Date.parse(observation.progress.completeThrough);
  const observed = Date.parse(observation.observedAt);
  if (!(start <= observed && observed < through)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['progress'],
      message: 'Observation must be inside the processed interval.' });
  }
  for (const [index, gap] of observation.progress.unknownIntervals.entries()) {
    const from = Date.parse(gap.fromInclusive), to = Date.parse(gap.toExclusive);
    if (!(start <= from && from < to && to <= through)) {
      context.addIssue({ code: z.ZodIssueCode.custom,
        path: ['progress', 'unknownIntervals', index], message: 'Unknown interval must be inside the processed interval.' });
    }
  }
});
export type ExactCrossingObservationV1 = z.infer<typeof ExactCrossingObservationV1Schema>;

/** Returned only after the crossing and its processing progress commit together. */
export const ExactCrossingObservationReceiptV1Schema = z.object({
  contractVersion: z.literal('analytics.crossing-observation.receipt.v1'),
  status: z.literal('accepted'),
  sourceEventId: Identifier,
  registryId: Identifier,
  boundaryId: Identifier,
  observationSequence: PositiveInteger,
  observedAt: Instant,
  completeThrough: Instant,
}).strict();
export type ExactCrossingObservationReceiptV1 = z.infer<typeof ExactCrossingObservationReceiptV1Schema>;
