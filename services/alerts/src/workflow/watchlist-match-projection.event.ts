import { z } from 'zod';
import type { WatchlistPerson } from '@veyviz/shared';

export const ALERT_WATCHLIST_MATCH_REQUESTED_V2 =
  'alerts.watchlist.match.requested.v2' as const;
export const WatchlistThresholdSourceSchema = z.enum([
  'person',
  'global',
  'vendor',
  'unknown',
]);
export const WatchlistMatchDecisionSchema = z.enum([
  'matched',
  'below_threshold',
  'indeterminate',
]);

export const ALERT_WATCHLIST_MATCH_REQUESTED_V1 =
  'alerts.watchlist.match.requested.v1' as const;
export const AlertWatchlistMatchRequestedV1Schema = z
  .object({
    alertId: z.string().trim().min(1).max(200),
    watchlistPersonId: z.string().trim().min(1).max(200),
    cameraResourceId: z.string().trim().min(1).max(300),
    occurredAt: z.string().datetime(),
    similarity: z.number().finite().min(0).max(1),
    evidenceState: z.enum(['none', 'still', 'clip', 'still_and_clip']),
  })
  .strict();
export type AlertWatchlistMatchRequestedV1 = z.infer<
  typeof AlertWatchlistMatchRequestedV1Schema
>;

export const AlertWatchlistMatchRequestedV2Schema = z
  .object({
    alertId: z.string().trim().min(1).max(200),
    watchlistPersonId: z.string().trim().min(1).max(200),
    cameraResourceId: z.string().trim().min(1).max(300),
    occurredAt: z.string().datetime(),
    matchScore: z.number().finite().min(0).max(1).nullable(),
    thresholdApplied: z.number().finite().min(0).max(1).nullable(),
    thresholdSource: WatchlistThresholdSourceSchema,
    decision: WatchlistMatchDecisionSchema,
    profileRevision: z.number().int().nonnegative().optional(),
    matcherVersion: z.string().trim().min(1).max(100).optional(),
    evidenceState: z.enum(['none', 'still', 'clip', 'still_and_clip']),
  })
  .strict()
  .superRefine((event, ctx) => {
    if (
      event.thresholdSource === 'unknown' &&
      event.thresholdApplied !== null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['thresholdApplied'],
        message: 'unknown threshold source cannot carry a threshold',
      });
    }
    if (
      event.thresholdSource !== 'unknown' &&
      event.thresholdApplied === null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['thresholdApplied'],
        message: 'known threshold source requires a threshold',
      });
    }
    if (event.thresholdApplied === null && event.decision !== 'indeterminate') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decision'],
        message: 'missing threshold requires an indeterminate decision',
      });
    }
    if (event.matchScore === null && event.decision !== 'indeterminate') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decision'],
        message: 'missing match score requires an indeterminate decision',
      });
    }
    if (event.thresholdApplied !== null && event.matchScore !== null) {
      const expected =
        event.matchScore >= event.thresholdApplied
          ? 'matched'
          : 'below_threshold';
      if (event.decision !== expected) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['decision'],
          message: 'decision must agree with event-time score and threshold',
        });
      }
    }
  });
export type AlertWatchlistMatchRequestedV2 = z.infer<
  typeof AlertWatchlistMatchRequestedV2Schema
>;

export function resolveAlertWatchlistMatchDecision(input: {
  alertId: string;
  watchlistPersonId: string;
  cameraResourceId: string;
  occurredAt: string;
  matchScore?: number | null;
  evidenceState: AlertWatchlistMatchRequestedV2['evidenceState'];
  person?: WatchlistPerson | null;
  eventThreshold?: number;
  eventThresholdSource?: AlertWatchlistMatchRequestedV2['thresholdSource'];
  globalThreshold?: number;
  vendorThreshold?: number;
  vendorProfileRevision?: number;
  matcherVersion?: string;
}): AlertWatchlistMatchRequestedV2 {
  const storedThreshold = normalizedThreshold(input.eventThreshold);
  const storedSource =
    storedThreshold !== undefined &&
    input.eventThresholdSource &&
    input.eventThresholdSource !== 'unknown'
      ? input.eventThresholdSource
      : undefined;
  const personThreshold =
    storedThreshold === undefined
      ? normalizedThreshold(input.person?.similarityThreshold)
      : undefined;
  const globalThreshold = normalizedThreshold(input.globalThreshold);
  const vendorThreshold = normalizedThreshold(input.vendorThreshold);
  const thresholdApplied =
    storedThreshold ??
    personThreshold ??
    globalThreshold ??
    vendorThreshold ??
    null;
  const thresholdSource =
    storedSource ??
    (personThreshold !== undefined
      ? 'person'
      : globalThreshold !== undefined
        ? 'global'
        : vendorThreshold !== undefined
          ? 'vendor'
          : 'unknown');
  const matchScore = normalizedMatchScore(input.matchScore);
  return AlertWatchlistMatchRequestedV2Schema.parse({
    alertId: input.alertId,
    watchlistPersonId: input.watchlistPersonId,
    cameraResourceId: input.cameraResourceId,
    occurredAt: input.occurredAt,
    matchScore,
    thresholdApplied,
    thresholdSource,
    decision:
      thresholdApplied === null || matchScore === null
        ? 'indeterminate'
        : matchScore >= thresholdApplied
          ? 'matched'
          : 'below_threshold',
    profileRevision: input.vendorProfileRevision,
    matcherVersion: input.matcherVersion?.trim() || undefined,
    evidenceState: input.evidenceState,
  });
}

function normalizedThreshold(value: unknown) {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
    ? value
    : undefined;
}

function normalizedMatchScore(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
    ? value
    : null;
}
