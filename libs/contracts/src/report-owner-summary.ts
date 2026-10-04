import { z } from 'zod';

const id = z.string().trim().min(1).max(200);
const count = z.number().int().nonnegative().safe();
const timestamp = z.number().int().nonnegative().safe();
const ids = z.array(id).max(500).refine((value) => new Set(value).size === value.length, 'IDs must be distinct');
const scopeShape = { tenantId: id, siteId: id, cameraIds: ids, from: timestamp, to: timestamp };
const validWindow = (value: { from: number; to: number }, ctx: z.RefinementCtx) => {
  if (value.to <= value.from || value.to - value.from > 31 * 86_400_000) {
    ctx.addIssue({ code: 'custom', message: 'A positive window of at most 31 days is required' });
  }
};
export const reportOwnerScopeSchema = z.object(scopeShape).strict().superRefine(validWindow);
// Permission subset comparison follows canonical alias resolution at the owner boundary.
export const reportOwnerSummaryRequestSchema = z.object({
  ...scopeShape, allowedCameraIds: ids, internalToken: z.string().optional(),
}).strict().superRefine(validWindow);
export type ReportOwnerSummaryRequest = z.infer<typeof reportOwnerSummaryRequestSchema>;
export type ReportOwnerScope = z.infer<typeof reportOwnerScopeSchema>;
export const reportOwnerEvidenceSchema = z.object({
  capturedAt: z.string().datetime(), dataThrough: z.string().datetime().nullable(),
  completeness: z.enum(['complete', 'partial', 'unavailable']),
  basis: z.string().min(1), reason: z.string().min(1).nullable(),
}).strict();
function checkEvidence(value: Record<string, unknown>, ctx: z.RefinementCtx) {
  for (const section of Object.values(value)) {
    if (section && typeof section === 'object' && 'completeness' in section &&
        section.completeness !== 'complete' && !('reason' in section && section.reason)) {
      ctx.addIssue({ code: 'custom', message: 'Partial/unavailable evidence needs a reason' });
    }
  }
}
export const LPR_REPORT_DECISIONS = [
  'denied_entry', 'authorized_once', 'authorized_by_manager', 'false_read', 'escalated', 'resolved',
] as const;
export const lprReportSummarySchema = z.object({
  scope: reportOwnerScopeSchema,
  policies: reportOwnerEvidenceSchema.extend({
    attribution: z.literal('tenant_wide'), total: count,
    byMode: z.object({ log_only: count, monitor: count, restrict: count, auto_allow: count, unknown: count }).strict(),
  }).strict(),
  visits: reportOwnerEvidenceSchema.extend({ total: count }).strict(),
  decisions: reportOwnerEvidenceSchema.extend({
    events: count, distinctVisits: count,
    byDecision: z.object({ denied_entry: count, authorized_once: count, authorized_by_manager: count,
      false_read: count, escalated: count, resolved: count, unknown: count }).strict(),
  }).strict(),
  actors: reportOwnerEvidenceSchema.extend({
    events: count, distinctActors: count, unknownActorEvents: count,
  }).strict().optional(),
  policyHits: z.discriminatedUnion('completeness', [
    reportOwnerEvidenceSchema.extend({
      completeness: z.literal('partial'), dataThrough: z.null(),
      basis: z.literal('first_commit_retained_policy_observations'), reason: z.string().min(1),
      total: count, evaluated: count, matched: count, noMatch: count, unknown: count,
      byMode: z.object({ log_only: count, monitor: count, restrict: count, auto_allow: count }).strict(),
      evaluatedFrom: z.string().datetime(), evaluatedThrough: z.string().datetime(),
    }).strict(),
    reportOwnerEvidenceSchema.extend({
      completeness: z.literal('unavailable'), dataThrough: z.null(),
      basis: z.literal('historical_policy_evaluations_not_retained'), reason: z.string().min(1),
    }).strict(),
  ]).optional(),
}).strict().superRefine((value, ctx) => {
  checkEvidence(value, ctx);
  if (Object.values(value.policies.byMode).reduce((sum, n) => sum + n, 0) !== value.policies.total ||
      Object.values(value.decisions.byDecision).reduce((sum, n) => sum + n, 0) !== value.decisions.events ||
      value.decisions.distinctVisits > value.decisions.events) {
    ctx.addIssue({ code: 'custom', message: 'Inconsistent LPR category totals' });
  }
  if (value.actors && (value.actors.events !== value.decisions.events ||
      value.actors.unknownActorEvents > value.actors.events ||
      value.actors.distinctActors > value.actors.events - value.actors.unknownActorEvents)) {
    ctx.addIssue({ code: 'custom', message: 'Inconsistent LPR actor totals' });
  }
  if (value.policyHits?.completeness === 'partial') {
    const hits = value.policyHits;
    if (!hits.evaluated || hits.total !== hits.evaluated + hits.unknown ||
        hits.evaluated !== hits.matched + hits.noMatch ||
        Object.values(hits.byMode).reduce((sum, n) => sum + n, 0) !== hits.matched ||
        Date.parse(hits.evaluatedFrom) > Date.parse(hits.evaluatedThrough)) {
      ctx.addIssue({ code: 'custom', message: 'Inconsistent retained policy observation totals or bounds' });
    }
  }
});
export const watchlistReportDecisionCountsSchema = z.object({
  matched: count, belowThreshold: count, indeterminate: count, unknownDecision: count,
}).strict();
export const watchlistReportSummarySchema = z.object({
  scope: reportOwnerScopeSchema, coverage: z.literal('retained_owner_records'),
  counts: watchlistReportDecisionCountsSchema,
  profiles: reportOwnerEvidenceSchema.extend({ attribution: z.literal('tenant_wide'), total: count }).strict(),
  matches: reportOwnerEvidenceSchema.extend({ counts: watchlistReportDecisionCountsSchema }).strict(),
  profileChanges: z.discriminatedUnion('completeness', [
    reportOwnerEvidenceSchema.extend({
      dataThrough: z.null(), completeness: z.literal('partial'),
      basis: z.literal('retained_profile_sync_events'), attribution: z.literal('tenant_wide'),
      reason: z.string().min(1), total: count, upserted: count, deleted: count,
    }).strict(),
    reportOwnerEvidenceSchema.extend({
      dataThrough: z.null(), completeness: z.literal('unavailable'),
      basis: z.literal('retained_profile_sync_events'), attribution: z.literal('tenant_wide'),
      reason: z.string().min(1),
    }).strict(),
  ]).optional(),
}).strict().superRefine((value, ctx) => {
  checkEvidence(value, ctx);
  if (Object.keys(value.counts).some((key) => value.counts[key as keyof typeof value.counts] !== value.matches.counts[key as keyof typeof value.counts])) {
    ctx.addIssue({ code: 'custom', message: 'Watchlist duplicated counts disagree' });
  }
  if (value.profileChanges?.completeness === 'partial' && value.profileChanges.total !== value.profileChanges.upserted + value.profileChanges.deleted) {
    ctx.addIssue({ code: 'custom', message: 'Inconsistent retained profile synchronization totals' });
  }
});
const cameraCoverage = z.object({ cameraId: id, durationMs: count, gapsMs: count }).strict();
export const recordingsReportSummarySchema = z.object({
  scope: reportOwnerScopeSchema,
  indexed: reportOwnerEvidenceSchema.extend({ segments: count, cameras: z.array(cameraCoverage).max(500) }).strict(),
  mediaAvailable: reportOwnerEvidenceSchema.extend({
    confirmedSegments: count, missingSegments: count, unknownSegments: count,
    cameras: z.array(cameraCoverage).max(500),
  }).strict(),
  playback: reportOwnerEvidenceSchema,
}).strict().superRefine((value, ctx) => {
  checkEvidence(value, ctx);
  const windowMs = value.scope.to - value.scope.from;
  for (const section of [value.indexed, value.mediaAvailable]) {
    const cameraIds = section.cameras.map((row) => row.cameraId);
    if (new Set(cameraIds).size !== cameraIds.length || cameraIds.length !== value.scope.cameraIds.length ||
        cameraIds.some((cameraId) => !value.scope.cameraIds.includes(cameraId)) ||
        section.cameras.some((row) => row.durationMs + row.gapsMs !== windowMs)) {
      ctx.addIssue({ code: 'custom', message: 'Invalid per-camera coverage or interval bounds' });
    }
  }
  for (const row of value.mediaAvailable.cameras) {
    if (row.durationMs > (value.indexed.cameras.find((indexed) => indexed.cameraId === row.cameraId)?.durationMs ?? 0)) {
      ctx.addIssue({ code: 'custom', message: 'Media coverage exceeds indexed coverage' });
    }
  }
  if (value.mediaAvailable.confirmedSegments + value.mediaAvailable.missingSegments + value.mediaAvailable.unknownSegments !== value.indexed.segments) {
    ctx.addIssue({ code: 'custom', message: 'Inconsistent recording segment totals' });
  }
});
