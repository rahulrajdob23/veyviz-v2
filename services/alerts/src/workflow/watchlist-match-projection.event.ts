import type {AlertEntity} from '../models/alert.model';
import {policyHash} from '../response-policy/response-policy.contract';
import {createHash} from 'node:crypto';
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

/** Exactly the immutable Watchlist owner classification digest; it does not attest capture time. */
export function watchlistClassificationHash(tenantId:string,raw:unknown){
  const c=AlertWatchlistMatchRequestedV2Schema.parse(raw);
  return createHash('sha256').update(JSON.stringify(['watchlist.classification.v1',tenantId,c.alertId,c.watchlistPersonId,c.cameraResourceId,c.occurredAt,c.matchScore,c.thresholdApplied,c.thresholdSource,c.decision,c.profileRevision??null,c.matcherVersion??null,c.evidenceState])).digest('hex');
}
export const ALERT_WATCHLIST_RECEIPT_PENDING='alerts.watchlist.receipt.pending.v1' as const;
export const WatchlistClassificationReceiptSchema=z.object({version:z.literal(1),kind:z.literal('watchlist.classification.receipt.v1'),tenantId:z.string().trim().min(1),classification:AlertWatchlistMatchRequestedV2Schema,bodyHash:z.string().regex(/^[a-f0-9]{64}$/),
 classificationOccurrenceId:z.string().min(1).max(200).optional(),classificationRecordedAt:z.string().datetime().optional(),timeAuthority:z.literal('watchlist_server_wall_unverified').optional()}).strict().superRefine((value,ctx)=>{
 const count=[value.classificationOccurrenceId,value.classificationRecordedAt,value.timeAuthority].filter(item=>item!==undefined).length;if(count!==0&&count!==3)ctx.addIssue({code:z.ZodIssueCode.custom,message:'classification occurrence pair is incomplete'});
});
export function watchlistClassificationOccurrenceId(tenantId:string,alertId:string,bodyHash:string){return `watchlist-classification:${createHash('sha256').update(JSON.stringify([tenantId,alertId,bodyHash])).digest('hex')}`;}
/** Hash the owner receipt identity and explicitly unverified recording time, not a physical capture clock. */
export function watchlistReceiptHash(raw:unknown){const r=WatchlistClassificationReceiptSchema.parse(raw);return createHash('sha256').update(JSON.stringify([r.version,r.kind,r.tenantId,r.bodyHash,r.classificationOccurrenceId??null,r.classificationRecordedAt??null,r.timeAuthority??null])).digest('hex');}
export const ALERT_WATCHLIST_PUBLICATION_PENDING='alerts.watchlist.classification.publication.pending.v1' as const;
export const WatchlistClassificationPublicationSchema=z.object({version:z.literal(1),tenantId:z.string().trim().min(1).max(200),classificationOccurrenceId:z.string().trim().min(1).max(200),classificationRecordedAt:z.string().datetime(),timeAuthority:z.literal('watchlist_server_wall_unverified'),receiptHash:z.string().regex(/^[a-f0-9]{64}$/),receiptOutboxId:z.string().regex(/^[a-f0-9]{24}$/),parentAlertId:z.string().trim().min(1).max(200),parentAlertHash:z.string().regex(/^[a-f0-9]{64}$/),parentIncidentId:z.string().trim().min(1).max(200),parentJournalRevision:z.number().int().positive().safe(),registryId:z.string().trim().min(1).max(200)}).strict();
/** Match the same persisted-person identity accepted by the existing Alert projection. */
export function watchlistPersonForReceipt(direct:unknown,raw:unknown){
  const text=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim():undefined;
  const object=(v:unknown):Record<string,unknown>|undefined=>v&&typeof v==='object'&&!Array.isArray(v)?v instanceof Map?Object.fromEntries(v):v as Record<string,unknown>:undefined;
  const payload=object(raw),watchlist=object(payload?.watchlist),person=object(payload?.watchlistPerson),matched=object(payload?.matchedPerson);
  const found=text(direct)??text(payload?.watchlistPersonId)??text(payload?.personId)??text(payload?.matchedPersonId)??text(watchlist?.personId)??text(watchlist?.id)??text(person?.id)??text(matched?.id);
  if(found||!Array.isArray(payload?.tags))return found;
  return payload.tags.find((tag):tag is string=>typeof tag==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tag.trim()))?.trim();
}

/** Stable identity of the persisted parent, excluding mutable notification bookkeeping. */
export function watchlistParentAlertHash(tenantId:string,alert:AlertEntity){
  const person=watchlistPersonForReceipt(alert.watchlistPersonId,alert.payload),payload=alert.payload instanceof Map?Object.fromEntries(alert.payload):alert.payload;
  return policyHash(['watchlist.parent-alert.v1',tenantId,alert.id,alert.cameraId,alert.incidentId,alert.incidentJournalRevision,alert.type,alert.severity,alert.ts,person,payload??null,
    alert.snapshotUrl??null,alert.snapshotBucket??null,alert.snapshotObjectKey??null,alert.alertRecordingUrl??null,alert.alertRecordingBucket??null,alert.alertRecordingObjectKey??null]);
}
