import { z } from 'zod';

export const RECORDING_CATALOG_COMMANDS = {
  list: 'recordings.catalog.list.v1',
  events: 'recordings.catalog.events.v1',
  windowEvents: 'recordings.catalog.window_events.v1',
  read: 'recordings.catalog.read.v1',
  coverage: 'recordings.catalog.coverage.v1',
  alertClips: 'alerts.recording_catalog.clips.v1',
  alertEvents: 'alerts.recording_catalog.events.v1',
  alertRead: 'alerts.recording_catalog.read.v1',
} as const;

const id = z.string().trim().min(1).max(256);
const epoch = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const CatalogOwnerSchema = z.enum(['alerts', 'recordings']);
export const CatalogKeySchema = z.object({ at: epoch, owner: CatalogOwnerSchema, tie: z.string().regex(/^[a-f0-9]{24}$/i) }).strict();
export const RecordingCatalogQuerySchema = z.object({
  cursor: z.string().max(8192).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
  cameraId: id.optional(), siteId: id.optional(), floorId: id.optional(), zoneId: id.optional(),
  from: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(), to: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  kind: z.enum(['all', 'unknown', 'event_clip']).default('all'),
}).strict().refine(q => q.from === undefined || q.to === undefined || q.from <= q.to, 'from must not exceed to');
export type RecordingCatalogQuery = z.infer<typeof RecordingCatalogQuerySchema>;
export const CatalogAuthoritySchema = z.object({
  principalId: id,
  recordingCameraIds: z.array(id).max(100000), alertCameraIds: z.array(id).max(100000),
  exportCameraIds: z.array(id).max(100000), deleteCameraIds: z.array(id).max(100000),
}).strict();
export type CatalogAuthority = z.infer<typeof CatalogAuthoritySchema>;
export const CatalogOccurrenceSchema = z.object({
  eventId: id, incidentId: id.nullable(), cameraId: id, occurredAt: epoch,
  typeKey: id, typeLabel: z.string().max(2048).nullable(),
  description: z.string().max(8192), severity: z.string().max(128),
  severitySource: z.literal('original_event'),
}).strict();
export type CatalogOccurrence = z.infer<typeof CatalogOccurrenceSchema>;
/** Use this same identity for retained clip occurrences and continuous markers. */
export function catalogOccurrenceIdentity(event: Pick<CatalogOccurrence, 'cameraId' | 'eventId'>): string {
  return JSON.stringify([event.cameraId, event.eventId]);
}
export function uniqueCatalogOccurrences(events: CatalogOccurrence[]): CatalogOccurrence[] {
  return [...new Map(events.map(event => [catalogOccurrenceIdentity(event), event])).values()];
}
export const RecordingCatalogItemSchema = z.object({
  id: id, sourceOwner: CatalogOwnerSchema, sourceId: id, cameraId: id,
  cameraName: z.string().nullable(), siteId: id.nullable(), floorId: id.nullable(), zoneId: id.nullable(),
  sortAt: epoch, capture: z.object({ from: epoch, to: epoch }).strict().nullable(),
  kind: z.enum(['unknown', 'event_clip']), availability: z.enum(['unknown', 'unavailable']),
  objectIdentity: z.literal('unknown'),
  media: z.object({ owner: CatalogOwnerSchema, sourceId: id, thumbnail: z.boolean(), playback: z.boolean() }).strict(),
  actions: z.object({ export: z.boolean(), delete: z.boolean() }).strict(),
  occurrence: CatalogOccurrenceSchema.nullable(),
  events: z.object({ authorized: z.boolean(), count: z.null(), deferred: z.literal(true) }).strict(),
}).strict();
export type RecordingCatalogItem = z.infer<typeof RecordingCatalogItemSchema>;
export const RecordingCatalogReadResponseSchema = z.object({ item: RecordingCatalogItemSchema }).strict();
export const CatalogReadRequestSchema = z.object({ tenantId: id, internalToken: id, authority: CatalogAuthoritySchema, owner: CatalogOwnerSchema, sourceId: id }).strict();

export const CatalogCoverageQuerySchema = z.object({
  from: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  to: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  cameraId: id.optional(), siteId: id.optional(), floorId: id.optional(), zoneId: id.optional(),
}).strict().refine(q => q.from <= q.to && q.to - q.from <= 31 * 86_400_000, 'coverage requires an ordered window of at most 31 days');
export type CatalogCoverageQuery = z.infer<typeof CatalogCoverageQuerySchema>;
export const CatalogCoverageRequestSchema = z.object({ tenantId: id, internalToken: id, authority: CatalogAuthoritySchema, query: CatalogCoverageQuerySchema }).strict();
export const CatalogCoverageResponseSchema = z.object({
  data: z.array(z.object({ cameraId: id, from: epoch, to: epoch }).strict()).max(5000),
  meta: z.object({
    window: z.object({ from: epoch, to: epoch }).strict(),
    complete: z.boolean(), partial: z.boolean(), dataThrough: epoch.nullable(),
    scannedRecords: z.number().int().min(0).max(5000), scanLimit: z.literal(5000),
    consistency: z.literal('live_metadata'), intervalBasis: z.literal('recording_capture_metadata_not_verified_media'),
    sources: z.object({
      recordings: z.object({ authorized: z.boolean(), unknownBounds: z.number().int().nonnegative() }).strict(),
      alerts: z.object({ authorized: z.boolean(), captureBounds: z.literal('unknown'), occurrenceWindowCount: z.number().int().nonnegative().nullable() }).strict(),
    }).strict(),
  }).strict(),
}).strict();
export type CatalogCoverageResponse = z.infer<typeof CatalogCoverageResponseSchema>;
export const RecordingCatalogPageSchema = z.object({
  data: z.array(RecordingCatalogItemSchema),
  meta: z.object({
    total: z.null(), ownerTotals: z.object({ recordings: z.number().int().nonnegative(), alerts: z.number().int().nonnegative() }).strict(),
    countConsistency: z.literal('live_owner_counts_not_unique_objects'),
    hasNextPage: z.boolean(), nextCursor: z.string().nullable(),
    occurrenceCount: z.number().int().nonnegative(),
  }).strict(),
}).strict();
export type RecordingCatalogPage = z.infer<typeof RecordingCatalogPageSchema>;
export const CatalogEventsQuerySchema = z.object({ cursor: z.string().max(8192).optional(), limit: z.coerce.number().int().min(1).max(100).default(100) }).strict();
export const CatalogWindowEventsQuerySchema = z.object({
  cameraId: id,
  from: z.coerce.number().int().nonnegative().max(8.64e15),
  to: z.coerce.number().int().nonnegative().max(8.64e15),
  cursor: z.string().max(8192).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
}).strict().refine(q => q.from <= q.to && q.to - q.from <= 31 * 86_400_000, 'events require an ordered UTC window of at most 31 days');
export type CatalogWindowEventsQuery = z.infer<typeof CatalogWindowEventsQuerySchema>;
export const CatalogEventsPageSchema = z.object({
  data: z.array(CatalogOccurrenceSchema),
  meta: z.object({ authorized: z.boolean(), total: z.number().int().nonnegative(), hasNextPage: z.boolean(), nextCursor: z.string().nullable(), countConsistency: z.literal('live_occurrences') }).strict(),
}).strict();

// Internal metadata only. These messages never carry media bytes, signed URLs or storage credentials.
export const CatalogRequestSchema = z.object({ tenantId: id, internalToken: id, authority: CatalogAuthoritySchema, query: RecordingCatalogQuerySchema }).strict();
export const CatalogEventsRequestSchema = z.object({ tenantId: id, internalToken: id, authority: CatalogAuthoritySchema, owner: CatalogOwnerSchema, sourceId: id, query: CatalogEventsQuerySchema }).strict();
export const CatalogWindowEventsRequestSchema = z.object({ tenantId: id, internalToken: id, authority: CatalogAuthoritySchema, query: CatalogWindowEventsQuerySchema }).strict();
export const CatalogSourceRequestSchema = z.object({ tenantId: id, internalToken: id, authority: CatalogAuthoritySchema, query: RecordingCatalogQuerySchema, after: CatalogKeySchema.nullable(), take: z.number().int().min(1).max(101) }).strict();
export const CatalogCandidateSchema = z.object({ key: CatalogKeySchema, item: RecordingCatalogItemSchema }).strict();
export type CatalogCandidate = z.infer<typeof CatalogCandidateSchema>;
export const CatalogSourcePageSchema = z.object({ data: z.array(CatalogCandidateSchema).max(101), total: z.number().int().nonnegative() }).strict();
export const CatalogAlertReadRequestSchema = z.object({ tenantId: id, internalToken: id, authority: CatalogAuthoritySchema, sourceId: id }).strict();
export const CatalogAlertReadResponseSchema = z.object({ item: RecordingCatalogItemSchema.nullable() }).strict();
export const CatalogAlertEventsRequestSchema = z.object({
  tenantId: id, internalToken: id, authority: CatalogAuthoritySchema,
  cameraId: id, from: epoch, to: epoch, eventId: id.optional(),
  after: CatalogKeySchema.nullable(), take: z.number().int().min(1).max(101),
}).strict();
export const CatalogAlertEventsResponseSchema = z.object({ data: z.array(z.object({ key: CatalogKeySchema, occurrence: CatalogOccurrenceSchema }).strict()).max(101), total: z.number().int().nonnegative() }).strict();
