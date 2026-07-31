import { existsSync, readdirSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import {
  MobileAlertDetailSchema,
  MobileAnalyticsResponseSchema,
  MobileCameraDetailSchema,
  MobileDashboardResponseSchema,
  MobileLiveTargetSchema,
  MobileRecordingDetailSchema,
} from '@veyviz/contracts';
import { createMobileVeyvizApi } from '@veyviz/mobile-runtime';

const at = '2026-07-22T10:00:00.000Z';
const freshness = { generatedAt: at, completeness: 'complete' as const };
const identity = { resourceId: 'camera-resource-a', cameraId: 'camera-a', siteId: 'site-a' };
const location = { cameraName: 'Reception', siteName: 'Primary site' };
const capabilities = {
  live: true,
  qualitySelection: false,
  snapshot: false,
  recordings: true,
  audio: false,
  diagnostics: false,
  reboot: false,
};
const cameraState = {
  registrationStatus: 'registered' as const,
  agentConnection: 'online' as const,
  sourceAvailability: 'available' as const,
  currentPlayback: 'idle' as const,
  healthAvailability: 'unavailable' as const,
  storageHealth: 'unknown' as const,
};
const section = {
  availability: 'available' as const,
  completeness: 'complete' as const,
  total: 1,
  returned: 1,
  displayed: 1,
  freshness,
};
const analyticsSection = {
  availability: 'available' as const,
  completeness: 'complete' as const,
  metrics: [],
};
const dashboardFixture = {
  contractVersion: 'mobile.v1.p0' as const,
  generatedAt: at,
  scope: { tenantId: 'tenant-a', siteId: 'site-a' },
  cameras: section,
  alerts: section,
  recordings: section,
};

describe('package-owned owner contract fixtures', () => {
  it('accepts typed fixtures for every P0 customer data family', () => {
    expect(MobileDashboardResponseSchema.parse(dashboardFixture).scope.tenantId).toBe('tenant-a');
    expect(
      MobileCameraDetailSchema.parse({
        identity,
        location,
        state: cameraState,
        capabilities,
        freshness,
        recentAlertIds: ['alert-a'],
      }).identity.resourceId,
    ).toBe('camera-resource-a');
    expect(
      MobileLiveTargetSchema.parse({
        identity: { ...identity, agentId: 'agent-a' },
        location,
        sourceStatus: 'online',
        availability: 'available',
        capabilities,
        freshness,
      }).identity.agentId,
    ).toBe('agent-a');
    expect(
      MobileAlertDetailSchema.parse({
        alertId: 'alert-a',
        camera: identity,
        location,
        title: 'Person detected',
        severity: 'high',
        status: 'open',
        category: 'security',
        occurredAt: at,
        evidence: {
          state: 'available',
          availability: 'available',
          hasStill: true,
          hasClip: false,
          previewPath: '/api/mobile/v1/alerts/alert-a/preview',
        },
      }).evidence.hasStill,
    ).toBe(true);
    expect(
      MobileRecordingDetailSchema.parse({
        recordingId: 'recording-a',
        camera: identity,
        location,
        startedAt: at,
        availability: 'available',
        freshness,
        clipPath: '/api/mobile/v1/recordings/recording-a/clip',
        relationship: { cameraResourceId: 'camera-resource-a', relation: 'direct' },
      }).relationship.relation,
    ).toBe('direct');
    expect(
      MobileAnalyticsResponseSchema.parse({
        contractVersion: 'mobile.v1.p0',
        scope: { tenantId: 'tenant-a', siteId: 'site-a' },
        freshness,
        sections: {
          overview: analyticsSection,
          alerts: analyticsSection,
          cameras: analyticsSection,
          occupancy: analyticsSection,
          lpr: analyticsSection,
        },
      }).sections.overview?.availability,
    ).toBe('available');
  });

  it('rejects private owner URLs and cross-tenant owner denial fails closed', async () => {
    expect(() =>
      MobileAlertDetailSchema.parse({
        alertId: 'alert-a',
        camera: identity,
        location,
        title: 'Person detected',
        severity: 'high',
        status: 'open',
        category: 'security',
        occurredAt: at,
        evidence: {
          state: 'available',
          availability: 'available',
          hasStill: true,
          hasClip: false,
          previewPath: 'https://private-owner.invalid/evidence',
        },
      }),
    ).toThrow();

    const fetchImpl = jest.fn(async () => ({
      ok: false,
      status: 403,
      text: async () =>
        JSON.stringify({
          error: { code: 'MOBILE_PERMISSION_DENIED', message: 'Not available for this account.' },
        }),
    })) as unknown as typeof fetch;
    const api = createMobileVeyvizApi({ baseUrl: 'https://hub.veyviz.com', fetchImpl });
    const result = await api.getDashboard(
      {
        accessToken: 'test-access-token',
        tenantId: 'tenant-a',
        principalId: 'principal-a',
      } as never,
      'site-a',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('MOBILE_PERMISSION_DENIED');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('integrates the Dashboard owner fixture through the real mobile API adapter', async () => {
    const calls: Array<{ input: string; authorization?: string }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        input: String(input),
        authorization: (init?.headers as Record<string, string> | undefined)?.authorization,
      });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: { p0: dashboardFixture } }),
      } as Response;
    }) as typeof fetch;
    const api = createMobileVeyvizApi({ baseUrl: 'https://hub.veyviz.com', fetchImpl });
    const result = await api.getDashboard(
      {
        accessToken: 'test-access-token',
        tenantId: 'tenant-a',
        principalId: 'principal-a',
      } as never,
      'site-a',
    );
    expect(result.ok).toBe(true);
    // The dashboard request now also reports the device timezone, so the server
    // can anchor "today" to the operator's day instead of to UTC. Read from
    // Intl rather than hard-coded so the assertion is exact on any machine.
    const deviceTimezone = encodeURIComponent(
      Intl.DateTimeFormat().resolvedOptions().timeZone as string,
    );
    expect(calls[0]?.input).toBe(
      `https://hub.veyviz.com/api/mobile/v1/dashboard?siteId=site-a&timezone=${deviceTimezone}`,
    );
    expect(calls[0]?.authorization).toBe('Bearer test-access-token');
  });
});

const routeEvidence = new Map<string, string>([
  ['index.tsx', 'navigation/task2Bootstrap.behavior.test.mjs'],
  ['tenant.tsx', 'ui/customerEntryScreens.test.mjs'],
  ['login.tsx', 'ui/customerEntryPrimitives.unit.test.tsx'],
  ['site.tsx', 'ui/customerEntryScreens.test.mjs'],
  ['offline.tsx', 'ui/customerEntryScreens.test.mjs'],
  ['session-expired.tsx', 'providers/sessionAuthorityBoundary.test.mjs'],
  ['(tabs)/dashboard.tsx', 'ui/dashboard/dashboardPresentation.unit.test.tsx'],
  ['(tabs)/live.tsx', 'ui/live/liveReconciliation.test.mjs'],
  ['live/[cameraResourceId].tsx', 'features/live/livePresentation.test.mjs'],
  ['(tabs)/alerts.tsx', 'ui/alerts/AlertPresentationPrimitives.unit.test.tsx'],
  ['alert/[alertId].tsx', 'features/alerts/alertPolicy.test.mjs'],
  ['evidence/[alertId].tsx', 'features/alerts/privateAlertMediaCache.test.mjs'],
  ['camera/[cameraResourceId].tsx', 'ui/camera/CameraDetailPresentation.unit.test.tsx'],
  ['(tabs)/recordings.tsx', 'ui/recordings/recordingsPresentation.unit.test.tsx'],
  ['recording/[recordingId].tsx', 'features/recordings/recordingPresentation.test.mjs'],
  ['(tabs)/lnpr.tsx', 'ui/lnpr/LnprListExperience.unit.test.tsx'],
  ['lnpr/[visitId].tsx', 'features/lnpr/lnprPolicy.test.mjs'],
  ['analytics/index.tsx', 'features/analytics/analyticsPolicy.test.mjs'],
  ['notifications.tsx', 'features/notifications/notificationPolicy.test.mjs'],
  ['settings.tsx', 'features/settings/settingsPolicy.test.mjs'],
]);

function routeFiles(directory: string, root = directory): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = resolve(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(target, root);
    if (!entry.isFile() || !entry.name.endsWith('.tsx') || entry.name === '_layout.tsx') return [];
    return [relative(root, target).replaceAll('\\', '/')];
  });
}

it('maps every customer route to package-owned behavioral evidence', () => {
  const appRoot = resolve(__dirname, '../../app');
  const sourceRoot = resolve(__dirname, '..');
  const actualRoutes = routeFiles(appRoot).sort();
  expect([...routeEvidence.keys()].sort()).toEqual(actualRoutes);
  for (const evidence of routeEvidence.values()) {
    expect(existsSync(resolve(sourceRoot, evidence))).toBe(true);
  }
});
