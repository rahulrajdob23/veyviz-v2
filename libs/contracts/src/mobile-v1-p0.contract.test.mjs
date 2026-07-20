import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MobileAvailabilitySchema,
  MobileCameraDetailSchema,
  MobileDashboardResponseSchema,
  MobileAlertDetailSchema,
  MobileRecordingDetailSchema,
  MobileAnalyticsResponseSchema,
} from '../dist/mobile-v1-p0.js';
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
  registration: 'registered',
  agentConnection: 'connected',
  sourceAvailability: 'available',
  playback: 'playing',
  diagnosticsAvailability: 'unsupported',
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
  returned: 0,
  displayed: 0,
  freshness: freshness(completeness, reasonCode),
});

test('complete P0 fixtures preserve canonical identity and human labels', () => {
  assert.equal(MobileCameraDetailSchema.parse(camera).identity.resourceId, 'cam-resource-1');
  const dashboard = {
    contractVersion: 'mobile.v1.p0',
    scope: { tenantId: 'kgf-studio', siteId: 'site-1' },
    cameras: { ...section('available', 'complete'), total: 1, returned: 1, displayed: 1 },
    alerts: { ...section('empty', 'complete'), total: 0 },
    recordings: { ...section('available', 'complete'), total: 3 },
  };
  assert.equal(MobileDashboardResponseSchema.parse(dashboard).alerts.availability, 'empty');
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
      watchlist: {
        availability: 'unavailable',
        completeness: 'unavailable',
        metrics: [],
        reasonCode: 'owner_unavailable',
      },
    },
  };
  assert.equal(
    MobileAnalyticsResponseSchema.parse(analytics).sections.overview.completeness,
    'partial',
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

test('strict schemas reject unknown fields, invalid counters, and missing tenant', () => {
  assert.throws(() => MobileCameraDetailSchema.parse({ ...camera, rawRtspUrl: 'rtsp://private' }));
  const invalid = {
    contractVersion: 'mobile.v1.p0',
    scope: { tenantId: 'kgf-studio' },
    cameras: { ...section('available', 'complete'), total: 1, returned: 1, displayed: 2 },
    alerts: section('empty', 'complete'),
    recordings: section('unavailable', 'unavailable', 'owner_unavailable'),
  };
  assert.throws(() => MobileDashboardResponseSchema.parse(invalid));
  assert.throws(() => MobileDashboardResponseSchema.parse({ ...invalid, scope: {} }));
});
