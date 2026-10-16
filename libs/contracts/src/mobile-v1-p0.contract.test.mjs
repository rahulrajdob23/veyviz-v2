import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MobileAvailabilitySchema,
  MobileAlertEvidenceStateSchema,
  MobileCameraDetailSchema,
  MobileDashboardResponseSchema,
  MobileAlertDetailSchema,
  MobileDeliveryStateSchema,
  MobileIdentitySchema,
  MobileLiveTargetSchema,
  MobileRecordingDetailSchema,
  MobileRecordingRelationshipSchema,
  MobileAnalyticsResponseSchema,
  MobileLiveSessionRequestSchema,
  MobileLiveSessionSelectionFieldsSchema,
  MobileViewerCapabilitiesSchema,
} from '../dist/mobile-v1-p0.js';
import { VIEWER_MEDIA_ROUTES, VIEWER_VIDEO_CODECS } from '../dist/media-endpoints-v3.js';
import { MobileV1ListQuerySchema } from '../dist/mobile-v1.js';
const at = '2026-07-20T10:00:00.000Z';
const freshness = (completeness, reasonCode) => ({
  generatedAt: at,
  completeness,
  ...(reasonCode ? { reasonCode } : {}),
});
const identity = { resourceId: 'cam-resource-1', cameraId: 'cam-01', siteId: 'site-1' };
const location = { cameraName: 'Front gate', siteName: 'KGF' };
const capabilities = {
  live: true,
  qualitySelection: true,
  snapshot: false,
  recordings: true,
  audio: false,
  diagnostics: false,
  reboot: false,
};
const state = {
  registrationStatus: 'registered',
  agentConnection: 'online',
  sourceAvailability: 'available',
  currentPlayback: 'playing',
  healthAvailability: 'available',
  storageHealth: 'healthy',
};
const camera = {
  identity,
  location,
  state,
  capabilities,
  freshness: freshness('complete'),
  recentAlertIds: [],
};
const section = (availability, completeness, reasonCode) => ({
  availability,
  completeness,
  returned: 0,
  displayed: 0,
  freshness: freshness(completeness, reasonCode),
});

test('complete P0 fixtures preserve canonical identity and human labels', () => {
  assert.equal(MobileCameraDetailSchema.parse(camera).identity.resourceId, 'cam-resource-1');
  const dashboard = {
    contractVersion: 'mobile.v1.p0',
    generatedAt: at,
    scope: { tenantId: 'kgf-studio', siteId: 'site-1' },
    cameras: { ...section('available', 'complete'), total: 1, returned: 1, displayed: 1 },
    alerts: { ...section('empty', 'complete'), total: 0 },
    recordings: { ...section('available', 'complete'), total: 3 },
  };
  assert.equal(MobileDashboardResponseSchema.parse(dashboard).alerts.availability, 'empty');
});

test('live target requires canonical, camera, and agent identities without fabrication', () => {
  const liveTarget = {
    identity: {
      resourceId: 'pukalakkatt-builders-edappally-stairs-cam-01',
      cameraId: 'cam-01',
      agentId: 'pukalakkatt-builders-edappally-stairs',
      siteId: 'pukalakkatt-builders-edappally',
      floorId: 'pukalakkatt-builders-edappally-stairs',
    },
    location,
    sourceStatus: 'online',
    availability: 'available',
    capabilities,
    freshness: freshness('complete'),
  };

  const parsed = MobileLiveTargetSchema.parse(liveTarget);
  assert.equal(parsed.identity.resourceId, liveTarget.identity.resourceId);
  assert.equal(parsed.identity.cameraId, 'cam-01');
  assert.equal(parsed.identity.agentId, 'pukalakkatt-builders-edappally-stairs');

  assert.throws(() =>
    MobileLiveTargetSchema.parse({
      ...liveTarget,
      identity: { ...liveTarget.identity, cameraId: undefined },
    }),
  );
  assert.throws(() =>
    MobileLiveTargetSchema.parse({
      ...liveTarget,
      identity: { ...liveTarget.identity, agentId: undefined },
    }),
  );
  assert.equal(
    MobileLiveTargetSchema.parse({
      ...liveTarget,
      identity: { ...liveTarget.identity, cameraId: liveTarget.identity.resourceId },
    }).identity.cameraId,
    liveTarget.identity.resourceId,
  );
});

test('live frame receipt is optional canonical UTC data independent of status and response freshness', () => {
  const target = {
    identity: { resourceId: 'canonical-1', cameraId: 'cam-1', agentId: 'agent-1' },
    location, sourceStatus: 'offline', availability: 'unavailable', capabilities,
    freshness: freshness('complete'),
  };
  assert.equal('lastFrameAt' in MobileLiveTargetSchema.parse(target), false);
  const lastFrameAt = '2026-07-19T10:00:00.123Z';
  const parsed = MobileLiveTargetSchema.parse({ ...target, lastFrameAt });
  assert.equal(parsed.lastFrameAt, lastFrameAt);
  assert.equal(parsed.freshness.generatedAt, at);
  assert.equal(parsed.identity.resourceId, 'canonical-1');
  for (const value of [null, 123, '', 'invalid', '2026-02-30T10:00:00.000Z',
    '2026-07-19T10:00:00Z', '2026-07-19T10:00:00.123+00:00']) {
    assert.equal(MobileLiveTargetSchema.safeParse({ ...target, lastFrameAt: value }).success, false);
  }
  assert.equal(MobileLiveTargetSchema.safeParse({ ...target, unrecognizedField: at }).success, false);
});

test('partial, empty, denied, and unavailable remain distinct', () => {
  for (const value of ['partial', 'empty', 'denied', 'unavailable'])
    assert.equal(MobileAvailabilitySchema.parse(value), value);
  const analytics = {
    contractVersion: 'mobile.v1.p0',
    scope: { tenantId: 'kgf-studio' },
    freshness: freshness('partial', 'owner_timeout'),
    sections: {
      overview: {
        availability: 'partial',
        completeness: 'partial',
        metrics: [],
        reasonCode: 'owner_timeout',
      },
      alerts: {
        availability: 'unavailable',
        completeness: 'unavailable',
        metrics: [],
        reasonCode: 'owner_unavailable',
      },
      cameras: {
        availability: 'empty',
        completeness: 'complete',
        metrics: [],
      },
      occupancy: {
        availability: 'unavailable',
        completeness: 'unavailable',
        metrics: [],
        reasonCode: 'capability_disabled',
      },
      lpr: {
        availability: 'denied',
        completeness: 'unavailable',
        metrics: [],
        reasonCode: 'permission_denied',
      },
    },
  };
  assert.equal(
    MobileAnalyticsResponseSchema.parse(analytics).sections.overview.completeness,
    'partial',
  );
  assert.throws(() =>
    MobileAnalyticsResponseSchema.parse({
      ...analytics,
      sections: { ...analytics.sections, watchlist: analytics.sections.overview },
    }),
  );
});

test('alert and recording media accept only private Mobile proxy paths', () => {
  const alert = {
    alertId: 'alert-1',
    camera: identity,
    location,
    title: 'Person detected',
    severity: 'high',
    status: 'open',
    category: 'person',
    occurredAt: at,
    evidence: {
      state: 'available',
      availability: 'available',
      hasStill: true,
      hasClip: false,
      previewPath: '/api/mobile/v1/alerts/alert-1/preview',
    },
  };
  assert.equal(MobileAlertDetailSchema.parse(alert).evidence.hasStill, true);
  assert.throws(() =>
    MobileAlertDetailSchema.parse({
      ...alert,
      evidence: { ...alert.evidence, previewPath: 'https://storage.example/object' },
    }),
  );
  // "Private Mobile proxy path" is a claim about the RESOLVED url, which is what the client acts
  // on. A raw startsWith() check passes every one of these and lands on another API.
  for (const escape of [
    '/api/mobile/v1/../../../api/platform/tenants',
    '/api/mobile/v1/..%2f..%2fadmin',
    '/api/mobile/v1/..\\..\\admin',
    '//storage.example/api/mobile/v1/alerts/alert-1/preview',
    '/api/platform/tenants',
    // Resolution alone lets these two through — they land on the resolver's own sentinel origin.
    // Only the raw single-slash-absolute check refuses them.
    'https://mobile-proxy.invalid/api/mobile/v1/alerts/alert-1/preview',
    'https:/api/mobile/v1/alerts/alert-1/preview',
  ])
    assert.equal(
      MobileAlertDetailSchema.safeParse({
        ...alert,
        evidence: { ...alert.evidence, previewPath: escape },
      }).success,
      false,
      `previewPath must refuse ${escape}`,
    );
  const recording = {
    recordingId: 'rec-1',
    camera: identity,
    location,
    startedAt: at,
    availability: 'available',
    freshness: freshness('complete'),
    clipPath: '/api/mobile/v1/recordings/rec-1/clip',
    relationship: { cameraResourceId: 'cam-resource-1', alertId: 'alert-1', relation: 'direct' },
  };
  assert.equal(MobileRecordingDetailSchema.parse(recording).relationship.relation, 'direct');
  // Recording clip and thumbnail carry the same guard, not a looser copy of it.
  for (const field of ['clipPath', 'thumbnailPath'])
    assert.equal(
      MobileRecordingDetailSchema.safeParse({
        ...recording,
        [field]: '/api/mobile/v1/../../../api/platform/tenants',
      }).success,
      false,
      `${field} must refuse a path that resolves out of the proxy prefix`,
    );
});
test('unknown camera state stays unknown without firmware or diagnostics changing playback', () => {
  const parsed = MobileCameraDetailSchema.parse({
    ...camera,
    state: {
      registrationStatus: 'unknown',
      agentConnection: 'unknown',
      sourceAvailability: 'unknown',
      currentPlayback: 'idle',
      healthAvailability: 'unavailable',
      storageHealth: 'unknown',
    },
  });
  assert.equal(parsed.state.agentConnection, 'unknown');
  assert.equal(parsed.state.currentPlayback, 'idle');
  assert.equal(parsed.state.firmwareVersion, undefined);
});

test('dashboard distinguishes authoritative zero from a partial unknown total', () => {
  const completeZero = {
    contractVersion: 'mobile.v1.p0',
    generatedAt: at,
    scope: { tenantId: 'kgf-studio' },
    cameras: { ...section('empty', 'complete'), total: 0 },
    alerts: { ...section('empty', 'complete'), total: 0 },
    recordings: { ...section('empty', 'complete'), total: 0 },
  };
  assert.equal(MobileDashboardResponseSchema.parse(completeZero).cameras.total, 0);
  const partial = {
    ...completeZero,
    cameras: section('partial', 'partial', 'owner_page_incomplete'),
  };
  assert.equal(MobileDashboardResponseSchema.parse(partial).cameras.total, undefined);
  assert.throws(() =>
    MobileDashboardResponseSchema.parse({ ...completeZero, cameras: section('empty', 'complete') }),
  );
});

test('identity, evidence, relationship, and delivery truth enums are strict', () => {
  assert.deepEqual(MobileIdentitySchema.parse({ resourceId: 'cam-1', cameraId: 'cam-1' }), {
    resourceId: 'cam-1',
    cameraId: 'cam-1',
  });
  assert.equal(MobileAlertEvidenceStateSchema.parse('processing'), 'processing');
  assert.equal(
    MobileRecordingRelationshipSchema.parse({ cameraResourceId: 'cam-r', relation: 'none' })
      .relation,
    'none',
  );
  assert.equal(MobileDeliveryStateSchema.parse('test_only'), 'test_only');
  assert.throws(() => MobileDeliveryStateSchema.parse('sent'));
});

test('strict schemas reject unknown fields, invalid counters, and missing tenant', () => {
  assert.throws(() => MobileCameraDetailSchema.parse({ ...camera, rawRtspUrl: 'rtsp://private' }));
  const invalid = {
    contractVersion: 'mobile.v1.p0',
    generatedAt: at,
    scope: { tenantId: 'kgf-studio' },
    cameras: { ...section('available', 'complete'), total: 1, returned: 1, displayed: 2 },
    alerts: section('empty', 'complete'),
    recordings: section('unavailable', 'unavailable', 'owner_unavailable'),
  };
  assert.throws(() => MobileDashboardResponseSchema.parse(invalid));
  assert.throws(() => MobileDashboardResponseSchema.parse({ ...invalid, scope: {} }));
});

test('the list query accepts an optional device timezone', () => {
  assert.equal(
    MobileV1ListQuerySchema.parse({ siteId: 'site-a', timezone: 'Asia/Kolkata' }).timezone,
    'Asia/Kolkata',
  );
  assert.equal(MobileV1ListQuerySchema.parse({ siteId: 'site-a' }).timezone, undefined);
});

test('the list query rejects a timezone long enough to be a payload', () => {
  assert.throws(() =>
    MobileV1ListQuerySchema.parse({ siteId: 'site-a', timezone: 'x'.repeat(65) }),
  );
});

const viewerCapabilities = {
  transport: 'webrtc',
  videoCodecs: ['h265', 'h264'],
  adaptiveDecoderFallback: true,
  hardwareVideoCodecs: ['h265', 'h264'],
  softwareVideoCodecs: ['h264'],
};

test('a live session request without viewer capabilities still parses — every phone in the field', () => {
  const parsed = MobileLiveSessionRequestSchema.parse({ cameraId: 'cam-01' });
  assert.equal(parsed.playbackCapabilities, undefined);
  assert.equal(parsed.quality, undefined);
  // Absent is not a rejection and not an empty object: the server reads it as H.264-only with no
  // adaptive fallback, which is exactly what the installed base gets today.
  assert.deepEqual(parsed, { cameraId: 'cam-01' });
  assert.equal(
    MobileLiveSessionRequestSchema.parse({ cameraId: 'cam-01', quality: 'sd' })
      .playbackCapabilities,
    undefined,
  );
});

test('the viewer capability payload round-trips unchanged, optional halves included', () => {
  assert.deepEqual(MobileViewerCapabilitiesSchema.parse(viewerCapabilities), viewerCapabilities);
  assert.deepEqual(
    MobileLiveSessionRequestSchema.parse({
      cameraId: 'cam-01',
      agentId: 'kgf-studio-floor-1',
      playbackCapabilities: viewerCapabilities,
    }).playbackCapabilities,
    viewerCapabilities,
  );
  // The two decode-dimension fields the gateway already accepts survive too, so a contract-clean
  // client cannot be rejected for sending what the running server parses.
  const withLimits = { ...viewerCapabilities, maxDecodeWidth: 1920, maxDecodeHeight: 1080 };
  assert.deepEqual(MobileViewerCapabilitiesSchema.parse(withLimits), withLimits);
  // Only the two required members are load-bearing; the rest may be omitted.
  assert.deepEqual(
    MobileViewerCapabilitiesSchema.parse({
      transport: 'webrtc',
      videoCodecs: ['h264'],
      adaptiveDecoderFallback: false,
    }).hardwareVideoCodecs,
    undefined,
  );
});

test('the request schema mirrors the gateway DTO field for field, at every boundary', () => {
  // Guards the docblock's load-bearing promise. Without these, deleting resourceId or surfaceId
  // from the schema, or narrowing any max(), leaves the suite green while a contract-clean client
  // silently refuses a body the endpoint takes.
  const full = {
    cameraId: 'c'.repeat(255),
    agentId: 'a'.repeat(160),
    resourceId: 'r'.repeat(255),
    surfaceId: 's'.repeat(160),
    quality: 'auto',
    playbackCapabilities: { ...viewerCapabilities, maxDecodeWidth: 16384, maxDecodeHeight: 16384 },
  };
  assert.deepEqual(MobileLiveSessionRequestSchema.parse(full), full);
  for (const [field, tooLong] of [
    ['cameraId', 256],
    ['agentId', 161],
    ['resourceId', 256],
    ['surfaceId', 161],
  ]) {
    assert.equal(
      MobileLiveSessionRequestSchema.safeParse({ ...full, [field]: 'x'.repeat(tooLong - 1) })
        .success,
      true,
      `${field} must accept ${tooLong - 1} characters`,
    );
    assert.equal(
      MobileLiveSessionRequestSchema.safeParse({ ...full, [field]: 'x'.repeat(tooLong) }).success,
      false,
      `${field} must refuse ${tooLong} characters`,
    );
    assert.equal(
      MobileLiveSessionRequestSchema.safeParse({ ...full, [field]: '   ' }).success,
      false,
      `${field} must refuse whitespace only`,
    );
  }
  assert.equal(
    MobileViewerCapabilitiesSchema.safeParse({ ...viewerCapabilities, maxDecodeWidth: 16385 })
      .success,
    false,
  );
});

test('the codec vocabulary stays the gateway superset, minus the lists that 400 on every camera', () => {
  // Shrinking VIEWER_VIDEO_CODECS to the two Pack 0 names would make a real Chromium viewer
  // advertising VP9 fail its own client-side check against a body the gateway accepts.
  assert.deepEqual([...VIEWER_VIDEO_CODECS], ['h265', 'h264', 'vp9', 'vp8', 'av1']);
  assert.deepEqual(
    MobileViewerCapabilitiesSchema.parse({
      transport: 'webrtc',
      videoCodecs: ['h264', 'vp9', 'vp8', 'av1'],
      adaptiveDecoderFallback: false,
    }).videoCodecs,
    ['h264', 'vp9', 'vp8', 'av1'],
  );
  // Neither h264 nor h265 is "no compatible mobile video codec is available" on EVERY camera, so
  // the refine moves that 400 forward to the validator. It is the only camera-independent case.
  //
  // The payload is written out bare rather than spread from `viewerCapabilities` ON PURPOSE. The
  // spread carries `hardwareVideoCodecs: ['h265','h264']`, which the BASE schema's subset rule
  // rejects on its own — so the spread form stayed green with the mobile refine deleted from the
  // built module, proving nothing. This form fails the moment the refine goes.
  for (const videoCodecs of [['vp9'], ['av1', 'vp8'], ['vp9', 'vp8', 'av1']])
    assert.equal(
      MobileViewerCapabilitiesSchema.safeParse({
        transport: 'webrtc',
        videoCodecs,
        adaptiveDecoderFallback: false,
      }).success,
      false,
      `${videoCodecs.join('+')} can never be served and must not reach the wire`,
    );
  // h265-only is camera-dependent — legal against an h265 source — so the contract must NOT
  // refuse it. Only the docblock can warn about it.
  assert.equal(
    MobileViewerCapabilitiesSchema.safeParse({
      transport: 'webrtc',
      videoCodecs: ['h265'],
      adaptiveDecoderFallback: true,
      hardwareVideoCodecs: ['h265'],
    }).success,
    true,
  );
});

test('an unknown codec is rejected outright, never silently dropped', () => {
  for (const bad of [
    { ...viewerCapabilities, videoCodecs: ['h266'] },
    { ...viewerCapabilities, videoCodecs: ['h264', 'h266'] },
    { ...viewerCapabilities, hardwareVideoCodecs: ['h266'] },
    { ...viewerCapabilities, softwareVideoCodecs: ['av2'] },
    { ...viewerCapabilities, videoCodecs: [] },
    { ...viewerCapabilities, transport: 'whep' },
    { ...viewerCapabilities, hevc: true },
  ])
    assert.equal(MobileViewerCapabilitiesSchema.safeParse(bad).success, false);
  // Proving "rejected, not dropped": the good sibling codec does not come back on its own.
  assert.throws(() =>
    MobileLiveSessionRequestSchema.parse({
      cameraId: 'cam-01',
      playbackCapabilities: { ...viewerCapabilities, videoCodecs: ['h264', 'h266'] },
    }),
  );
  assert.throws(() => MobileLiveSessionRequestSchema.parse({ cameraId: 'cam-01', quality: 'hd' }));
});

test('the selection block reports route, codec, and fallback, and absent members stay absent', () => {
  const selection = {
    variant: 'sd',
    codec: 'h265',
    selectionReason: 'direct_source_codec',
    decoderFallback: 'hardware_then_software',
    route: 'direct-srflx',
  };
  assert.deepEqual(MobileLiveSessionSelectionFieldsSchema.parse(selection), selection);
  const silent = MobileLiveSessionSelectionFieldsSchema.parse({});
  assert.equal(silent.codec, undefined);
  assert.equal(silent.route, undefined);
  assert.equal(silent.decoderFallback, undefined);
  assert.deepEqual(
    MobileLiveSessionSelectionFieldsSchema.parse({ variant: 'sd_h264', codec: 'unknown' }),
    { variant: 'sd_h264', codec: 'unknown' },
  );
  // Every route the shared media vocabulary defines is carryable here — no mobile-only subset.
  for (const value of VIEWER_MEDIA_ROUTES)
    assert.equal(MobileLiveSessionSelectionFieldsSchema.parse({ route: value }).route, value);
  // The older four-value lease vocabulary is not this vocabulary; no spelling from it leaks in.
  for (const bad of ['relay', 'host', 'srflx', 'unknown', 'turn'])
    assert.equal(MobileLiveSessionSelectionFieldsSchema.safeParse({ route: bad }).success, false);
  assert.throws(() => MobileLiveSessionSelectionFieldsSchema.parse({ transcoded: true }));
  // It is a FRAGMENT: the real response carries these keys flat among its siblings, and this
  // object is strict. Anyone reaching for the obvious call gets a throw, so the docblock's
  // "merge it, do not parse with it" is a fact and not a hope.
  assert.throws(() =>
    MobileLiveSessionSelectionFieldsSchema.parse({
      resourceId: 'cam-resource-1',
      agentId: 'kgf-studio-floor-1',
      cameraId: 'cam-01',
      transport: 'whep',
      variant: 'sd',
      codec: 'h264',
      selectionReason: 'direct_source_codec',
      decoderFallback: 'none',
      whepEndpoint: '/api/mobile/v1/live/whep/cam-01',
      streamToken: 'stream-token',
      expiresAt: at,
      expiresInSec: 300,
      viewerLease: { expiresAtMs: null, maxDurationMs: null },
    }),
  );
});
