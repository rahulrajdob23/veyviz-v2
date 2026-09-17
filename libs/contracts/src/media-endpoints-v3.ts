import { z } from 'zod';

/**
 * Pack 0 media contract freeze.
 *
 * Authority:
 *  - docs/platform/multi-tenant-provisioning/delivery/06-media-program-reconciliation.md (wins)
 *  - docs/architecture/proposals/2026-08-07-final-media-architecture-and-packs.codex.md
 *
 * BROWSER SAFETY: this module is re-exported from `./index`, which apps/web bundles. It may use
 * zod and WHATWG globals (URL, Date) only. It must not reach for any platform-runtime module,
 * binary buffer type, or environment object, or the barrel gate in
 * tools/contracts/internal-rpc-source.test.mjs fails.
 *
 * The never-log list (Codex 7.1 - TURN password, RTSP ticket password, PEM bodies, full SDP,
 * camera RTSP credentials, raw customer LAN addresses) is kept out of a V3 value two ways, and
 * neither is `.strict()` on its own: `.strict()` refuses an unknown KEY carrying one of them, and
 * `parseEndpointHost` refuses any declared endpoint URI carrying userinfo, a fragment, or a query
 * string - the three places a publish ticket or a TURN password would otherwise ride inside a
 * declared endpoint string. Those three tests run against the raw URI, because WHATWG reports an
 * empty string for `host?`, `host#` and `//@host`, and a truthiness check passes all three.
 *
 * Three limits, written down rather than implied, because the first thing anyone does with a
 * manifest is log it:
 *  - A secret in a PATH SEGMENT (`rtsps://host:8555/publish/SECRET`) is NOT refused and round-trips
 *    verbatim. Nothing here can tell a secret path segment from a legitimate one. This is the one
 *    third of "cannot ride inside a declared endpoint string" that is not enforced.
 *  - `ConnectorManifestV2Schema` is `.passthrough()` - the connector repository owns that shape,
 *    not this file - so an accepted V2 `manifest` MAY carry unknown fields, INCLUDING a TURN
 *    password or camera RTSP credentials, returned verbatim. Never log a V2 manifest object; log
 *    `version` and the fields you asked for. Nothing in code enforces this; it is a caller rule.
 *  - Every refusal reason names a field path and at most a parsed hostname. No reason here ever
 *    echoes an endpoint value.
 */

/* -------------------------------------------------------------------------- */
/* Viewer media route (Codex 7.1) - exhaustive, exactly seven values.          */
/* -------------------------------------------------------------------------- */

export const VIEWER_MEDIA_ROUTES = [
  'direct-host',
  'direct-srflx',
  'turn-udp',
  'turn-tcp',
  'turn-tls',
  'legacy-cloud',
  'mqtt-jpeg',
] as const;

/** Branded so a viewer route can never be assigned where an AI HD route is expected. */
export const ViewerMediaRouteSchema = z.enum(VIEWER_MEDIA_ROUTES).brand<'ViewerMediaRoute'>();
export type ViewerMediaRoute = z.infer<typeof ViewerMediaRouteSchema>;

/* -------------------------------------------------------------------------- */
/* AI HD route + delivery (Codex 4.7, 7.2, 8.4) - a SEPARATE axis.             */
/* -------------------------------------------------------------------------- */

/** Observed AI HD transport path (Codex 7.2). Deliberately disjoint from VIEWER_MEDIA_ROUTES. */
export const AI_HD_ROUTES = ['direct', 'derp', 'peer-relay'] as const;
export const AiHdRouteSchema = z.enum(AI_HD_ROUTES).brand<'AiHdRoute'>();
export type AiHdRoute = z.infer<typeof AiHdRouteSchema>;

/** Configured AI HD delivery mode (Codex 8.4). Changed only by a deliberate operator switch. */
export const AI_HD_DELIVERY_MODES = ['direct-tailnet', 'cloud'] as const;
export const AiHdDeliverySchema = z.enum(AI_HD_DELIVERY_MODES).brand<'AiHdDelivery'>();
export type AiHdDelivery = z.infer<typeof AiHdDeliverySchema>;

/**
 * Compile-time half of Pack 0 test 5. `tsc -p tsconfig.build.json` fails if any brand is removed
 * or the two vocabularies are merged - the runtime half lives in the contract test.
 */
type Assert<T extends true> = T;
export type MediaRouteBrandProofs = [
  // A bare string literal is not a ViewerMediaRoute: fails the moment the brand is dropped.
  Assert<'direct-host' extends ViewerMediaRoute ? false : true>,
  Assert<'direct-tailnet' extends AiHdDelivery ? false : true>,
  Assert<'direct' extends AiHdRoute ? false : true>,
  // The two axes are mutually unassignable in both directions.
  Assert<ViewerMediaRoute extends AiHdRoute ? false : true>,
  Assert<AiHdRoute extends ViewerMediaRoute ? false : true>,
  Assert<ViewerMediaRoute extends AiHdDelivery ? false : true>,
  Assert<AiHdDelivery extends ViewerMediaRoute ? false : true>,
  // The producer-side `z.input` aliases must stay UNBRANDED, or the api-gateway and the phone
  // cannot write an object literal at all and every producer falls back to an `as` cast - and a
  // cast around a brand deletes the brand these proofs exist to give. Removing an alias, or
  // branding one, fails the build here rather than at each producer.
  Assert<'turn-tls' extends MediaRouteObservationInput['viewerRoute'] ? true : false>,
  Assert<'cloud' extends MediaPolicyConfigInput['aiHdDelivery'] ? true : false>,
  Assert<'direct-tailnet' extends ConnectorManifestV3Input['aiHd']['delivery'] ? true : false>,
];

/* -------------------------------------------------------------------------- */
/* Fallback reasons.                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Why the session did not use the preferred route. Only `codec_unavailable_at_edge` is written
 * verbatim in the Codex doc; the rest are derived from its prose and diagrams (see the task log)
 * and are therefore open to owner renaming before any producer ships.
 *
 * NOT APPROVED FOR PERSISTENCE. Until the owner signs this vocabulary off, a producer may emit
 * these strings in a live response but must not write them into a durable telemetry store: a
 * rename after the fact would strand the stored rows.
 */
export const MEDIA_FALLBACK_REASONS = [
  // Route: why not direct.
  'no_direct_candidate',
  'direct_ice_failed',
  'turn_transport_downgraded',
  'connector_peer_unavailable',
  'connector_direct_unsupported',
  'connector_attempt_timeout',
  'policy_cloud_only',
  'policy_fallback_disabled',
  // Session termination.
  'ticket_expired',
  'permission_revoked',
  'control_plane_stale',
  // Codec.
  'codec_unavailable_at_edge',
] as const;

export const MediaFallbackReasonSchema = z.enum(MEDIA_FALLBACK_REASONS);
export type MediaFallbackReason = z.infer<typeof MediaFallbackReasonSchema>;

/**
 * One observation carries both axes under distinct keys, so no producer can write a viewer route
 * into the AI slot or the reverse. `.strict()` also refuses a flattened single `route` key.
 *
 * Only `viewerRoute` is required. The producer of this record is a viewer - a phone or a browser -
 * which knows the ICE pair it won and knows nothing about how HD frames reach the AI pipeline:
 * `aiHdDelivery` is an operator configuration value on the other axis, set in Helm. Requiring it
 * here would force every viewer to invent one, which is worse than an absent field because it
 * poisons the AI-HD line of the cost model with fabricated data.
 */
export const MediaRouteObservationSchema = z
  .object({
    viewerRoute: ViewerMediaRouteSchema,
    viewerFallbackReason: MediaFallbackReasonSchema.optional(),
    aiHdDelivery: AiHdDeliverySchema.optional(),
    aiHdRoute: AiHdRouteSchema.optional(),
  })
  .strict();

export type MediaRouteObservation = z.infer<typeof MediaRouteObservationSchema>;
/** Producer-side shape: `z.input` drops the brands, so a producer can write an object literal. */
export type MediaRouteObservationInput = z.input<typeof MediaRouteObservationSchema>;

/* -------------------------------------------------------------------------- */
/* Viewer capability payload (Pack 0 work item 3) - exactly five fields.       */
/* -------------------------------------------------------------------------- */

/**
 * Superset of the two codecs Pack 0 names, matching the codec enum the API gateway already
 * accepts today (`mobile-live.controller.ts`), so this contract cannot reject a payload the
 * shipped endpoint takes.
 */
export const VIEWER_VIDEO_CODECS = ['h265', 'h264', 'vp9', 'vp8', 'av1'] as const;
export const ViewerVideoCodecSchema = z.enum(VIEWER_VIDEO_CODECS);
export type ViewerVideoCodec = z.infer<typeof ViewerVideoCodecSchema>;

/**
 * A SUPERSET of the body `mobile-live.controller.ts` accepts today, field for field, including
 * `maxDecodeWidth`/`maxDecodeHeight`. It has to be: this schema is `.strict()`, so anything
 * narrower would 400 every phone already sending resolution limits the moment the gateway adopts
 * it. When that DTO gains a field, this one gains it in the same change.
 */
export const ViewerCapabilityPayloadSchema = z
  .object({
    transport: z.literal('webrtc'),
    videoCodecs: z.array(ViewerVideoCodecSchema).min(1).max(8),
    adaptiveDecoderFallback: z.boolean(),
    hardwareVideoCodecs: z.array(ViewerVideoCodecSchema).max(8).optional(),
    softwareVideoCodecs: z.array(ViewerVideoCodecSchema).max(8).optional(),
    maxDecodeWidth: z.number().int().positive().max(16384).optional(),
    maxDecodeHeight: z.number().int().positive().max(16384).optional(),
  })
  .strict()
  .superRefine((payload, ctx) => {
    // A codec advertised as hardware- or software-decodable that was never negotiated is a black
    // screen: the edge picks it, the client cannot play it, and nothing in the session says why.
    for (const key of ['hardwareVideoCodecs', 'softwareVideoCodecs'] as const) {
      const declared = payload[key];
      if (!declared) continue;
      const extra = declared.filter((codec) => !payload.videoCodecs.includes(codec));
      if (extra.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} must be a subset of videoCodecs; not negotiated: ${extra.join(', ')}`,
        });
      }
    }
  });

export type ViewerCapabilityPayload = z.infer<typeof ViewerCapabilityPayloadSchema>;

/* -------------------------------------------------------------------------- */
/* Configuration enums (Codex 8.4).                                           */
/* -------------------------------------------------------------------------- */

export const MACHINE_INGRESS_MODES = ['public-mtls', 'tailscale'] as const;
export const MachineIngressModeSchema = z.enum(MACHINE_INGRESS_MODES);
export type MachineIngressMode = z.infer<typeof MachineIngressModeSchema>;

export const VIEWER_MEDIA_MODES = ['connector-first', 'cloud-only'] as const;
export const ViewerMediaModeSchema = z.enum(VIEWER_MEDIA_MODES);
export type ViewerMediaMode = z.infer<typeof ViewerMediaModeSchema>;

export const MediaPolicyConfigSchema = z
  .object({
    machineIngressMode: MachineIngressModeSchema,
    aiHdDelivery: AiHdDeliverySchema,
    viewerMediaMode: ViewerMediaModeSchema,
    turnFallbackEnabled: z.boolean(),
    legacyCloudFallbackEnabled: z.boolean(),
  })
  .strict()
  .superRefine((config, ctx) => {
    if (
      config.viewerMediaMode === 'connector-first' &&
      !config.turnFallbackEnabled &&
      !config.legacyCloudFallbackEnabled
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['turnFallbackEnabled'],
        message:
          'connector-first with both turnFallbackEnabled and legacyCloudFallbackEnabled false ' +
          'leaves no viewer path when direct ICE fails',
      });
    }
    // Codex 8.4 refuses a config that removes TURN while the active viewer peer cannot advertise
    // a direct candidate. Under cloud-only that peer is the cloud SFU, and it cannot advertise one
    // to a phone behind carrier NAT - so TURN is not this mode's fallback, it is this mode's only
    // path, and turning it off is a total video outage rather than a degraded one.
    if (config.viewerMediaMode === 'cloud-only' && !config.turnFallbackEnabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['turnFallbackEnabled'],
        message:
          'cloud-only makes the cloud SFU the viewer peer, which cannot advertise a direct ' +
          'candidate to a client behind carrier NAT: TURN carries the whole mode and cannot be ' +
          'disabled',
      });
    }
  });

export type MediaPolicyConfig = z.infer<typeof MediaPolicyConfigSchema>;
/** Producer-side shape: `z.input` drops the `AiHdDelivery` brand so a literal can be written. */
export type MediaPolicyConfigInput = z.input<typeof MediaPolicyConfigSchema>;

/* -------------------------------------------------------------------------- */
/* Environment derived from hostnames (Codex 3.2, 5.3).                       */
/* -------------------------------------------------------------------------- */

export const MEDIA_ENVIRONMENTS = ['production', 'staging'] as const;
export const MediaEnvironmentSchema = z.enum(MEDIA_ENVIRONMENTS);
export type MediaEnvironment = z.infer<typeof MediaEnvironmentSchema>;

/**
 * The three media DNS names per environment (Codex 2 items 10-11).
 *
 * The two tables below are split by role for documentation only. Lookup consults BOTH
 * (`lookupHost`): a media name sitting in a control-plane slot is exactly the mispackaging this
 * guard exists to catch, so it must vote rather than abstain. `Readonly<Record<...>>` indexing
 * really is `MediaEnvironment | undefined` at runtime, and the type says so.
 */
export const MEDIA_HOSTNAMES: Readonly<Record<string, MediaEnvironment | undefined>> = {
  'stream-ingest.veyviz.com': 'production',
  'mqtt-ingest.veyviz.com': 'production',
  'turn.veyviz.com': 'production',
  'stream-ingest-staging.veyviz.com': 'staging',
  'mqtt-ingest-staging.veyviz.com': 'staging',
  'turn-staging.veyviz.com': 'staging',
};

/**
 * IP1/IP2 hosts (Codex 3.1). `hub.veyviz.com` is here alongside `app.veyviz.com` because this
 * repo's own authority documents disagree - the ADR says `app.veyviz.com` (line 145) while
 * AGENTS.md and context/PROJECT.md say `hub.veyviz.com`. Both are production browser names, and
 * omitting either turns a real production manifest into a refusal or, worse, lets it pass unvoted.
 */
export const CONTROL_PLANE_HOSTNAMES: Readonly<Record<string, MediaEnvironment | undefined>> = {
  'app.veyviz.com': 'production',
  'hub.veyviz.com': 'production',
  'hubingest.veyviz.com': 'production',
  'staging.veyviz.com': 'staging',
  'ingest-staging.veyviz.com': 'staging',
};

/**
 * Prototype-safe union lookup. A bare `table[host]` reaches `Object.prototype`, so `constructor`
 * and `__proto__` resolve truthy and walk straight past the fail-closed unknown-host rule.
 */
function lookupHost(hostname: string): MediaEnvironment | undefined {
  const own = Object.prototype.hasOwnProperty;
  if (own.call(MEDIA_HOSTNAMES, hostname)) return MEDIA_HOSTNAMES[hostname];
  if (own.call(CONTROL_PLANE_HOSTNAMES, hostname)) return CONTROL_PLANE_HOSTNAMES[hostname];
  return undefined;
}

/**
 * What the Codex 5.3 substring rule actually reads. Both the raw string AND its percent-decoded
 * form, concatenated, because one encoded character hides a whole hostname from a substring test.
 * Measured: `https://example.net/mqtt-ingest%2Eveyviz.com` inside a staging package resolved as
 * clean staging, while the identical URL with a literal dot was refused as mixed. WHATWG
 * normalises `%2E` in the AUTHORITY, so the encoded form was only invisible outside it - which is
 * precisely where this substring rule is the only thing looking.
 *
 * Concatenated rather than replaced: a malformed escape must not cost us the raw scan, and a
 * hostname split across an escape boundary still reads in one of the two copies.
 */
function percentDecodedHaystack(value: string): string {
  const raw = value.toLowerCase();
  if (!raw.includes('%')) return raw;
  try {
    const decoded = decodeURIComponent(raw);
    return decoded === raw ? raw : `${raw}\n${decoded}`;
  } catch {
    return raw;
  }
}

/** Every product DNS name, for the Codex 5.3 substring rule. */
const ALL_HOSTNAMES: readonly string[] = [
  ...Object.keys(MEDIA_HOSTNAMES),
  ...Object.keys(CONTROL_PLANE_HOSTNAMES),
];

type ParsedEndpoint = { scheme: string; hostname: string };

/** Only STUN/TURN have the RFC 7064/7065 opaque form; no other scheme here may use it. */
const OPAQUE_HOST_SCHEMES = new Set(['stun', 'stuns', 'turn', 'turns']);

/**
 * NO declared endpoint may carry a query string. This started life as an RFC 7064/7065
 * `?transport=` exception and the exception was wrong twice over: RFC 7064 gives `stun:` no query
 * component AT ALL (only RFC 7065's `turn:` defines `?transport=`), so the exception was accepting
 * malformed STUN URIs; and V3 declares no `turn:` field anywhere - `viewerIce.stunUrls` is
 * `stun`/`stuns` only - so the legitimate half of it was unreachable code pretending to be a rule.
 * If a `turn:` field is ever declared here, the RFC 7065 allowance comes back WITH its own test.
 *
 * `//user@host`, and the empty `//@host` that WHATWG reports as `username: ''`. The opaque form
 * (`stun:user@host:3478`) has no `//`, so its userinfo hides in what WHATWG calls the pathname.
 */
const AUTHORITY_USERINFO = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i;
const OPAQUE_USERINFO = /^[a-z][a-z0-9+.-]*:[^/?#]*@/i;

/**
 * A single trailing root dot names the same host on the wire, so `hubingest.veyviz.com.` must not
 * read as a different host from `hubingest.veyviz.com` - that gap is what lets a staging package
 * carry a production name past the guard. Two or more dots is malformed and fails closed.
 */
function normalizeHostname(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (lower.endsWith('..')) return null;
  const stripped = lower.endsWith('.') ? lower.slice(0, -1) : lower;
  return stripped || null;
}

/**
 * Hostname of an endpoint URI. Handles both authority forms (`rtsps://host:8555`) and the opaque
 * RFC 7064/7065 STUN/TURN form (`stun:host:3478?transport=udp`), which has no `//`.
 *
 * Returns null - which is a refusal for every declared endpoint field - when the URI carries a
 * credential-bearing part: userinfo, a fragment, or a query string. Nothing declared here has a
 * legitimate use for any of them, and the never-log list names the two credentials that would ride
 * there (RTSP publish ticket password, TURN password). Userinfo is additionally the shape that
 * reads as one host to WHATWG and possibly another to the connector's Go/Python parser, which is
 * not in this tree and cannot be checked from here.
 *
 * These three tests run against the RAW string, NOT the parsed components. WHATWG reports an EMPTY
 * STRING for the query of `host?`, the fragment of `host#` and the username of `//@host`, so a
 * truthiness test on `url.search` / `url.hash` / `url.username` passes all three and the value
 * round-trips verbatim. The delimiter is what is banned, not its payload.
 *
 * NOT covered, and deliberately so: a secret embedded in the PATH
 * (`rtsps://host:8555/publish/SECRET`). A path segment is indistinguishable from a legitimate one
 * from here, so this returns a host for it and the value round-trips. That limit is stated in the
 * module header rather than implied.
 */
export type EndpointRefusal = 'userinfo' | 'fragment' | 'query';

/**
 * WHY a URI is refused, so the caller can say it. `endpoint()` used to report every null from
 * `parseEndpointHost` as `expected a <scheme> endpoint`, which meant a `wss://` URL refused for
 * carrying a query string was reported as "expected a wss endpoint" - a cause the operator can
 * neither see nor act on, and the very class-2 shape this program forbids (the real failure
 * rendered as a different, wrong one). The reason names a CAUSE, never a value, so the never-log
 * rule in the module header still holds.
 */
export function describeEndpointRefusal(value: string): EndpointRefusal | null {
  const raw = value.trim();
  if (AUTHORITY_USERINFO.test(raw) || OPAQUE_USERINFO.test(raw)) return 'userinfo';
  if (raw.includes('#')) return 'fragment';
  if (raw.includes('?')) return 'query';
  return null;
}

const REFUSAL_MESSAGE: Readonly<Record<EndpointRefusal, string>> = {
  userinfo: 'a declared endpoint may not carry userinfo (`user:password@`)',
  fragment: 'a declared endpoint may not carry a fragment (`#`)',
  query: 'a declared endpoint may not carry a query string (`?`)',
};

/**
 * `legacy` relaxes the query and fragment bans, and ONLY those two. It exists for
 * `ConnectorManifestV2Schema`, whose shape is owned by the connector repository rather than this
 * file: V2 packages are already in the field, this module cannot see what they carry, and
 * refusing one is a total video outage for that tenant. Userinfo stays refused on both, because
 * that ban predates this contract. The credential guarantee in the module header is a V3
 * guarantee and says so.
 */
export function parseEndpointHost(
  value: string,
  { legacy = false }: { legacy?: boolean } = {},
): ParsedEndpoint | null {
  const raw = value.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const refusal = describeEndpointRefusal(raw);
  if (refusal === 'userinfo') return null;
  if (refusal && !legacy) return null;
  const scheme = url.protocol.replace(/:$/, '').toLowerCase();
  if (url.hostname) {
    const hostname = normalizeHostname(url.hostname);
    return hostname ? { scheme, hostname } : null;
  }
  // No authority. For https/wss/rtsps/mqtts that means there is no host, and reading one out of
  // an opaque path would be checking a position no client parses.
  if (!OPAQUE_HOST_SCHEMES.has(scheme)) return null;
  const opaque = url.pathname;
  const opaqueHost = opaque.startsWith('[')
    ? opaque.slice(0, opaque.indexOf(']') + 1) // `stun:[2001:db8::1]:3478`
    : opaque.split(':')[0];
  if (!opaqueHost) return null;
  const hostname = normalizeHostname(opaqueHost);
  return hostname ? { scheme, hostname } : null;
}

const endpoint = (allowedSchemes: readonly string[], { legacy = false } = {}) =>
  z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .superRefine((value, ctx) => {
      const refusal = describeEndpointRefusal(value);
      if (refusal === 'userinfo' || (refusal && !legacy)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: REFUSAL_MESSAGE[refusal] });
        return;
      }
      const parsed = parseEndpointHost(value, { legacy });
      if (parsed === null || !allowedSchemes.includes(parsed.scheme)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `expected a ${allowedSchemes.join(' or ')} endpoint`,
        });
      }
    });

const httpsEndpoint = endpoint(['https']);
const wssEndpoint = endpoint(['wss']);
const rtspsEndpoint = endpoint(['rtsps']);
const mqttsEndpoint = endpoint(['mqtts']);
const stunEndpoint = endpoint(['stun', 'stuns']);

/**
 * V2 only. Plaintext `mqtt://` exists here solely for tailnet-era packages, where the transport is
 * already a private WireGuard mesh. On a public host it is a downgrade of the device mTLS
 * boundary - `mqtt-ingest.veyviz.com` is the public mTLS broker on 8883 - so it is refused there.
 * V3 has no plaintext option at all.
 */
const mqttV2Endpoint = endpoint(['mqtts', 'mqtt'], { legacy: true }).refine(
  (value) => {
    const parsed = parseEndpointHost(value, { legacy: true });
    return parsed === null || parsed.scheme !== 'mqtt' || parsed.hostname.endsWith('.ts.net');
  },
  { message: 'plaintext mqtt:// is permitted only for a .ts.net tailnet host' },
);

/**
 * V2's own declared endpoints. Legacy, so a query string or fragment on a package that is already
 * installed in the field does not become a refusal. Measured before this split existed: a real
 * bootstrap URL of the documented shape plus `?tenant=kgf-studio` was ACCEPTED before the query
 * ban and refused after it - with the message `expected a https endpoint`, on a URL that is https.
 */
const legacyHttpsEndpoint = endpoint(['https'], { legacy: true });

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** `required`: this field must resolve to a known hostname or the package is refused. */
type EndpointRef = { url: string; path: string; required: boolean };

/**
 * A package carrying any V3 block is a V3 package, whatever `manifestVersion` says or omits.
 * Shape beats label everywhere it is consulted, so deleting one field cannot route a V3 package
 * to the passthrough V2 schema and skip every V3 guarantee on the way past.
 */
function isV3Shape(root: Record<string, unknown>): boolean {
  return (
    root.controlPlane !== undefined || root.cloudMedia !== undefined || root.viewerIce !== undefined
  );
}

/** Everything `ConnectorManifestV3Schema` declares. Anything else at the root is unread. */
const V3_DECLARED_ROOT_KEYS = new Set([
  'manifestVersion',
  'tenantId',
  'deviceId',
  'controlPlane',
  'cloudMedia',
  'viewerIce',
  'aiHd',
]);

/**
 * Bounds on the V2 walk. V2 is `.passthrough()` and the input is untrusted, so the walk must be
 * bounded - but a bound a legitimate package can reach is a hole in one direction and an outage in
 * the other, and this file has now been wrong in BOTH.
 *
 *  - 64 strings / depth 6 let a package through unvoted: measured, a staging package carrying a
 *    PRODUCTION MQTT broker was refused with 30 cameras and ACCEPTED with 31, because the 31st
 *    camera's URL pushed the broker past the cap and the walk stopped voting.
 *  - 4096 strings then refused a REAL package: the producer emits roughly three strings per mapped
 *    camera and caps nothing, so a 2000-camera site measured as "too large to verify". A refusal
 *    there is a total video outage for that tenant, because TURN is the only public media path.
 *
 *  - a 2048-char-per-string bound then refused a real package a THIRD way: an enrollment package
 *    carries `caCertificatePem`, measured at 1174-1200 chars for a 2048-bit CA, 1880 for
 *    4096-bit and 2348 for a root+intermediate chain. That bound is gone entirely - see
 *    `walkStrings`.
 *
 * 65536 is a denial-of-service bound, not a business one: the object has already been parsed by
 * the time it arrives, and the walk is linear, so this only stops a pathological input from
 * turning into 11 substring scans per string forever. It is 8192 cameras at eight strings each,
 * which no site in this product approaches. Hitting either of these is a refusal, never an
 * abstention.
 */
const MAX_WALKED_STRINGS = 65536;
const MAX_WALK_DEPTH = 32;

/**
 * `truncated` is the whole point of this type. A walk that stopped early has NOT seen the package,
 * and "I did not look" must never be reported as "there is nothing there" - that is exactly the
 * failure-as-successful-empty-result class this program hunts by name. The caller turns it into a
 * refusal.
 */
type WalkState = { refs: EndpointRef[]; truncated: boolean };

function walkStrings(value: unknown, path: string, state: WalkState, depth: number): void {
  if (state.refs.length >= MAX_WALKED_STRINGS || depth > MAX_WALK_DEPTH) {
    state.truncated = true;
    return;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return;
    // NO LENGTH BOUND HERE, deliberately, and it has been wrong in both directions. Skipping a
    // long string hid whatever hostname it carried; refusing on one turned a legitimate package
    // away. Measured: `BootstrapPackageResponse.caCertificatePem` is 1174-1200 chars for a
    // 2048-bit CA, 1880 for 4096-bit, and 2348 for a root+intermediate chain - an ordinary
    // operator choice - so a 2048-char bound refuses every enrollment package for that tenant.
    // Pushing it as an ordinary abstaining ref is strictly more fail-closed than either: `new
    // URL()` throws on a PEM so it never votes as an endpoint, but it still reaches the
    // ALL_HOSTNAMES substring scan, which is what actually decides V2 mixing and works fine on
    // a long string.
    state.refs.push({ url: trimmed, path, required: false });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkStrings(item, `${path}[${index}]`, state, depth + 1));
    return;
  }
  // A function's content is inside a closure. `{ toJSON: () => '<production broker>' }` is a plain
  // object whose only property is one, and it measured as clean staging until this line existed.
  if (typeof value === 'function') {
    state.truncated = true;
    return;
  }
  if (typeof value !== 'object' || value === null) return;

  // A value this walk cannot ENUMERATE is a value it has not read, and the difference between
  // "there is nothing in here" and "I cannot see into this" is the whole point of `truncated`.
  // Measured, every one of these hid a PRODUCTION endpoint inside a staging package and returned
  // `{ ok: true, environment: 'staging' }`: a Map, a Set, a URL object, a boxed String, a class
  // instance with a non-enumerable field, and an object whose only content is behind `toJSON`.
  // `Object.entries` sees none of them. JSON-parsed input never produces one, which is exactly
  // why this was invisible - and `resolveMediaEnvironment` is exported and takes `unknown`.
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    state.truncated = true;
    return;
  }
  const record = value as Record<string, unknown>;
  // `getOwnPropertyNames`, not `Object.entries`: a NON-ENUMERABLE property on an otherwise plain
  // object is still a property, and still holds whatever hostname somebody put in it.
  for (const key of Object.getOwnPropertyNames(record)) {
    walkStrings(record[key], path ? `${path}.${key}` : key, state, depth + 1);
  }
}

/**
 * V3: the eight declared endpoint fields, every one of which must resolve to a known host. V3 is
 * `.strict()` and its hostnames are the fixed product DNS names, so "not in the table" is a
 * mispackaged bundle, not a per-deployment address - including for the control plane, which is
 * device enrolment, certificate rotation, signalling and the TURN credential source.
 *
 * V2: a recursive walk of every string, all abstaining. Two reasons it is a walk and not a field
 * list. The V2 shape is modelled here, not owned here, so any hand-written field list is
 * guaranteed to be incomplete - and an unmodelled `rtspPublishUrl` at the top level of a staging
 * package was invisible to the mixing check while shipping to production. And abstention has to
 * stay for V2 specifically: today's V2 packages point MQTT at a tailnet name, which is legitimate
 * and predates the media DNS contract.
 */
function collectEndpoints(root: Record<string, unknown>): WalkState {
  const state: WalkState = { refs: [], truncated: false };
  if (!isV3Shape(root)) {
    walkStrings(root, '', state, 0);
    return state;
  }
  const push = (value: unknown, path: string) => {
    if (typeof value === 'string' && value.trim()) {
      state.refs.push({ url: value.trim(), path, required: true });
    }
  };

  const controlPlane = asRecord(root.controlPlane);
  if (controlPlane) {
    push(controlPlane.bootstrapUrl, 'controlPlane.bootstrapUrl');
    push(controlPlane.publishTicketUrl, 'controlPlane.publishTicketUrl');
    push(controlPlane.rotateCertificateUrl, 'controlPlane.rotateCertificateUrl');
    push(controlPlane.signalingUrl, 'controlPlane.signalingUrl');
  }
  const cloudMedia = asRecord(root.cloudMedia);
  if (cloudMedia) {
    push(cloudMedia.rtspPublishUrl, 'cloudMedia.rtspPublishUrl');
    push(cloudMedia.mqttUrl, 'cloudMedia.mqttUrl');
  }
  const viewerIce = asRecord(root.viewerIce);
  if (viewerIce) {
    if (Array.isArray(viewerIce.stunUrls)) {
      viewerIce.stunUrls.forEach((stunUrl, index) => push(stunUrl, `viewerIce.stunUrls[${index}]`));
    }
    push(viewerIce.turnCredentialEndpoint, 'viewerIce.turnCredentialEndpoint');
  }

  // A V3-SHAPED package can still carry root keys nobody declared, and until this loop existed
  // they were never read and never voted. `resolveMediaEnvironment` is exported from the barrel
  // and runs on RAW input, before `.strict()` has had a chance to refuse an unknown key - so
  // `.strict()` is not standing guard here. Measured against the built module:
  //
  //   { manifestVersion: 2, cloudMedia: { mqttUrl: <STAGING broker> },
  //     mqttUri: <PRODUCTION broker>, rtspPublishUrl: <PRODUCTION ingest> }
  //     -> { ok: true, environment: 'staging' }
  //
  // A staging package publishing to production, waved through at any size, with no padding and
  // no relation to the walk bounds. Reading the extra keys makes them vote instead.
  for (const [key, value] of Object.entries(root)) {
    if (V3_DECLARED_ROOT_KEYS.has(key)) continue;
    walkStrings(value, key, state, 1);
  }
  return state;
}

export type MediaEnvironmentResolution =
  | { ok: true; environment: MediaEnvironment | null }
  | { ok: false; reason: string };

/**
 * Derives the environment from the hostnames the package actually carries. There is deliberately
 * no caller-asserted environment argument: an asserted label is exactly what is wrong in a
 * mispackaged bundle.
 */
export function resolveMediaEnvironment(candidate: unknown): MediaEnvironmentResolution {
  const root = asRecord(candidate);
  if (!root) return { ok: false, reason: 'manifest is not an object' };
  const { refs, truncated } = collectEndpoints(root);
  // Refuse rather than report a verdict derived from a partial read. Reached only by a package
  // larger or deeper than anything the connector emits, so a real one never sees this.
  if (truncated) {
    return {
      ok: false,
      reason:
        'manifest could not be fully read: too large, too deeply nested, or carrying a value this' +
        ' contract cannot enumerate',
    };
  }
  if (refs.length === 0) return { ok: false, reason: 'no endpoints found in manifest' };

  // A deduplicating array rather than a Set: `libs/mobile-runtime` typechecks this file at a TS
  // target below ES2015, where spreading a Set is `TS2802` and fails `libs:typecheck` - which is
  // the first link of `architecture:guardrails`, so it took the whole umbrella gate down. There
  // are exactly two possible values, so `includes` costs nothing.
  const found: MediaEnvironment[] = [];
  const note = (environment: MediaEnvironment) => {
    if (!found.includes(environment)) found.push(environment);
  };

  for (const ref of refs) {
    const parsed = parseEndpointHost(ref.url);
    if (!parsed) {
      if (ref.required) return { ok: false, reason: `unparsable endpoint at ${ref.path}` };
    } else {
      const environment = lookupHost(parsed.hostname);
      if (environment) {
        note(environment);
      } else if (ref.required) {
        return { ok: false, reason: `unrecognized hostname at ${ref.path}: ${parsed.hostname}` };
      }
    }
    // Codex 5.3 is a SUBSTRING rule - "a production package must never contain a staging DNS
    // name" - so implement the substring rule. The authority is not the only place a hostname
    // hides: a path, query, fragment or userinfo carries one too, and the connector's parser is
    // not in this tree, so nothing here can promise it takes the same host out of the string.
    const haystack = percentDecodedHaystack(ref.url);
    for (const host of ALL_HOSTNAMES) {
      if (!haystack.includes(host)) continue;
      const environment = lookupHost(host);
      if (environment) note(environment);
    }
  }

  if (found.length > 1) {
    return {
      ok: false,
      reason: `mixed environments: ${found.slice().sort().join(' + ')}`,
    };
  }
  return { ok: true, environment: found.length === 1 ? found[0] : null };
}

/* -------------------------------------------------------------------------- */
/* Connector manifest V3 (Codex 5.3).                                         */
/* -------------------------------------------------------------------------- */

const identifier = z.string().trim().min(1).max(160);

/**
 * A Tailscale MagicDNS suffix, never a URL. Constrained to `.ts.net` because this field decides
 * where HD frames are sent for AI: an unconstrained string here is a video exfiltration path, and
 * `collectEndpoints` cannot vote on it (it carries no scheme, so it is not an endpoint). Both the
 * ADR and deploy/config/environments/veyviz-staging.json use `tail4507f4.ts.net`. If the owner
 * ever moves to a custom Tailscale tailnet name, this regex is the one line that changes.
 */
const tailnetDomain = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/i, {
    message: 'aiHd.tailnetDomain must be a .ts.net tailnet domain',
  });

export const ConnectorManifestV3Schema = z
  .object({
    manifestVersion: z.literal(3),
    tenantId: identifier,
    deviceId: identifier,
    controlPlane: z
      .object({
        bootstrapUrl: httpsEndpoint,
        publishTicketUrl: httpsEndpoint,
        rotateCertificateUrl: httpsEndpoint,
        signalingUrl: wssEndpoint,
      })
      .strict(),
    cloudMedia: z
      .object({
        rtspPublishUrl: rtspsEndpoint,
        mqttUrl: mqttsEndpoint,
      })
      .strict(),
    viewerIce: z
      .object({
        stunUrls: z.array(stunEndpoint).min(1).max(8),
        turnCredentialEndpoint: httpsEndpoint,
      })
      .strict(),
    aiHd: z
      .object({
        delivery: AiHdDeliverySchema,
        tailnetDomain: tailnetDomain.optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    if ((manifest.aiHd.delivery as string) === 'direct-tailnet' && !manifest.aiHd.tailnetDomain) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['aiHd', 'tailnetDomain'],
        message: 'aiHd.delivery=direct-tailnet requires aiHd.tailnetDomain',
      });
    }
    const resolved = resolveMediaEnvironment(manifest);
    if (!resolved.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: resolved.reason });
      return;
    }
    if (resolved.environment === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'no recognized media hostname in manifest',
      });
    }
  });

export type ConnectorManifestV3 = z.infer<typeof ConnectorManifestV3Schema>;
/** Producer-side shape: `z.input` drops the `AiHdDelivery` brand so a literal can be written. */
export type ConnectorManifestV3Input = z.input<typeof ConnectorManifestV3Schema>;

/* -------------------------------------------------------------------------- */
/* Connector manifest V2 and the bounded migration window (Codex 5.3).        */
/* -------------------------------------------------------------------------- */

/**
 * V2 as the hub emits it today: flat, and in the field usually unversioned, so `manifestVersion`
 * is optional here. `.passthrough()` because the connector repository is not in this tree and
 * does not own its schema here - this models acceptance, not authority.
 */
export const ConnectorManifestV2Schema = z
  .object({
    manifestVersion: z.literal(2).optional(),
    tenantId: identifier,
    deviceId: identifier,
    bootstrapEndpoint: legacyHttpsEndpoint.optional(),
    publishTicketEndpoint: legacyHttpsEndpoint.optional(),
    rotateCertEndpoint: legacyHttpsEndpoint.optional(),
    mqttEndpoint: mqttV2Endpoint.optional(),
    mqttUri: mqttV2Endpoint.optional(),
  })
  .passthrough();

export type ConnectorManifestV2 = z.infer<typeof ConnectorManifestV2Schema>;

/**
 * The migration window is data, not a comment: `acceptConnectorManifest` refuses V2 after the
 * deadline. The date is a placeholder pending the owner - 90 days from the 2026-08-07 proposal.
 */
export const CONNECTOR_MANIFEST_MIGRATION = {
  currentVersion: 3,
  acceptedVersions: [2, 3],
  v2AcceptedUntil: '2026-11-05T00:00:00.000Z',
} as const;

export type ConnectorManifestAcceptance =
  | { ok: true; version: 3; manifest: ConnectorManifestV3 }
  | { ok: true; version: 2; manifest: ConnectorManifestV2; v2AcceptedUntil: string }
  | { ok: false; reason: string };

/**
 * Single entry point for reading a connector package of either version.
 *
 * The version is taken from the SHAPE first and the label second. An absent `manifestVersion` on
 * a flat package still reads as V2, because that is what shipped packages look like - but a
 * package carrying `controlPlane`, `cloudMedia` or `viewerIce` is validated as V3 even if it says
 * 2 or says nothing. Trusting the label meant deleting one field downgraded a V3 package to the
 * `.passthrough()` V2 schema, which requires only `tenantId` and `deviceId`: every V3 guarantee
 * became opt-in for whoever wrote the file, and the caller was handed `version: 2`.
 */
export function acceptConnectorManifest(
  candidate: unknown,
  nowIso: string = new Date().toISOString(),
): ConnectorManifestAcceptance {
  const root = asRecord(candidate);
  if (!root) return { ok: false, reason: 'manifest is not an object' };

  const rawVersion = root.manifestVersion;
  const labelled: number | undefined =
    rawVersion === undefined ? undefined : typeof rawVersion === 'number' ? rawVersion : Number.NaN;
  if (labelled !== undefined && labelled !== 2 && labelled !== 3) {
    return { ok: false, reason: `unsupported manifestVersion: ${String(rawVersion)}` };
  }
  const declared: 2 | 3 = isV3Shape(root) || labelled === 3 ? 3 : 2;

  if (declared === 3) {
    const parsed = ConnectorManifestV3Schema.safeParse(candidate);
    return parsed.success
      ? { ok: true, version: 3, manifest: parsed.data }
      : { ok: false, reason: parsed.error.issues.map((issue) => issue.message).join('; ') };
  }

  const now = Date.parse(nowIso);
  const deadline = Date.parse(CONNECTOR_MANIFEST_MIGRATION.v2AcceptedUntil);
  if (Number.isNaN(now)) return { ok: false, reason: `unparsable timestamp: ${nowIso}` };
  if (now >= deadline) {
    return {
      ok: false,
      reason: `V2 migration window closed on ${CONNECTOR_MANIFEST_MIGRATION.v2AcceptedUntil}`,
    };
  }

  const parsed = ConnectorManifestV2Schema.safeParse(candidate);
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.issues.map((issue) => issue.message).join('; ') };
  }
  // V2 predates the media DNS contract, so a V2 package may carry no recognized media host at
  // all. What it may never do is carry both environments at once.
  const resolved = resolveMediaEnvironment(candidate);
  if (!resolved.ok) return { ok: false, reason: resolved.reason };

  return {
    ok: true,
    version: 2,
    manifest: parsed.data,
    v2AcceptedUntil: CONNECTOR_MANIFEST_MIGRATION.v2AcceptedUntil,
  };
}
