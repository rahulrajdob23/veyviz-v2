import { z } from 'zod';
import { ViewerCapabilityPayloadSchema, ViewerMediaRouteSchema } from './media-endpoints-v3';
const id = z.string().trim().min(1).max(256);
const label = z.string().trim().min(1).max(256);
const iso = z.string().datetime();
// Hub frame receipt, never a response-generation or camera capture timestamp.
export const LastFrameAtSchema = iso.refine((value) => {
  const epoch = Date.parse(value);
  return epoch > 0 && new Date(epoch).toISOString() === value;
}, { message: 'expected a canonical UTC frame receipt timestamp' });
const reason = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,79}$/);
/**
 * A path the Mobile BFF proxy will serve.
 *
 * Checked on the RESOLVED url, not the raw string. The client hands these to
 * `new URL(path, origin)` and acts on the result, so `/api/mobile/v1/../../../api/platform/...`
 * passes a raw `startsWith('/api/mobile/v1/')` while resolving clean out of the proxy prefix.
 * `\` is normalised to `/` by URL, and a protocol-relative `//host/api/mobile/v1/...` keeps the
 * prefix but changes origin, so both are caught by resolving first. `%2f`/`%5c` are refused
 * outright rather than trusted to reach a router still encoded.
 *
 * The raw value must also be a single-slash absolute path. Resolution alone is not enough: an
 * absolute URL naming the sentinel host, or the `https:/api/...` single-slash scheme form, both
 * resolve to `base` and would otherwise pass while sending the client off its own origin.
 */
const mobileProxyPath = z.string().refine(
  (value) => {
    const base = 'https://mobile-proxy.invalid';
    let resolved: URL;
    try {
      resolved = new URL(value, base);
    } catch {
      return false;
    }
    return (
      value.startsWith('/') &&
      !value.startsWith('//') &&
      resolved.origin === base &&
      resolved.pathname.startsWith('/api/mobile/v1/') &&
      !/%2f|%5c/i.test(resolved.pathname)
    );
  },
  { message: 'expected a path that resolves inside /api/mobile/v1/' },
);
export const MobileAvailabilitySchema = z.enum([
  'available',
  'empty',
  'partial',
  'unavailable',
  'unsupported',
  'denied',
  'stale',
]);
export const MobileCompletenessSchema = z.enum(['complete', 'partial', 'unavailable']);
export const MobileScopeSchema = z.object({ tenantId: id, siteId: id.optional() }).strict();
export const MobileFreshnessSchema = z
  .object({
    generatedAt: iso,
    completeness: MobileCompletenessSchema,
    reasonCode: reason.optional(),
  })
  .strict();
export const MobileIdentitySchema = z
  .object({
    resourceId: id,
    cameraId: id.optional(),
    agentId: id.optional(),
    siteId: id.optional(),
    floorId: id.optional(),
    zoneId: id.optional(),
  })
  .strict();
export const MobileDisplayLocationSchema = z
  .object({
    cameraName: label,
    siteName: label.optional(),
    floorName: label.optional(),
    zoneName: label.optional(),
  })
  .strict();
export const MobileCapabilitiesSchema = z
  .object({
    live: z.boolean(),
    qualitySelection: z.boolean(),
    snapshot: z.boolean(),
    recordings: z.boolean(),
    audio: z.boolean(),
    diagnostics: z.boolean(),
    reboot: z.boolean(),
    push: z.boolean().optional(),
    lprExport: z.boolean().optional(),
  })
  .strict();
export const MobileCameraStateSchema = z
  .object({
    registrationStatus: z.enum(['registered', 'unregistered', 'unknown']),
    agentConnection: z.enum(['online', 'offline', 'unknown']),
    sourceAvailability: z.enum(['available', 'unavailable', 'unknown']),
    currentPlayback: z.enum([
      'idle',
      'requesting',
      'connecting',
      'playing',
      'recovering',
      'paused',
      'offline',
      'unavailable',
    ]),
    healthAvailability: z.enum(['available', 'partial', 'unavailable']),
    storageHealth: z.enum(['healthy', 'warning', 'failed', 'unknown']),
    firmwareVersion: label.optional(),
  })
  .strict();
export const MobileCameraSummarySchema = z
  .object({
    identity: MobileIdentitySchema,
    location: MobileDisplayLocationSchema,
    state: MobileCameraStateSchema,
    capabilities: MobileCapabilitiesSchema,
    freshness: MobileFreshnessSchema,
  })
  .strict();
export const MobileCameraDetailSchema = MobileCameraSummarySchema.extend({
  recentAlertIds: z.array(id).max(20),
}).strict();
export const MobileLiveIdentitySchema = z
  .object({
    resourceId: id,
    cameraId: id,
    agentId: id,
    siteId: id.optional(),
    floorId: id.optional(),
    zoneId: id.optional(),
  })
  .strict();
export const MobileLiveTargetSchema = z
  .object({
    identity: MobileLiveIdentitySchema,
    location: MobileDisplayLocationSchema,
    lastFrameAt: LastFrameAtSchema.optional(),
    sourceStatus: z.enum(['online', 'offline', 'unknown']),
    healthState: z
      .enum(['idle', 'starting', 'streaming', 'stream_fault', 'offline', 'status_unavailable'])
      .optional(),
    availability: MobileAvailabilitySchema,
    capabilities: MobileCapabilitiesSchema,
    freshness: MobileFreshnessSchema,
    displayOrder: z.number().int().nonnegative().optional(),
    descriptorExpiresAt: iso.optional(),
    reasonCode: reason.optional(),
  })
  .strict();
/**
 * Viewer playback capability as posted with a live session request.
 *
 * Every field, including the two decode dimensions, comes from `ViewerCapabilityPayloadSchema`,
 * so there is exactly one definition of the wire shape and of the codec vocabulary. All this adds
 * is the one mobile-only rule below; the base object's `.strict()` and its hardware/software
 * codec subset check carry through unchanged.
 *
 * ABSENT-BEHAVIOUR (this is the entire installed base today — no shipped mobile build sends the
 * field): the gateway does not reject the request. It assumes an H.264-only viewer with no
 * adaptive fallback and decides from the source codec alone — an H.265 camera is served as
 * `variant: 'sd_h264'` / `selectionReason: 'h264_compatibility'` (transcoded), anything else as
 * `variant: 'sd'` / `selectionReason: 'direct_source_codec'` with `codec` echoing the source
 * verbatim (`'unknown'` included), and `decoderFallback` is always `'none'`.
 *
 * Sending the field is never required, and it does not change a camera the registry reports as
 * exactly `h264`/`avc`. It has two effects, and the second one costs money:
 *  - it unlocks direct H.265 playback where the source is already H.265; and
 *  - IT MOVES EVERY CODEC-UNKNOWN CAMERA FROM DIRECT TO TRANSCODED. `normalizeSourceCodec`
 *    recognises only exactly `h265`/`hevc`/`h264`/`avc` after trim+lowercase, so `"H.264"`,
 *    `"avc1"`, `"hevc/h265"` or a missing `streamCapabilities.sd.codec` — the default for any
 *    camera that was never codec-profiled — all normalise to `unknown`. With no payload that
 *    camera is served `variant: 'sd'` / `direct`. With a payload it falls past both direct
 *    branches into `variant: 'sd_h264'` / `selectionReason: 'h264_compatibility'`, which also
 *    opens a 90-second SD-H264 compatibility lease and blocks the response on
 *    `waitForPlaybackReady`.
 *
 * Two traps worth knowing before a client starts sending it:
 *  - `videoCodecs` MUST include `h264` unless the source is known to be H.265. `['h265']` alone
 *    is a hard 400 ("no compatible mobile video codec is available") on every camera whose SD
 *    source codec is h264 or unknown, and unknown is the default for an un-profiled camera.
 *    Always include `h264`. A list carrying NEITHER `h265` nor `h264` is a 400 on every camera
 *    without exception — that is the one case a body alone can decide, so the refine below
 *    refuses it here instead of letting the phone discover it over the wire. Everything else is
 *    camera-dependent and cannot be checked without the registry.
 *  - `hardwareVideoCodecs`, `softwareVideoCodecs`, `maxDecodeWidth` and `maxDecodeHeight` are
 *    ACCEPTED AND NEVER READ. Selection consults `videoCodecs` only, and
 *    `adaptiveDecoderFallback` is read once to stamp `decoderFallback` on the response. Present
 *    and absent behave identically for all four.
 */
// `maxDecodeWidth`/`maxDecodeHeight` used to be `.extend`ed on here. They now live in
// `ViewerCapabilityPayloadSchema` itself, with the identical constraints, so that the shared
// contract is a superset of the gateway DTO instead of a subset that would 400 every client
// sending resolution limits. Extending is not merely redundant now, it is unavailable: the base
// carries a `superRefine` (hardware/software codec lists must be a subset of `videoCodecs`) and
// `.extend` on a refined schema would silently drop that check.
export const MobileViewerCapabilitiesSchema = ViewerCapabilityPayloadSchema.refine(
  (c) => c.videoCodecs.some((codec) => codec === 'h264' || codec === 'h265'),
  { path: ['videoCodecs'], message: 'mobile playback requires h264 or h265' },
);
/**
 * Request body for `POST /api/mobile/v1/live/sessions`. Mirrors the length limits, enum and
 * strictness of the gateway's inline DTO, so a body this schema accepts is a body that endpoint's
 * VALIDATION accepts. It cannot promise a 2xx: codec selection runs after validation and still
 * 400s on a codec list the camera in question cannot be served with — see the traps on
 * `MobileViewerCapabilitiesSchema`.
 */
export const MobileLiveSessionRequestSchema = z
  .object({
    cameraId: z.string().trim().min(1).max(255),
    agentId: z.string().trim().min(1).max(160).optional(),
    resourceId: z.string().trim().min(1).max(255).optional(),
    surfaceId: z.string().trim().min(1).max(160).optional(),
    /**
     * Accepted by the endpoint and DISCARDED — there is no `auto` behaviour. The controller
     * validates it and then does not forward it: `createSession` passes only
     * cameraId/agentId/resourceId/surfaceId/playbackCapabilities, and `MobileLiveTargetRequest`
     * has no `quality` member. This path only ever issues the `sd`/`sd_h264` variants and the
     * lease is computed from a hardcoded `quality: 'sd'`, so present and absent produce identical
     * responses. Kept in the contract only so a client that sends it is not rejected.
     */
    quality: z.enum(['auto', 'sd']).optional(),
    /** Absent behaviour is documented on `MobileViewerCapabilitiesSchema`. */
    playbackCapabilities: MobileViewerCapabilitiesSchema.optional(),
  })
  .strict();
/**
 * The selection keys of the live session response, as a FRAGMENT — not the response.
 *
 * These keys sit FLAT on the wire, siblings of `resourceId`, `agentId`, `cameraId`, `transport`,
 * `whepEndpoint`, `streamToken`, `expiresAt`, `expiresInSec`, `viewerLease` and — on the
 * transcoded `sd_h264` path only — `compatibilityLease`. There is no
 * `selection` wrapper anywhere. This object is `.strict()`, so parsing a whole live session
 * response with it THROWS on the first sibling key and takes live video down. Merge it into the
 * response contract with `.merge()` when that contract is written. `.strict()` stays: silently
 * stripping unknown keys off a media response would be worse than throwing.
 *
 * Every member is optional: a viewer that receives none of them is talking to a server that does
 * not report selection, and must fall back to the absent-behaviour stated per field.
 */
export const MobileLiveSessionSelectionFieldsSchema = z
  .object({
    /** Absent: assume `sd`. */
    variant: z.enum(['sd', 'sd_h264']).optional(),
    /**
     * Absent: UNREPORTED. Treat it exactly as `'unknown'`, never as `h264`. A pre-capability
     * server had no client codec list and passed the source through untouched, and H.265 sources
     * exist — that is the entire reason the `sd_h264` transcode branch was added, and its own
     * comment says a wrong guess "may show a black frame with no error". The current server also
     * answers `codec: 'unknown'` outright to a capability-less client whenever the camera's SD
     * codec string is unset or unrecognised. Probe the stream; do not pin a decoder on silence.
     */
    codec: z.enum(['h265', 'h264', 'unknown']).optional(),
    /** Absent: unreported. Do not infer `direct_source_codec` from silence. */
    selectionReason: z.enum(['direct_source_codec', 'h264_compatibility']).optional(),
    /** Absent: `none` — no mid-session decoder switch is permitted. */
    decoderFallback: z.enum(['hardware_then_software', 'none']).optional(),
    /**
     * RESERVED VOCABULARY — no producer fills this today, in either direction, so absent means
     * route undetermined and always will until one is built. The server does not emit it: it
     * cannot know the winning ICE pair at the moment it answers, and the response carries no
     * `route` key at all. The viewer cannot report it either: `MobileLiveSessionRequestSchema`
     * and the gateway's DTO are both `.strict()` with no `route` member, so a phone posting one
     * gets a 400. Viewer route self-reporting belongs on a telemetry contract that does not
     * exist yet.
     *
     * BRANDED: build a value only through `.parse()`. A hand-written fixture or mock response
     * `{ route: 'turn-udp' }` fails to typecheck (TS2322); reading a parsed value against a
     * literal is fine.
     *
     * This is the seven-value `ViewerMediaRoute`, NOT the four-value `host | srflx | relay |
     * unknown` the gateway's relay-lease calculation takes: `direct-host` and `direct-srflx` are
     * that path's uncapped pair, every `turn-*` maps onto its `relay`, and `legacy-cloud` and
     * `mqtt-jpeg` have no counterpart there at all. Nothing here changes who gets charged.
     */
    route: ViewerMediaRouteSchema.optional(),
  })
  .strict();
export const MobileAlertEvidenceStateSchema = z.enum([
  'available',
  'processing',
  'missing',
  'expired',
  'denied',
  'unavailable',
]);
export const MobileAlertEvidenceSchema = z
  .object({
    state: MobileAlertEvidenceStateSchema,
    availability: MobileAvailabilitySchema,
    hasStill: z.boolean(),
    hasClip: z.boolean(),
    previewPath: mobileProxyPath.optional(),
    clipPath: mobileProxyPath.optional(),
    reasonCode: reason.optional(),
  })
  .strict();
export const MobileAlertListItemSchema = z
  .object({
    alertId: id,
    camera: MobileIdentitySchema,
    location: MobileDisplayLocationSchema,
    title: label,
    typeLabel: label.optional(),
    testReplay: z.boolean().optional(),
    severity: z.enum(['info', 'low', 'medium', 'high', 'critical']),
    status: z.enum(['open', 'acknowledged', 'resolved']),
    category: label,
    occurredAt: iso,
    evidence: MobileAlertEvidenceSchema,
  })
  .strict();
export const MobileAlertDetailSchema = MobileAlertListItemSchema.extend({
  description: z.string().trim().min(1).max(4000).optional(),
  recordingId: id.optional(),
}).strict();
export const MobileRecordingRelationshipSchema = z
  .object({
    cameraResourceId: id,
    alertId: id.optional(),
    relation: z.enum(['direct', 'alert_evidence', 'camera_time_window', 'none']),
  })
  .strict();
export const MobileDeliveryStateSchema = z.enum([
  'test_only',
  'queued',
  'sending',
  'submitted',
  'delivered',
  'read',
  'retrying',
  'failed',
  'unknown',
]);
export const MobileRecordingSummarySchema = z
  .object({
    recordingId: id,
    camera: MobileIdentitySchema,
    location: MobileDisplayLocationSchema,
    startedAt: iso,
    endedAt: iso.optional(),
    availability: MobileAvailabilitySchema,
    freshness: MobileFreshnessSchema,
    thumbnailPath: mobileProxyPath.optional(),
  })
  .strict();
export const MobileRecordingDetailSchema = MobileRecordingSummarySchema.extend({
  clipPath: mobileProxyPath.optional(),
  relationship: MobileRecordingRelationshipSchema,
}).strict();
const dashboardSection = z
  .object({
    availability: MobileAvailabilitySchema,
    completeness: MobileCompletenessSchema,
    total: z.number().int().nonnegative().optional(),
    returned: z.number().int().nonnegative(),
    displayed: z.number().int().nonnegative(),
    freshness: MobileFreshnessSchema,
  })
  .strict()
  .superRefine((v, c) => {
    if (v.completeness === 'complete' && v.total === undefined)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'complete sections require an authoritative total',
        path: ['total'],
      });
    if (v.displayed > v.returned)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'displayed cannot exceed returned',
        path: ['displayed'],
      });
    if (v.total !== undefined && v.returned > v.total)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'returned cannot exceed total',
        path: ['returned'],
      });
  });
export const MobileDashboardResponseSchema = z
  .object({
    contractVersion: z.literal('mobile.v1.p0'),
    generatedAt: iso,
    scope: MobileScopeSchema,
    cameras: dashboardSection,
    alerts: dashboardSection,
    recordings: dashboardSection,
    onlineCameras: dashboardSection.optional(),
    needsAttention: dashboardSection.optional(),
    incidents: dashboardSection.optional(),
  })
  .strict();
const analyticsSection = z
  .object({
    availability: MobileAvailabilitySchema,
    completeness: MobileCompletenessSchema,
    metrics: z
      .array(
        z
          .object({ key: label, value: z.number().finite().nullable(), unit: label.optional() })
          .strict(),
      )
      .max(64),
    reasonCode: reason.optional(),
  })
  .strict();
export const MobileAnalyticsResponseSchema = z
  .object({
    contractVersion: z.literal('mobile.v1.p0'),
    scope: MobileScopeSchema,
    freshness: MobileFreshnessSchema,
    sections: z
      .object({
        overview: analyticsSection,
        alerts: analyticsSection,
        cameras: analyticsSection,
        occupancy: analyticsSection,
        lpr: analyticsSection,
      })
      .strict(),
  })
  .strict();
export type MobileAvailability = z.infer<typeof MobileAvailabilitySchema>;
export type MobileCompleteness = z.infer<typeof MobileCompletenessSchema>;
export type MobileScope = z.infer<typeof MobileScopeSchema>;
export type MobileFreshness = z.infer<typeof MobileFreshnessSchema>;
export type MobileIdentity = z.infer<typeof MobileIdentitySchema>;
export type MobileDisplayLocation = z.infer<typeof MobileDisplayLocationSchema>;
export type MobileCapabilities = z.infer<typeof MobileCapabilitiesSchema>;
export type MobileCameraState = z.infer<typeof MobileCameraStateSchema>;
export type MobileDashboardResponse = z.infer<typeof MobileDashboardResponseSchema>;
export type MobileCameraSummary = z.infer<typeof MobileCameraSummarySchema>;
export type MobileCameraDetail = z.infer<typeof MobileCameraDetailSchema>;
export type MobileLiveTarget = z.infer<typeof MobileLiveTargetSchema>;
export type MobileAlertListItem = z.infer<typeof MobileAlertListItemSchema>;
export type MobileAlertDetail = z.infer<typeof MobileAlertDetailSchema>;
export type MobileAlertEvidence = z.infer<typeof MobileAlertEvidenceSchema>;
export type MobileRecordingSummary = z.infer<typeof MobileRecordingSummarySchema>;
export type MobileRecordingDetail = z.infer<typeof MobileRecordingDetailSchema>;
export type MobileRecordingRelationship = z.infer<typeof MobileRecordingRelationshipSchema>;
export type MobileAlertEvidenceState = z.infer<typeof MobileAlertEvidenceStateSchema>;
export type MobileDeliveryState = z.infer<typeof MobileDeliveryStateSchema>;
export type MobileAnalyticsResponse = z.infer<typeof MobileAnalyticsResponseSchema>;
export type MobileViewerCapabilities = z.infer<typeof MobileViewerCapabilitiesSchema>;
export type MobileLiveSessionRequest = z.infer<typeof MobileLiveSessionRequestSchema>;
export type MobileLiveSessionSelectionFields = z.infer<
  typeof MobileLiveSessionSelectionFieldsSchema
>;
