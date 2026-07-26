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
} from '../dist/mobile-v1-p0.js';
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
