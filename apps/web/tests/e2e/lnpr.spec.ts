import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import fs from 'node:fs/promises';
import { formatLprPolicyLabel, formatLnprStatusLabel } from '@/lib/lnpr';
import { LNPR_MESSAGES } from '@/i18n/messages/lnpr';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

test.use({ serviceWorkers: 'block' });

function createAccessSummary(permissions: string[], principalId = 'e2e-admin') {
  return {
    principalType: 'user' as const,
    principalIds: [principalId],
    roles: ['admin'],
    permissions,
    scopedPermissions: [],
  };
}

const fullAccessSummary = createAccessSummary([
  'analytics.lnpr.read',
  'lpr.policies.read',
  'lpr.purposes.read',
  'lpr.policies.write',
  'lpr.visits.annotate',
  'lpr.recordings.read',
  'lpr.gate.execute',
  'lpr.authorities.notify',
  'recording.files.read',
  'alerts.alerts.read',
  'watchlist.matches.read',
]);
const readOnlySummary = createAccessSummary(['analytics.lnpr.read']);
const noLnprAccessSummary = createAccessSummary([]);

const visitRow = {
  id: 'visit-1',
  plateText: 'DL10CV8821',
  normalizedPlateText: 'DL10CV8821',
  cameraId: 'tenant-demo-cam-01',
  cameraName: 'Gate Camera 01',
  agentId: 'agent-01',
  zoneId: 'zone-1',
  zoneName: 'Gate',
  entryAt: '2026-04-14T04:30:00.000Z',
  exitAt: '2026-04-14T05:05:00.000Z',
  durationSeconds: 2100,
  status: 'exited',
  policyStatus: 'monitor',
  alertOnDetection: true,
  automateGateAccess: false,
  restrictEntry: false,
  confidence: 0.984,
  direction: 'inbound',
  watchlistStatus: 'blacklisted',
  watchlistLabel: 'Security policy review required',
  vehicleClass: 'sedan',
  snapshots: [
    {
      tag: 'entry',
      ts: '2026-04-14T04:30:00.000Z',
      imageUrl: 'https://example.test/images/entry.jpg',
    },
    {
      tag: 'exit',
      ts: '2026-04-14T05:05:00.000Z',
      imageUrl: 'https://example.test/images/exit.jpg',
    },
  ],
  entrySnapshot: {
    tag: 'entry',
    ts: '2026-04-14T04:30:00.000Z',
    imageUrl: 'https://example.test/images/entry.jpg',
  },
  exitSnapshot: {
    tag: 'exit',
    ts: '2026-04-14T05:05:00.000Z',
    imageUrl: 'https://example.test/images/exit.jpg',
  },
  recording: {
    url: 'https://example.test/recordings/visit-1.mp4',
    owner: 'recordings',
    state: 'available',
    ref: 'mock-visit-recording',
    playable: true,
    downloadable: true,
    durationSeconds: 20,
  },
  visitorLog: [
    {
      id: 'log-1',
      plateText: 'DL10CV8821',
      visitId: 'visit-1',
      purpose: 'Visitor',
      destination: 'Main office',
      passengerCount: 2,
      expectedDuration: '2 hours',
      contactName: 'Rahul',
      contactPhone: '+919999999999',
      notes: 'Scheduled visit',
      ts: '2026-04-14T04:35:00.000Z',
    },
  ],
};

const semanticVisitRow = {
  ...visitRow,
  id: 'visit-semantics',
  plateText: 'MH12AB7777',
  normalizedPlateText: 'MH12AB7777',
  status: 'inside',
  exitAt: undefined,
  durationSeconds: undefined,
  policyStatus: 'monitor',
  watchlistStatus: 'whitelisted',
  watchlistLabel: 'Cleared for entry',
  entrySnapshot: {
    tag: 'entry',
    ts: '2026-04-14T04:30:00.000Z',
    imageUrl: 'https://example.test/images/semantic-entry.jpg',
  },
  exitSnapshot: undefined,
  snapshots: [
    {
      tag: 'entry',
      ts: '2026-04-14T04:30:00.000Z',
      imageUrl: 'https://example.test/images/semantic-entry.jpg',
    },
  ],
  recording: {
    url: 'https://example.test/recordings/semantic.mp4',
    playable: false,
    downloadable: false,
    durationSeconds: 11,
  },
};

const partialEvidenceVisitRow = {
  ...visitRow,
  id: 'visit-partial-evidence',
  plateText: 'DL10CV7777',
  normalizedPlateText: 'DL10CV7777',
  status: 'open',
  exitAt: undefined,
  durationSeconds: undefined,
  policyStatus: 'restrict',
  watchlistStatus: 'blacklisted',
  watchlistLabel: 'Denied vehicle',
  entrySnapshot: {
    tag: 'entry',
    ts: '2026-04-14T04:30:00.000Z',
    imageUrl: 'https://example.test/images/partial-entry.jpg',
    media: { state: 'available', reason: 'stored_object' },
  },
  exitSnapshot: undefined,
  snapshots: [
    {
      tag: 'entry',
      ts: '2026-04-14T04:30:00.000Z',
      imageUrl: 'https://example.test/images/partial-entry.jpg',
      media: { state: 'available', reason: 'stored_object' },
    },
  ],
  recording: {
    url: 'https://example.test/recordings/partial.mp4',
    owner: 'recordings',
    state: 'available',
    ref: 'mock-partial-recording',
    playable: false,
    downloadable: false,
    durationSeconds: 20,
  },
};

const latestMonitoringAlert = {
  id: 'alert-lpr-latest',
  cameraId: 'tenant-demo-cam-01',
  cameraName: 'Gate Camera 01',
  floorId: 'agent-01',
  floorName: 'Agent 01',
  zoneId: 'zone-1',
  zoneName: 'Gate',
  ts: '2026-04-14T05:06:00.000Z',
  type: 'lpr_monitored_vehicle',
  severity: 'high',
  payload: {
    sessionId: 'visit-1',
    plateText: 'DL10CV8821',
    snapshot: {
      publicUrl: 'https://example.test/images/entry.jpg',
    },
  },
  payloadShort: 'Monitored vehicle detected',
  snapshotUrl: 'https://example.test/images/entry.jpg',
};

const olderMonitoringAlert = {
  id: 'alert-lpr-older',
  cameraId: 'tenant-demo-cam-01',
  cameraName: 'Gate Camera 01',
  floorId: 'agent-01',
  floorName: 'Agent 01',
  zoneId: 'zone-1',
  zoneName: 'Gate',
  ts: '2026-04-14T05:00:00.000Z',
  type: 'lpr_monitored_vehicle',
  severity: 'medium',
  payload: {
    sessionId: 'visit-older',
    plateText: 'MH12AB1234',
    snapshot: {
      publicUrl: 'https://example.test/images/older.jpg',
    },
  },
  payloadShort: 'Older monitored vehicle',
  snapshotUrl: 'https://example.test/images/older.jpg',
};

async function installBrowserStubs(
  page: Page,
  options?: {
    emitRealtime?: boolean;
    emitAlert?: boolean;
    rtcConnectDelayMs?: number;
    realtimeDetections?: Array<{
      plateText: string;
      confidence: number;
      direction: 'inbound' | 'outbound' | 'unknown';
      bbox?: [number, number, number, number];
      watchlistStatus?: 'whitelisted' | 'blacklisted' | 'unknown';
      watchlistLabel?: string;
      vehicleClass?: string;
    }>;
  },
) {
  const emitRealtime = options?.emitRealtime ?? true;
  const emitAlert = options?.emitAlert ?? false;
  const rtcConnectDelayMs = options?.rtcConnectDelayMs ?? 0;
  const realtimeDetections = options?.realtimeDetections ?? [
    {
      plateText: 'DL10CV8821',
      confidence: 0.984,
      direction: 'inbound' as const,
      bbox: [0.2, 0.3, 0.18, 0.12] as [number, number, number, number],
      watchlistStatus: 'blacklisted' as const,
      watchlistLabel: 'Security policy review required',
      vehicleClass: 'sedan',
    },
  ];
  await page.addInitScript(
    ({ emitRealtime, emitAlert, rtcConnectDelayMs, realtimeDetections }) => {
      class FakeWebSocket {
        addEventListener() {}
        removeEventListener() {}
        readyState = 0;
        onopen: ((event: Event) => void) | null = null;
        onclose: ((event: CloseEvent) => void) | null = null;
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: ((event: Event) => void) | null = null;

        constructor() {
          window.setTimeout(() => {
            this.readyState = 1;
            this.onopen?.(new Event('open'));
            if (emitAlert) {
              window.setTimeout(() => {
                this.onmessage?.(
                  new MessageEvent('message', {
                    data: JSON.stringify({
                      kind: 'alert',
                      id: 'alert-lpr-live',
                      cameraId: 'tenant-demo-cam-01',
                      ts: Date.parse('2026-04-14T05:06:00.000Z'),
                      type: 'lpr_monitored_vehicle',
                      severity: 'high',
                      category: 'suspicious',
                      snapshotUrl: 'https://example.test/images/entry.jpg',
                      payload: {
                        sessionId: 'visit-1',
                        plateText: 'DL10CV8821',
                        snapshot: {
                          publicUrl: 'https://example.test/images/entry.jpg',
                        },
                      },
                    }),
                  }),
                );
              }, 60);
            }
            if (emitRealtime) {
              window.setTimeout(() => {
                this.onmessage?.(
                  new MessageEvent('message', {
                    data: JSON.stringify({
                      kind: 'lnpr_update',
                      cameraId: 'tenant-demo-cam-01',
                      cameraName: 'Gate Camera 01',
                      agentId: 'agent-01',
                      ts: '2026-04-14T04:30:05.000Z',
                      detections: realtimeDetections,
                    }),
                  }),
                );
              }, 120);
            }
          }, 40);
        }

        send() {}
        close() {
          this.readyState = 3;
          this.onclose?.(new CloseEvent('close'));
        }
      }

      class FakeRTCPeerConnection {
        iceConnectionState = 'new';
        connectionState = 'new';
        addEventListener() {}
        removeEventListener() {}
        addTransceiver() {}
        async createOffer() {
          return { type: 'offer', sdp: 'v=0\r\n' };
        }
        async setLocalDescription() {}
        async setRemoteDescription() {
          window.setTimeout(() => {
            this.iceConnectionState = 'connected';
            this.connectionState = 'connected';
          }, rtcConnectDelayMs);
        }
        async getStats() {
          return new Map([
            [
              'video',
              {
                type: 'inbound-rtp',
                kind: 'video',
                bytesReceived: 1024,
                framesDecoded: 30,
                packetsLost: 0,
                framesPerSecond: 30,
              },
            ],
          ]);
        }
        close() {
          this.iceConnectionState = 'closed';
          this.connectionState = 'closed';
        }
      }

      (window as Window & typeof globalThis).WebSocket =
        FakeWebSocket as unknown as typeof WebSocket;
      (window as Window & typeof globalThis).RTCPeerConnection =
        FakeRTCPeerConnection as unknown as typeof RTCPeerConnection;
    },
    { emitRealtime, emitAlert, rtcConnectDelayMs, realtimeDetections },
  );
}

async function mockLprApis(
  page: Page,
  options?: {
    accessSummary?: ReturnType<typeof createAccessSummary>;
    camerasPayload?: Record<string, unknown>;
    ledgerPayload?: Record<string, unknown>;
    summaryPayload?: Record<string, unknown>;
    purposesPayload?: Record<string, unknown>;
    policiesPayload?: Record<string, unknown>;
    alertsPayload?: Record<string, unknown>;
    taxonomyPayload?: Record<string, unknown>;
    visitDetailPayload?: Record<string, unknown>;
    onPolicySave?: (body: Record<string, unknown>, request: Request) => void;
    onVisitSave?: (body: Record<string, unknown>) => void;
    onVisitDecision?: (body: Record<string, unknown>, request: Request) => void;
    onAuthorityFlag?: () => void;
  },
) {
  const camerasPayload = options?.camerasPayload ?? {
    data: [
      {
        id: 'tenant-demo-cam-01',
        cameraId: 'cam-01',
        name: 'Gate Camera 01',
        agentId: 'agent-01',
        permitted: true,
        lnprEnabled: true,
        gateControlEnabled: true,
        streams: {
          sd: 'http://example.test/whep/cam-01/sd',
          hd: 'http://example.test/whep/cam-01',
        },
      },
      {
        id: 'tenant-demo-cam-02',
        cameraId: 'cam-02',
        name: 'Lobby Camera',
        agentId: 'agent-01',
        permitted: true,
        lnprEnabled: false,
      },
    ],
  };
  let currentVisitDetail: Record<string, unknown> = {
    ...(options?.visitDetailPayload ?? visitRow),
  };

  await page.route('**/web-api/legal/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        productAccessAllowed: true,
        acceptedDocuments: [],
        missingDocuments: [],
        currentRequiredDocuments: [],
      }),
    });
  });

  await page.route('**/web-api/iam/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options?.accessSummary ?? fullAccessSummary),
    });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(camerasPayload),
    });
  });

  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'agent-01', name: 'Agent 01' }],
      }),
    });
  });

  await page.route('**/web-api/zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'zone-1', name: 'Gate' }],
      }),
    });
  });

  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({ json: { data: [] } });
  });

  await page.route('**/web-api/media/lpr/visits/*/snapshot?*', async (route) => {
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="gray"/></svg>',
    });
  });

  await page.route('**/web-api/alerts/taxonomy*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options?.taxonomyPayload ?? [
          { key: 'lpr_monitored_vehicle', label: 'Monitored vehicle', category: 'suspicious' },
          { key: 'lpr_restricted_vehicle', label: 'Restricted vehicle', category: 'suspicious' },
          { key: 'lpr_authority_flagged', label: 'Authority flagged', category: 'operational' },
        ],
      ),
    });
  });

  await page.route('**/web-api/alerts*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options?.alertsPayload ?? {
          data: [latestMonitoringAlert, olderMonitoringAlert],
          meta: { page: 1, limit: 200, total: 2 },
        },
      ),
    });
  });

  await page.route('**/web-api/analytics/lpr-visit-sessions?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options?.ledgerPayload ?? {
          data: [visitRow],
          meta: { page: 1, limit: 20, total: 1 },
        },
      ),
    });
  });

  await page.route(/\/web-api\/lpr\/visit-sessions\/[^/?]+$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentVisitDetail),
    });
  });

  await page.route('**/web-api/lpr/visit-sessions/*/visitor-log', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    options?.onVisitSave?.(body);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...visitRow,
        visitorLog: [
          ...visitRow.visitorLog,
          { id: 'log-2', plateText: visitRow.plateText, ts: '2026-04-14T05:10:00.000Z', ...body },
        ],
      }),
    });
  });

  await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    options?.onVisitDecision?.(body, route.request());
    const operatorActions = Array.isArray(currentVisitDetail.operatorActions)
      ? [...currentVisitDetail.operatorActions]
      : [];
    const idempotencyKey = route.request().headers()['idempotency-key'];
    const existing = operatorActions.find((action) => action.idempotencyKey === idempotencyKey);
    const action = existing ?? {
      id: `decision-${operatorActions.length + 1}`,
      action: 'visit_decision',
      decision: body.decision,
      approvalNote: body.approvalNote,
      idempotencyKey,
      createdAt: new Date(
        Date.parse('2026-04-14T05:10:00.000Z') + operatorActions.length * 1000,
      ).toISOString(),
      createdBySubject: 'e2e-admin',
      approvedByName: 'operator@example.test',
    };
    currentVisitDetail = {
      ...currentVisitDetail,
      operatorActions: existing ? operatorActions : [...operatorActions, action],
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'recorded',
        visitId: currentVisitDetail.id,
        actionId: action.id,
        replayed: Boolean(existing),
        occurredAt: action.createdAt,
      }),
    });
  });

  await page.route('**/web-api/lpr/visit-sessions/*/authority-flag', async (route) => {
    options?.onAuthorityFlag?.();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.route('**/web-api/analytics/lpr-visit-summary*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options?.summaryPayload ?? {
          totalVisits: 1,
          uniqueVehicles: 1,
          monitoredHits: 1,
          restrictedHits: 0,
          averageDwellMinutes: 35,
        },
      ),
    });
  });

  const fulfillPolicySave = async (route: Route) => {
    if (route.request().method() !== 'GET') {
      const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
      options?.onPolicySave?.(body, route.request());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
      return;
    }
    await route.fallback();
  };

  await page.route('**/web-api/lpr/vehicle-policies/**', fulfillPolicySave);

  await page.route('**/web-api/lpr/vehicle-policies*', async (route) => {
    if (route.request().method() !== 'GET') {
      await fulfillPolicySave(route);
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(options?.policiesPayload ?? { data: [] }),
    });
  });

  await page.route('**/web-api/lpr/purposes*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        options?.purposesPayload ?? {
          data: [
            { id: 'visitor', label: 'Visitor', enabled: true, sortOrder: 0 },
            { id: 'vendor', label: 'Vendor', enabled: true, sortOrder: 1 },
          ],
        },
      ),
    });
  });

  await page.route('**/web-api/ws-ticket*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'lnpr-ticket' }),
    });
  });

  await page.route('**/web-api/live/credentials*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ iceServers: [] }),
    });
  });

  await page.route('**/web-api/live/stream-token*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'stream-token' }),
    });
  });

  await page.route('**/web-api/live/cameras*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            agentId: 'agent-01',
            cameraId: 'cam-01',
            streams: {
              sd: 'http://example.test/whep/cam-01/sd',
              hd: 'http://example.test/whep/cam-01',
            },
          },
          {
            agentId: 'agent-01',
            cameraId: 'cam-03',
            streams: {
              sd: 'http://example.test/whep/cam-03/sd',
              hd: 'http://example.test/whep/cam-03',
            },
          },
        ],
      }),
    });
  });

  await page.route('**/web-api/live/whep/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/sdp',
      body: 'v=0\r\n',
    });
  });
}

test.describe('LPR browser slice', () => {
  test('processing recording can refresh the same visit after its owner recovers', async ({ page }) => {
    let recovered = false;
    let detailReads = 0;
    await installBrowserStubs(page, { emitRealtime: false });
    await mockLprApis(page);
    await page.route('**/web-api/lpr/visit-sessions/visit-1', async (route) => {
      detailReads += 1;
      await route.fulfill({
        json: {
          ...visitRow,
          operatorActions: [],
          recording: {
            ...visitRow.recording,
            state: recovered ? 'available' : 'processing',
            playable: recovered,
            downloadable: recovered,
          },
        },
      });
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(inspector.getByText('Evidence is still processing', { exact: true })).toBeVisible();
    const refresh = inspector.getByRole('button', { name: 'Refresh visit', exact: true });
    await expect(refresh).toBeEnabled();
    const beforeRefresh = detailReads;
    recovered = true;
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => detailReads).toBeGreaterThan(beforeRefresh);
    await expect(inspector.getByRole('link', { name: 'Play recording', exact: true })).toBeVisible();
    await expect(inspector.getByText('Evidence is still processing', { exact: true })).toHaveCount(0);
    await expect(inspector).toContainText(visitRow.plateText);
  });

  test('visit totals use the full summary scope and label visible-row counts as page-only', async ({
    page,
  }) => {
    let summaryRequestUrl = '';
    let summaryRequestCount = 0;
    let failSummary = false;
    await installBrowserStubs(page);
    await mockLprApis(page, {
      summaryPayload: {
        totalVisits: 42,
        uniqueVehicles: 12,
        monitoredHits: 7,
        restrictedHits: 2,
        averageDwellMinutes: 0,
      },
      ledgerPayload: { data: [visitRow], meta: { page: 1, limit: 20, total: 3 } },
    });
    await page.route('**/web-api/analytics/lpr-visit-summary*', async (route) => {
      summaryRequestUrl = route.request().url();
      summaryRequestCount += 1;
      if (failSummary) {
        await route.fulfill({ status: 503, body: 'Mock summary refresh unavailable' });
        return;
      }
      await route.fallback();
    });
    await page.route('**/web-api/analytics/lpr-visit-sessions?*', async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.searchParams.has('plateText')) {
        await route.fulfill({ status: 503, body: 'Mock filtered visits unavailable' });
        return;
      }
      await route.fallback();
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    const totalVisits = page
      .getByText('Visits in selected time range', { exact: true })
      .locator('..');
    await expect(totalVisits.getByText('42', { exact: true })).toBeVisible();
    expect(summaryRequestUrl).not.toMatch(/[?&](page|limit|plateText)=/);
    const monitoredVisits = page
      .getByText('Monitored visits on this page', { exact: true })
      .locator('..');
    await expect(monitoredVisits.getByText('1', { exact: true })).toBeVisible();
    const openVisits = page.getByText('Open visits on this page', { exact: true }).locator('..');
    await expect(openVisits).toContainText(/Avg dwell in range\s+0/);

    await page.getByPlaceholder('Search plate number').fill('NO-MATCH');
    const visitLoadError = page
      .getByRole('alert')
      .filter({ hasText: 'Visit sessions could not be loaded. Refresh to try again.' });
    await expect(visitLoadError).toBeVisible();
    await expect(
      visitLoadError.getByRole('button', { name: 'Retry visits', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('row', { name: /DL10CV8821/i })).toHaveCount(0);
    await expect(totalVisits.getByText('42', { exact: true })).toBeVisible();
    await expect(monitoredVisits.getByText('—', { exact: true })).toBeVisible();

    failSummary = true;
    const requestsBeforeRefresh = summaryRequestCount;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(() => summaryRequestCount).toBe(requestsBeforeRefresh + 1);
    const summaryError = page
      .getByRole('alert')
      .filter({ hasText: 'Summary refresh failed; showing totals last updated' });
    await expect(summaryError).toBeVisible();
    const retrySummary = summaryError.getByRole('button', { name: 'Retry summary', exact: true });
    await expect(retrySummary).toBeVisible();
    await expect(totalVisits.getByText('42', { exact: true })).toBeVisible();
    await expect(totalVisits.getByText('0', { exact: true })).toHaveCount(0);
    failSummary = false;
    const requestsBeforeRetry = summaryRequestCount;
    await retrySummary.click();
    await expect.poll(() => summaryRequestCount).toBe(requestsBeforeRetry + 1);
    await expect(summaryError).toHaveCount(0);
    await expect(totalVisits.getByText('42', { exact: true })).toBeVisible();
  });

  test('summary and ledger failures do not render fallback zeros as measured results', async ({
    page,
  }) => {
    await installBrowserStubs(page);
    await mockLprApis(page);
    await page.route('**/web-api/analytics/lpr-visit-summary*', async (route) => {
      await route.fulfill({ status: 503, body: 'Mock summary unavailable' });
    });
    await page.route('**/web-api/analytics/lpr-visit-sessions?*', async (route) => {
      await route.fulfill({ status: 503, body: 'Mock visit sessions unavailable' });
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByText('Visit summary unavailable; aggregate totals are hidden.', { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Visit sessions could not be loaded. Refresh to try again.' }),
    ).toBeVisible();
    const totalVisits = page
      .getByText('Visits in selected time range', { exact: true })
      .locator('..');
    await expect(totalVisits.getByText('—', { exact: true })).toBeVisible();
    await expect(totalVisits.getByText('0', { exact: true })).toHaveCount(0);
  });

  test('authorized users can open the latest monitoring banner and flag authorities from the visit sheet', async ({
    page,
  }) => {
    let authorityFlagged = 0;
    let policySaved = 0;

    await installBrowserStubs(page, { emitAlert: true });
    await mockLprApis(page, {
      onPolicySave: () => {
        policySaved += 1;
      },
      onAuthorityFlag: () => {
        authorityFlagged += 1;
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Visits in selected time range')).toBeVisible({ timeout: 15000 });
    await expect(page.getByPlaceholder('Search plate number')).toBeVisible();
    await expect(page.getByText('LPR visit ledger')).toBeVisible();
    await expect(page.getByRole('button', { name: /Latest monitoring alert/i })).toBeVisible();
    await page.getByRole('button', { name: /Latest monitoring alert/i }).click();
    await expect(page.getByText('Visit inspector')).toBeVisible();
    await expect(page.getByText('DL10CV8821').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Flag to authorities' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Play recording' })).toBeVisible();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Flag to authorities' }).click();
    expect(authorityFlagged).toBe(1);
    await expect(page.getByText('Request recorded', { exact: true })).toBeVisible();
    await expect(page.getByText('The request for DL10CV8821 was recorded. Notification delivery is unknown.')).toBeVisible();
    await expect(page.getByText('Authorities notified', { exact: true })).toHaveCount(0);
    expect(policySaved).toBe(0);
  });

  test('authorized users can sort the visit ledger from header arrows and export the sorted rows', async ({
    page,
  }) => {
    const visitA = {
      ...visitRow,
      id: 'visit-a',
      plateText: 'AA00AA0001',
      normalizedPlateText: 'AA00AA0001',
      cameraName: 'Alpha Gate Camera',
      entryAt: '2026-04-14T04:00:00.000Z',
      exitAt: '2026-04-14T04:05:00.000Z',
      durationSeconds: 300,
      confidence: 0.91,
      status: 'exited',
    };
    const visitB = {
      ...visitRow,
      id: 'visit-b',
      plateText: 'ZZ99ZZ9999',
      normalizedPlateText: 'ZZ99ZZ9999',
      cameraName: 'Zulu Gate Camera',
      entryAt: '2026-04-14T04:20:00.000Z',
      exitAt: undefined,
      durationSeconds: undefined,
      confidence: 0.98,
      status: 'inside',
    };
    const visitC = {
      ...visitRow,
      id: 'visit-c',
      plateText: 'MM55MM5555',
      normalizedPlateText: 'MM55MM5555',
      cameraName: 'Middle Gate Camera',
      entryAt: '2026-04-14T04:10:00.000Z',
      exitAt: '2026-04-14T04:22:00.000Z',
      durationSeconds: 720,
      confidence: 0.72,
      status: 'exited',
    };

    await installBrowserStubs(page, { emitRealtime: false });
    await mockLprApis(page, {
      ledgerPayload: {
        data: [visitB, visitA, visitC],
        meta: { page: 1, limit: 20, total: 3 },
      },
      summaryPayload: {
        totalVisits: 3,
        uniqueVehicles: 3,
        monitoredHits: 1,
        restrictedHits: 0,
        averageDwellMinutes: 15,
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    const rows = page.locator('tbody tr');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('ZZ99ZZ9999');
    await expect(rows.nth(1)).toContainText('MM55MM5555');
    await expect(rows.nth(2)).toContainText('AA00AA0001');

    await page.getByRole('button', { name: /Sort LPR visits by Plate ascending/i }).click();
    await expect(rows.nth(0)).toContainText('AA00AA0001');
    await expect(rows.nth(1)).toContainText('MM55MM5555');
    await expect(rows.nth(2)).toContainText('ZZ99ZZ9999');

    await page.getByRole('button', { name: /Sort LPR visits by Camera ascending/i }).click();
    await expect(rows.nth(0)).toContainText('Alpha Gate Camera');
    await expect(rows.nth(1)).toContainText('Middle Gate Camera');
    await expect(rows.nth(2)).toContainText('Zulu Gate Camera');

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export' }).click();
    const download = await downloadPromise;
    const csvPath = await download.path();
    expect(csvPath).toBeTruthy();
    const csv = await fs.readFile(csvPath!, 'utf8');
    const lines = csv.trim().split(/\r?\n/);

    expect(lines[0]).toContain('Plate');
    expect(lines[1]).toContain('AA00AA0001');
    expect(lines[2]).toContain('MM55MM5555');
    expect(lines[3]).toContain('ZZ99ZZ9999');
  });

  test('realtime detections remain visible when bbox is missing', async ({ page }) => {
    await installBrowserStubs(page, {
      realtimeDetections: [
        {
          plateText: 'ZP11AA1001',
          confidence: 0.883,
          direction: 'unknown',
          watchlistStatus: 'unknown',
          vehicleClass: 'sedan',
        },
      ],
    });
    await mockLprApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await page.getByRole('button', { name: 'View live' }).click();

    const liveView = page.getByRole('dialog', {
      name: /(Gate Camera 01|Agent 01 - Camera 01) live view/i,
    });
    await expect(liveView.getByText('ZP11AA1001', { exact: true }).first()).toBeVisible();
    await expect(liveView.getByText('No bbox')).toBeVisible();
  });

  test('live dialog opens SD-only without starting hidden viewer HD', async ({ page }) => {
    let hiddenHdRequests = 0;
    let forbiddenViewerStreams = 0;

    await installBrowserStubs(page);
    await mockLprApis(page);
    await page.route('**/web-api/live/hd', async (route) => {
      hiddenHdRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
    });
    page.on('request', (request) => {
      const url = request.url();
      if (/\/web-api\/live\/whep\/[^?#]*(?:hd_hevc|hd_source|hd_ai)(?:[/?#]|$)/.test(url)) {
        forbiddenViewerStreams += 1;
      }
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await page.getByRole('button', { name: 'View live' }).click();

    await expect(
      page.getByRole('dialog', { name: /(Gate Camera 01|Agent 01 - Camera 01) live view/i }),
    ).toBeVisible();
    await expect.poll(() => hiddenHdRequests, { timeout: 1500 }).toBe(0);
    await expect.poll(() => forbiddenViewerStreams, { timeout: 1500 }).toBe(0);
  });

  test('authorized users only see LPR-enabled cameras and can switch between them', async ({
    page,
  }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, {
      camerasPayload: {
        data: [
          {
            id: 'tenant-demo-cam-01',
            cameraId: 'cam-01',
            name: 'Gate Camera 01',
            agentId: 'agent-01',
            permitted: true,
            lnprEnabled: true,
            gateControlEnabled: true,
            streams: {
              sd: 'http://example.test/whep/cam-01/sd',
              hd: 'http://example.test/whep/cam-01',
            },
          },
          {
            id: 'tenant-demo-cam-03',
            cameraId: 'cam-03',
            name: 'South Gate Camera',
            agentId: 'agent-01',
            permitted: true,
            lnprEnabled: true,
            gateControlEnabled: false,
            streams: {
              sd: 'http://example.test/whep/cam-03/sd',
              hd: 'http://example.test/whep/cam-03',
            },
          },
          {
            id: 'tenant-demo-cam-02',
            cameraId: 'cam-02',
            name: 'Lobby Camera',
            agentId: 'agent-01',
            permitted: true,
            lnprEnabled: false,
          },
        ],
      },
      ledgerPayload: {
        data: [
          {
            ...visitRow,
            id: 'visit-3',
            cameraId: 'tenant-demo-cam-03',
            cameraName: 'South Gate Camera',
            plateText: 'MH12AB1234',
            normalizedPlateText: 'MH12AB1234',
            watchlistStatus: 'whitelisted',
            policyStatus: 'auto_allow',
          },
        ],
        meta: { page: 1, limit: 20, total: 1 },
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('button', { name: 'Filters' }).click();
    await page.getByLabel('Camera filter').click();
    await expect(page.getByRole('option', { name: 'Agent 01 - Camera 01' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'South Gate Camera' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Lobby Camera' })).toHaveCount(0);
  });

  test('authorized users see honest empty states when no visits exist', async ({ page }) => {
    await installBrowserStubs(page, { emitRealtime: false });
    await mockLprApis(page, {
      ledgerPayload: { data: [], meta: { page: 1, limit: 20, total: 0 } },
      summaryPayload: {
        totalVisits: 0,
        uniqueVehicles: 0,
        monitoredHits: 0,
        restrictedHits: 0,
        averageDwellMinutes: 0,
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    const table = page.getByRole('table');
    await expect(table.getByRole('columnheader', { name: /plate/i })).toBeVisible();
    await expect(table.getByText('No LPR visit sessions matched the active filters.')).toBeVisible();
    const plateReads = page.locator('details').filter({ hasText: 'Plate reads' });
    await expect(plateReads).not.toHaveAttribute('open', '');
    await plateReads.locator('summary').click();
    await expect(plateReads.getByText('Individual plates spotted by cameras.', { exact: false }))
      .toBeVisible();
    const totalVisits = page
      .getByText('Visits in selected time range', { exact: true })
      .locator('..');
    await expect(totalVisits.getByText('0', { exact: true })).toBeVisible();
  });

  test('authorized users can create a vehicle policy and add visit details', async ({ page }) => {
    let savedPolicy: Record<string, unknown> | null = null;
    let savedVisit: Record<string, unknown> | null = null;
    let authorityFlagged = 0;

    await installBrowserStubs(page);
    await mockLprApis(page, {
      onPolicySave: (body) => {
        savedPolicy = body;
      },
      onVisitSave: (body) => {
        savedVisit = body;
      },
      onAuthorityFlag: () => {
        authorityFlagged += 1;
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await page.getByRole('button', { name: 'Restrict Entry' }).click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();

    expect(savedPolicy).toMatchObject({
      plateText: 'DL10CV8821',
      alertOnDetection: true,
      automateGateAccess: false,
      restrictEntry: true,
    });

    const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });
    await inspectorSheet.getByRole('button', { name: 'Add visit log' }).first().click();
    await page.getByLabel('Destination').fill('Security desk');
    await page.getByLabel('Passenger count').fill('3');
    await page.getByRole('button', { name: 'Save visit details' }).click();

    expect(savedVisit).toMatchObject({
      destination: 'Security desk',
      passengerCount: 3,
    });
    expect(authorityFlagged).toBe(0);
  });

  test('captured plates can be marked monitored, allowed, or restricted', async ({ page }) => {
    const savedPolicies: Record<string, unknown>[] = [];

    await installBrowserStubs(page);
    await mockLprApis(page, {
      onPolicySave: (body) => {
        savedPolicies.push(body);
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    await page.getByRole('button', { name: 'Alert on Detection' }).click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();
    await expect(page.getByRole('dialog', { name: 'Configure vehicle policy' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Allow Entry' }).click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();
    await expect(page.getByRole('dialog', { name: 'Configure vehicle policy' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Restrict Entry' }).click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();

    expect(savedPolicies).toHaveLength(3);
    expect(savedPolicies[0]).toMatchObject({
      plateText: 'DL10CV8821',
      alertOnDetection: true,
      automateGateAccess: false,
      restrictEntry: false,
    });
    expect(savedPolicies[1]).toMatchObject({
      plateText: 'DL10CV8821',
      alertOnDetection: false,
      automateGateAccess: true,
      restrictEntry: false,
    });
    expect(savedPolicies[2]).toMatchObject({
      plateText: 'DL10CV8821',
      alertOnDetection: true,
      automateGateAccess: false,
      restrictEntry: true,
    });
  });

  test('all six visit decisions remain LPR-owned when Operations Ledger is unavailable', async ({
    page,
  }) => {
    let savedPolicyCount = 0;
    const decisionKeys: string[] = [];
    let operationsLedgerCalls = 0;
    let inspectorReadUrl = '';
    const savedDecisionCapture: { value: { url: string; body: Record<string, unknown> } | null } = {
      value: null,
    };

    await installBrowserStubs(page);
    await mockLprApis(page, {
      onPolicySave: () => {
        savedPolicyCount += 1;
      },
      onVisitDecision: (body, request) => {
        savedDecisionCapture.value = { url: request.url(), body };
        decisionKeys.push(request.headers()['idempotency-key']);
      },
    });
    await page.route(/\/web-api\/operations-ledger(?:[/?]|$)/, async (route) => {
      operationsLedgerCalls += 1;
      await route.fulfill({ status: 503, body: 'Mock Operations Ledger unavailable' });
    });
    await page.route(/\/web-api\/lpr\/visit-sessions\/[^/?]+$/, async (route) => {
      inspectorReadUrl = route.request().url();
      await route.fallback();
    });
    let releaseDecision!: () => void;
    const decisionWait = new Promise<void>((resolve) => {
      releaseDecision = resolve;
    });
    let holdFirstDecision = true;
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      if (holdFirstDecision) {
        holdFirstDecision = false;
        await decisionWait;
      }
      await route.fallback();
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await expect.poll(() => inspectorReadUrl).toContain('/web-api/lpr/visit-sessions/visit-1');
    const inspectorSheet = page.locator('[role="dialog"]').filter({ hasText: 'Visit inspector' });
    await expect(inspectorSheet.getByText('Vehicle policy', { exact: true })).toBeVisible();
    await expect(inspectorSheet.getByText('Visit decision', { exact: true })).toBeVisible();
    const decisions = [
      ['Denied entry', 'denied_entry', 'Adds a denied-entry decision to this visit history.'],
      [
        'Authorized once',
        'authorized_once',
        'Adds an authorized-once decision to this visit history; it does not open or control the gate.',
      ],
      [
        'Authorized by manager',
        'authorized_by_manager',
        'Adds an authorized-by-manager decision to this visit history; it does not verify the manager or control the gate.',
      ],
      [
        'False read',
        'false_read',
        'Adds a false-read decision to this visit history; it does not delete the detection.',
      ],
      [
        'Escalated',
        'escalated',
        'Adds an escalation decision and asks Alerts to create an alert. Notification delivery is separate.',
      ],
      ['Resolved', 'resolved', 'Adds a resolved decision to this visit history.'],
    ] as const;
    for (const [index, [label, decision, consequence]] of decisions.entries()) {
      const actionButton = inspectorSheet.getByRole('button', { name: label, exact: true });
      await expect(actionButton).toBeVisible();
      await actionButton.click();
      const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
      await expect(confirmation.getByText(label, { exact: true })).toBeVisible();
      await expect(confirmation.getByText(consequence, { exact: true })).toBeVisible();
      await expect(
        confirmation.getByText(
          'This records an LPR decision for this visit only. It does not change vehicle policy or operate a gate.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(confirmation.getByText('DL10CV8821', { exact: true })).toBeVisible();
      await expect(confirmation.getByText('visit-1', { exact: true })).toBeVisible();
      const note = index === 0 ? 'Gate denial confirmed by the operator' : '';
      const noteField = confirmation.getByLabel('Optional note');
      if (index === 0) {
        await noteField.fill(note);
        await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
        expect(savedDecisionCapture.value).toBeNull();
        expect(decisionKeys).toHaveLength(0);
        expect(
          await page.evaluate(() =>
            Object.keys(sessionStorage)
              .filter((key) => key.startsWith('veyviz.lpr.pending-decisions:'))
              .flatMap((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]')),
          ),
        ).toEqual([]);
        await actionButton.click();
        await expect(confirmation).toBeVisible();
        await noteField.fill(note);
      }
      await confirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
      if (index === 0) {
        const clickedDecision = inspectorSheet.locator('button[aria-busy="true"]');
        await expect(clickedDecision).toHaveCount(1);
        await expect(clickedDecision).toHaveText('Saving...');
        await expect(
          inspectorSheet
            .locator('button[aria-busy="false"]')
            .filter({ hasText: 'Authorized once' }),
        ).toBeDisabled();
        releaseDecision();
      }
      await expect.poll(() => savedDecisionCapture.value?.body.decision).toBe(decision);
      await expect(
        confirmation.getByText('Decision saved and read back from visit history.'),
      ).toBeVisible();
      await expect(confirmation.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
      if (index === 0) {
        expect(savedDecisionCapture.value).toMatchObject({
          body: { decision, approvalNote: note },
        });
        expect(savedDecisionCapture.value?.url).toContain(
          '/web-api/lpr/visit-sessions/visit-1/decision',
        );
      }
      await confirmation.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(actionButton).toBeEnabled();
      if (index === 0) {
        await expect(inspectorSheet.getByText('operator@example.test')).toBeVisible();
        await expect(inspectorSheet.getByText(note, { exact: true })).toBeVisible();
      }
    }
    expect(new Set(decisionKeys).size).toBe(6);
    expect(savedPolicyCount).toBe(0);
    expect(operationsLedgerCalls).toBe(0);
  });

  test('a newly confirmed identical decision keeps its new note and receives a fresh key', async ({ page }) => {
    await installBrowserStubs(page);
    const requests: Request[] = [];
    await mockLprApis(page, { onVisitDecision: (_body, request) => requests.push(request) });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    for (const note of ['First confirmed note', 'Second confirmed note', 'Cold confirmed note']) {
      if (requests.length === 2) {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByRole('row', { name: /DL10CV8821/i }).click();
      }
      await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
      await expect(confirmation.getByLabel('Optional note')).toHaveValue('');
      await confirmation.getByLabel('Optional note').fill(note);
      await confirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
      await expect(confirmation.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
      await confirmation.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(inspector.getByText(note, { exact: true })).toBeVisible();
    }
    expect(requests).toHaveLength(3);
    expect(new Set(requests.map((request) => request.headers()['idempotency-key'])).size).toBe(3);
    expect(requests.map((request) => request.postDataJSON().approvalNote)).toEqual([
      'First confirmed note', 'Second confirmed note', 'Cold confirmed note',
    ]);
  });

  test('visit decision and serious-action confirmation are usable with the keyboard alone', async ({
    page,
  }) => {
    let savedDecision: Record<string, unknown> | undefined;
    let decisionWrites = 0;
    await installBrowserStubs(page);
    await mockLprApis(page, {
      onVisitDecision: (body) => {
        savedDecision = body;
        decisionWrites += 1;
      },
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    const deniedEntry = inspector.getByRole('button', { name: 'Denied entry', exact: true });
    await deniedEntry.focus();
    await expect(deniedEntry).toBeFocused();
    await page.keyboard.press('Enter');

    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await expect(confirmation).toBeVisible();
    const note = confirmation.getByLabel('Optional note');
    await note.focus();
    await note.pressSequentially('Operator confirmed this denial');
    await page.keyboard.press('Tab');
    await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    const save = confirmation.getByRole('button', { name: 'Save decision', exact: true });
    await expect(save).toBeFocused();
    await page.keyboard.press('Enter');

    await expect.poll(() => decisionWrites).toBe(1);
    expect(savedDecision).toMatchObject({
      decision: 'denied_entry',
      approvalNote: 'Operator confirmed this denial',
    });
    await expect(
      confirmation.getByText('Decision saved and read back from visit history.'),
    ).toBeVisible();
    const done = confirmation.getByRole('button', { name: 'Done', exact: true });
    await done.focus();
    await expect(done).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(confirmation).toHaveCount(0);
    expect(decisionWrites).toBe(1);
  });

  test('a visit decision confirmation closes when the selected visit changes', async ({ page }) => {
    const secondVisit = {
      ...visitRow,
      id: 'visit-2',
      plateText: 'MH12CD3456',
      normalizedPlateText: 'MH12CD3456',
      cameraName: 'Parking Camera',
    };
    let decisionWrites = 0;
    await installBrowserStubs(page);
    await mockLprApis(page, {
      ledgerPayload: {
        data: [visitRow, secondVisit],
        meta: { page: 1, limit: 20, total: 2 },
      },
      onVisitDecision: () => {
        decisionWrites += 1;
      },
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await expect(confirmation.getByText('visit-1', { exact: true })).toBeVisible();

    await page.locator('tr').filter({ hasText: 'MH12CD3456' }).dispatchEvent('click');
    await expect(confirmation).toHaveCount(0);
    await expect(inspector.getByText('MH12CD3456', { exact: true })).toBeVisible();
    expect(decisionWrites).toBe(0);
  });

  test('an unavailable LPR decision remains unavailable until the visit is refreshed', async ({
    page,
  }) => {
    let decisionWrites = 0;
    await installBrowserStubs(page);
    await mockLprApis(page);
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      decisionWrites += 1;
      await route.fulfill({ status: 404, body: 'Visit unavailable' });
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await confirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
    await expect(
      confirmation.getByText(
        'This visit is unavailable to the LPR decision service. Refresh visits and select a current visit before recording a decision.',
      ),
    ).toBeVisible();
    await expect(confirmation.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
    expect(decisionWrites).toBe(1);
    await confirmation.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(
      inspector.getByRole('button', { name: 'Denied entry', exact: true }),
    ).toBeDisabled();

    await inspector.getByRole('button', { name: 'Refresh visit', exact: true }).click();
    await expect(
      inspector.getByRole('button', { name: 'Denied entry', exact: true }),
    ).toBeEnabled();
    expect(decisionWrites).toBe(1);
  });

  test('visit decision retries preserve the uncertain intent and reconcile history after a refresh failure', async ({
    page,
  }) => {
    await installBrowserStubs(page);
    await mockLprApis(page);
    await seedLocalSession(page.context(), 'admin');
    const keys: string[] = [];
    const bodies: Record<string, unknown>[] = [];
    let saved: Record<string, unknown> | undefined;
    let exposeSavedReadback = false;
    let failRefresh = false;
    await page.route(/\/web-api\/lpr\/visit-sessions\/[^/?]+$/, async (route) => {
      if (failRefresh) {
        failRefresh = false;
        await route.fulfill({ status: 503, body: 'Mock refresh failure' });
        return;
      }
      await route.fulfill({
        json: { ...visitRow, operatorActions: exposeSavedReadback && saved ? [saved] : [] },
      });
    });
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      const key = route.request().headers()['idempotency-key'];
      keys.push(key);
      bodies.push(route.request().postDataJSON());
      saved ??= {
        ...route.request().postDataJSON(),
        id: 'saved-uncertain-decision',
        action: 'visit_decision',
        idempotencyKey: key,
        createdAt: '2026-04-14T05:10:00.000Z',
        createdBy: 'mock-operator',
        createdBySubject: 'e2e-admin',
      };
      if (keys.length === 1) {
        await route.abort('failed');
        return;
      }
      exposeSavedReadback = true;
      failRefresh = true;
      await route.fulfill({
        json: { status: 'recorded', visitId: visitRow.id, actionId: saved?.id, replayed: true },
      });
    });
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    const note = 'Gate camera review requested';
    await confirmation.getByLabel('Optional note').fill(note);
    await confirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
    await expect(
      confirmation.getByText(
        'The result could not be verified. Retry this same decision; the original request key prevents a duplicate.',
      ),
    ).toBeVisible();
    expect(keys).toHaveLength(1);
    await confirmation.getByRole('button', { name: 'Retry same decision', exact: true }).click();
    await expect(
      confirmation.getByText(
        'The LPR service accepted this decision, but the latest visit details are unavailable. Refresh to verify; retrying uses the same request key.',
      ),
    ).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(saved?.approvalNote).toBe(note);
    expect(saved?.decision).toBe('denied_entry');
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(inspector.getByText(/The last request needs verification or retry/)).toBeVisible();
    await expect(
      inspector.getByRole('button', { name: 'Denied entry', exact: true }),
    ).toBeEnabled();
    await expect(
      inspector.getByRole('button', { name: 'Authorized once', exact: true }),
    ).toBeDisabled();
    await inspector.getByRole('button', { name: 'Refresh visit', exact: true }).click();
    await expect(inspector.getByText('mock-operator', { exact: true })).toHaveCount(1);
    await expect(inspector.getByText(/The last request needs verification or retry/)).toHaveCount(
      0,
    );
    await expect(
      inspector.getByRole('button', { name: 'Denied entry', exact: true }),
    ).toBeEnabled();
    await expect(
      inspector.getByRole('button', { name: 'Authorized once', exact: true }),
    ).toBeEnabled();
    expect(keys).toHaveLength(2);
  });

  test('visit decision readback times out into a saved-but-unavailable state', async ({ page }) => {
    let holdReadback = false;
    let decisionWrites = 0;
    await installBrowserStubs(page);
    await mockLprApis(page);
    await page.route(/\/web-api\/lpr\/visit-sessions\/[^/?]+$/, async (route) => {
      if (!holdReadback) {
        await route.fallback();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5_500));
      try {
        await route.fulfill({ json: visitRow });
      } catch {
        // The browser has already aborted the readback after its bounded timeout.
      }
    });
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      decisionWrites += 1;
      holdReadback = true;
      await route.fulfill({
        json: {
          status: 'recorded',
          visitId: visitRow.id,
          actionId: 'timeout-decision',
        },
      });
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await confirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
    await expect(
      confirmation.getByText(
        'The LPR service accepted this decision, but the latest visit details are unavailable. Refresh to verify; retrying uses the same request key.',
      ),
    ).toBeVisible({ timeout: 7_000 });
    await expect(confirmation.getByText('Checking whether the decision saved...')).toHaveCount(0);
    await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeEnabled();
    await expect
      .poll(() => confirmation.evaluate((dialog) => dialog.contains(document.activeElement)))
      .toBe(true);
    expect(decisionWrites).toBe(1);
  });

  test('visit selection and refresh replace a saved decision readback with current owner details', async ({
    page,
  }) => {
    const secondVisit = {
      ...visitRow,
      id: 'visit-2',
      plateText: 'MH12CD3456',
      normalizedPlateText: 'MH12CD3456',
      cameraName: 'Parking Camera',
    };
    const visitDetails = new Map<string, Record<string, unknown>>([
      [visitRow.id, { ...visitRow }],
      [secondVisit.id, secondVisit],
    ]);
    await installBrowserStubs(page);
    await mockLprApis(page, {
      ledgerPayload: {
        data: [visitRow, secondVisit],
        meta: { page: 1, limit: 20, total: 2 },
      },
    });
    let visitReadCount = 0;
    await page.route(/\/web-api\/lpr\/visit-sessions\/([^/?]+)$/, async (route) => {
      visitReadCount += 1;
      const pathParts = new URL(route.request().url()).pathname.split('/');
      const visitId = pathParts[pathParts.length - 1] ?? '';
      const detail = visitDetails.get(decodeURIComponent(visitId));
      await route.fulfill({ json: detail ?? { ...visitRow, id: visitId } });
    });
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const idempotencyKey = route.request().headers()['idempotency-key'];
      const action = {
        ...body,
        id: 'freshness-decision',
        action: 'visit_decision',
        idempotencyKey,
        createdAt: '2026-04-14T05:10:00.000Z',
        createdBySubject: 'e2e-admin',
        approvedByName: 'operator@example.test',
      };
      visitDetails.set(visitRow.id, {
        ...(visitDetails.get(visitRow.id) ?? {}),
        operatorActions: [action],
      });
      await route.fulfill({
        json: { status: 'recorded', visitId: visitRow.id, actionId: action.id },
      });
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await confirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
    await expect(
      confirmation.getByText('Decision saved and read back from visit history.'),
    ).toBeVisible();
    await confirmation.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(inspector.getByText('operator@example.test', { exact: true })).toBeVisible();

    visitDetails.set(visitRow.id, {
      ...(visitDetails.get(visitRow.id) ?? {}),
      cameraName: 'Fresh Gate Camera',
    });
    await page.keyboard.press('Escape');
    await expect(inspector).not.toBeVisible();
    const previousReadCount = visitReadCount;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(() => visitReadCount).toBeGreaterThan(previousReadCount);
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await expect(inspector.getByText('Fresh Gate Camera', { exact: true })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(inspector).not.toBeVisible();
    await page.getByRole('row', { name: /MH12CD3456/i }).click();
    await expect(inspector.getByText('Parking Camera', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(inspector).not.toBeVisible();
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await expect(inspector.getByText('Fresh Gate Camera', { exact: true })).toBeVisible();
    await expect(inspector.getByText('operator@example.test', { exact: true })).toHaveCount(1);
  });

  test('ambiguous visit decision keeps its note and key across reload and refuses writes when retry storage fails', async ({
    page,
  }) => {
    await installBrowserStubs(page);
    await mockLprApis(page);
    const { user } = await seedLocalSession(page.context(), 'admin');
    const requests: Request[] = [];
    let saved: Record<string, unknown> | undefined;
    await page.route(/\/web-api\/lpr\/visit-sessions\/[^/?]+$/, async (route) => {
      // The first write committed, but its history has not reached this reader yet.
      await route.fulfill({
        json: { ...visitRow, operatorActions: requests.length >= 2 ? [saved] : [] },
      });
    });
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      requests.push(route.request());
      saved ??= {
        ...route.request().postDataJSON(),
        id: 'reload-decision',
        action: 'visit_decision',
        idempotencyKey: route.request().headers()['idempotency-key'],
        createdAt: '2026-04-14T05:10:00.000Z',
        createdBy: 'reload-mock-operator',
        createdBySubject: 'e2e-admin',
      };
      if (requests.length === 1) {
        await route.abort('failed');
      } else {
        await route.fulfill({
          json: { status: 'recorded', visitId: visitRow.id, actionId: saved?.id, replayed: true },
        });
      }
    });
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.locator('[role="dialog"]').filter({ hasText: 'Visit inspector' });
    const note = 'Resident confirmed the rear gate visit';
    await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await confirmation.getByLabel('Optional note').fill(note);
    await confirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
    await expect(
      confirmation.getByText(
        'The result could not be verified. Retry this same decision; the original request key prevents a duplicate.',
      ),
    ).toBeVisible();
    const journal = await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find((value) =>
        value.startsWith('veyviz.lpr.pending-decisions:'),
      )!;
      return { key, entries: JSON.parse(sessionStorage.getItem(key)!) };
    });
    const scope = JSON.parse(journal.key.slice('veyviz.lpr.pending-decisions:'.length)) as string[];
    expect(scope).toEqual([user.tenant, user.id]);
    expect(journal.entries).toEqual([
      {
        visitId: visitRow.id,
        principalId: user.id,
        decision: 'denied_entry',
        idempotencyKey: requests[0].headers()['idempotency-key'],
        approvalNote: note,
      },
    ]);
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await expect(inspector.getByText(/The last request needs verification or retry/)).toBeVisible();
    await expect(
      inspector.getByRole('button', { name: 'Authorized once', exact: true }),
    ).toBeDisabled();
    await inspector.getByRole('button', { name: 'Denied entry', exact: true }).click();
    await expect(confirmation.getByLabel('Optional note')).toHaveValue(note);
    await expect(confirmation.getByLabel('Optional note')).toHaveAttribute('readonly', '');
    await confirmation.getByRole('button', { name: 'Retry same decision', exact: true }).click();
    await expect(
      confirmation.getByText('Decision saved and read back from visit history.'),
    ).toBeVisible();
    await confirmation.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(inspector.getByText('reload-mock-operator', { exact: true })).toHaveCount(1);
    await expect(
      inspector.getByRole('button', { name: 'Authorized once', exact: true }),
    ).toBeEnabled();
    expect(requests).toHaveLength(2);
    expect(requests[1].headers()['idempotency-key']).toBe(requests[0].headers()['idempotency-key']);
    expect(requests[1].postDataJSON()).toEqual(requests[0].postDataJSON());
    expect(
      await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key)!), journal.key),
    ).toEqual([]);
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('Mock storage refused', 'SecurityError');
      };
    });
    await inspector.getByRole('button', { name: 'Authorized once', exact: true }).click();
    const blockedConfirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await blockedConfirmation.getByRole('button', { name: 'Save decision', exact: true }).click();
    await expect(inspector.locator('[role="alert"]')).toContainText('No new request was sent');
    expect(requests).toHaveLength(2);
    await expect(
      inspector.locator('button').filter({ hasText: /^Authorized once$/ }),
    ).toBeDisabled();
  });

  test('pending escalation reuses its saved key and shows accepted delivery without claiming notification success', async ({
    page,
  }) => {
    const action = {
      id: 'pending-escalation',
      decision: 'escalated',
      action: 'visit_decision',
      idempotencyKey: 'saved-escalation-key',
      approvalNote: 'Original escalation note',
      createdAt: '2026-04-14T05:10:00.000Z',
      createdBy: 'mock-escalation-operator',
      createdBySubject: 'e2e-admin',
      notificationStatus: 'pending',
    };
    await installBrowserStubs(page);
    await mockLprApis(page);
    await seedLocalSession(page.context(), 'admin');
    await page.route(/\/web-api\/lpr\/visit-sessions\/[^/?]+$/, async (route) => {
      await route.fulfill({ json: { ...visitRow, operatorActions: [action] } });
    });
    const requests: Request[] = [];
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      requests.push(route.request());
      action.notificationStatus = 'emitted';
      await route.fulfill({
        json: {
          status: 'recorded',
          visitId: visitRow.id,
          actionId: action.id,
          replayed: true,
          notificationStatus: 'emitted',
        },
      });
    });
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(
      inspector.getByText('Decision saved. Escalation delivery is pending; retry Escalated.'),
    ).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Resolved', exact: true })).toBeDisabled();
    await inspector.getByRole('button', { name: 'Escalated', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await expect(confirmation.getByLabel('Optional note')).toHaveValue('Original escalation note');
    await expect(confirmation.getByLabel('Optional note')).toHaveAttribute('readonly', '');
    await confirmation.getByRole('button', { name: 'Retry same decision', exact: true }).click();
    await expect(
      confirmation.getByText('Decision saved and read back from visit history.'),
    ).toBeVisible();
    await confirmation.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(
      inspector.getByText(
        'Escalation accepted by Alerts; notification delivery is not yet verified.',
      ),
    ).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Resolved', exact: true })).toBeEnabled();
    expect(requests).toHaveLength(1);
    expect(requests[0].headers()['idempotency-key']).toBe('saved-escalation-key');
    expect(requests[0].postDataJSON().approvalNote).toBe('Original escalation note');
    await expect(inspector.getByText('mock-escalation-operator')).toHaveCount(1);
  });

  for (const status of ['processing', 'unknown'] as const) {
    test(`an unresolved ${status} escalation cannot be resent`, async ({ page }) => {
      const action = {
        id: `unresolved-${status}`, decision: 'escalated', action: 'visit_decision',
        idempotencyKey: 'saved-escalation-key', createdAt: '2026-04-14T05:10:00.000Z',
        createdBy: 'e2e-admin', createdBySubject: 'e2e-admin', notificationStatus: status,
      };
      let decisionWrites = 0;
      await installBrowserStubs(page);
      await mockLprApis(page, { visitDetailPayload: { ...visitRow, operatorActions: [action] } });
      await seedLocalSession(page.context(), 'admin');
      await page.route('**/web-api/lpr/visit-sessions/*/decision', async route => {
        decisionWrites += 1;
        await route.fulfill({ json: { status: 'recorded' } });
      });
      await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
      await page.getByRole('row', { name: /DL10CV8821/i }).click();
      const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
      await expect(inspector.locator(`[data-raw-notification-status="${status}"]`)).toHaveText(
        status === 'unknown' ? 'Secondary notification status: Unknown; reconciliation required' : 'Secondary notification status: Processing',
      );
      await expect(inspector.getByRole('button', { name: 'Escalated', exact: true })).toBeDisabled();
      expect(decisionWrites).toBe(0);
    });
  }

  test('another principal cannot replay a pending escalation idempotency key', async ({ page }) => {
    const action = {
      id: 'pending-escalation-owned-by-admin',
      decision: 'escalated',
      action: 'visit_decision',
      idempotencyKey: 'saved-escalation-key',
      approvalNote: 'Original escalation note',
      createdAt: '2026-04-14T05:10:00.000Z',
      createdBy: 'e2e-admin',
      createdBySubject: 'e2e-admin',
      notificationStatus: 'pending',
    };
    let decisionWrites = 0;
    await installBrowserStubs(page);
    await mockLprApis(page, {
      accessSummary: createAccessSummary(fullAccessSummary.permissions, 'e2e-operator'),
      visitDetailPayload: { ...visitRow, operatorActions: [action] },
    });
    await seedLocalSession(page.context(), 'operator');
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      decisionWrites += 1;
      await route.fulfill({ json: { status: 'recorded' } });
    });

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    const notificationStatus = inspector.locator('[data-raw-notification-status="pending"]');
    await expect(notificationStatus).toHaveText('Secondary notification status: Pending');
    await expect(notificationStatus).toHaveAttribute('data-raw-notification-status', 'pending');
    await expect(
      inspector.getByText('Decision saved. Escalation delivery is pending; retry Escalated.'),
    ).toHaveCount(0);
    await expect(inspector.getByRole('button', { name: 'Escalated', exact: true })).toBeDisabled();
    expect(decisionWrites).toBe(0);
    expect(action.idempotencyKey).toBe('saved-escalation-key');
  });

  test('Arabic evidence and retry labels use translated messages', async ({ page }) => {
    const action = {
      id: 'pending-escalation-owned-by-admin',
      decision: 'escalated',
      action: 'visit_decision',
      idempotencyKey: 'saved-escalation-key',
      approvalNote: 'Original escalation note',
      createdAt: '2026-04-14T05:10:00.000Z',
      createdBy: 'e2e-admin',
      createdBySubject: 'e2e-admin',
      notificationStatus: 'pending',
    };
    const entrySnapshot = {
      ...visitRow.entrySnapshot,
      media: { state: 'available', owner: 'alerts', ref: 'arabic-entry-unavailable' },
    };
    const exitSnapshot = {
      ...visitRow.exitSnapshot,
      media: { state: 'available', owner: 'alerts', ref: 'arabic-exit-unavailable' },
    };
    let decisionWrites = 0;
    await installBrowserStubs(page);
    await mockLprApis(page, {
      accessSummary: createAccessSummary(fullAccessSummary.permissions, 'e2e-operator'),
      visitDetailPayload: {
        ...visitRow,
        entrySnapshot,
        exitSnapshot,
        snapshots: [entrySnapshot, exitSnapshot],
        operatorActions: [action],
      },
    });
    await page.route('**/web-api/media/alerts/arabic-entry-unavailable/preview', (route) =>
      route.fulfill({ status: 403 }),
    );
    await page.route('**/web-api/media/alerts/arabic-exit-unavailable/preview', (route) =>
      route.fulfill({ status: 404 }),
    );
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      decisionWrites += 1;
      await route.fulfill({ status: 503, body: 'Temporary LPR outage' });
    });
    await seedLocalSession(page.context(), 'operator');

    await page.goto('/ar/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'فاحص الزيارة' });
    const notificationStatus = inspector.locator('[data-raw-notification-status="pending"]');
    await expect(notificationStatus).toHaveText('حالة الإشعار الثانوي: معلّق');
    await expect(notificationStatus).toHaveAttribute('data-raw-notification-status', 'pending');
    await expect(inspector.getByText('لقطة دخول: الدليل غير متاح', { exact: true })).toBeVisible();
    await expect(inspector.getByText('لقطة خروج: الدليل غير متاح', { exact: true })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'تم التصعيد', exact: true })).toBeDisabled();

    await inspector.getByRole('button', { name: 'رفض الدخول', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'تأكيد قرار الزيارة' });
    await confirmation.getByRole('button', { name: 'حفظ القرار', exact: true }).click();
    await expect(
      confirmation.getByText(
        'تعذر التحقق من النتيجة. أعد القرار نفسه؛ يمنع مفتاح الطلب الأصلي إنشاء قرار مكرر.',
      ),
    ).toBeVisible();
    expect(decisionWrites).toBe(1);
  });

  test('phone visit inspector reports restricted and processing evidence without overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const restricted = { ...visitRow.entrySnapshot, media: { state: 'restricted' } };
    const processing = { ...visitRow.exitSnapshot, media: { state: 'processing' } };
    const expired = {
      ...visitRow.entrySnapshot,
      ts: '2026-04-14T04:30:00.000Z',
      imageUrl: '/web-api/media/alerts/expired-alert/preview',
      media: { state: 'expired', owner: 'alerts', ref: 'expired-alert' },
    };
    await installBrowserStubs(page);
    await mockLprApis(page, {
      visitDetailPayload: {
        ...visitRow,
        cameraName: 'VeryLongCameraNameWithoutSpaces'.repeat(6),
        snapshots: [restricted, processing, expired],
        entrySnapshot: restricted,
        exitSnapshot: processing,
        recording: {
          state: 'expired',
          owner: 'recordings',
          ref: 'expired-recording',
          url: '/web-api/media/recordings/expired-recording/clip',
        },
      },
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(
      inspector.getByText('Entry snapshot: Evidence is restricted for your role'),
    ).toBeVisible();
    await expect(inspector.getByText('Exit snapshot: Evidence is still processing')).toBeVisible();
    await expect(inspector.getByText('Link expired', { exact: true })).toBeVisible();
    await expect(inspector.locator('a[href*="expired"]')).toHaveCount(0);
    await expect(inspector.locator('img')).toHaveCount(0);
    expect(await inspector.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    const button = inspector.getByRole('button', { name: 'Authorized by manager', exact: true });
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
    await button.click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm visit decision' });
    await expect(confirmation).toBeVisible();
    expect(
      await confirmation.evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
  });

  test('visit evidence trail reports expired and unavailable owner states accurately', async ({
    page,
  }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, {
      visitDetailPayload: {
        ...visitRow,
        entrySnapshot: {
          ...visitRow.entrySnapshot,
          imageUrl: '/web-api/media/alerts/expired-entry/preview',
          media: { state: 'expired', owner: 'alerts', ref: 'expired-entry' },
        },
        exitSnapshot: {
          ...visitRow.exitSnapshot,
          imageUrl: '/web-api/media/alerts/missing-exit/preview',
          media: { state: 'unavailable', owner: 'alerts', ref: 'missing-exit' },
        },
        recording: {
          state: 'expired',
          owner: 'recordings',
          ref: 'expired-recording',
          url: '/web-api/media/recordings/expired-recording/clip',
        },
      },
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(
      inspector.getByText('Entry snapshot: Link expired', { exact: true }),
    ).toBeVisible();
    await expect(
      inspector.getByText('Exit snapshot: Evidence is not available', { exact: true }),
    ).toBeVisible();
    await expect(inspector.getByText('Recording: Link expired', { exact: true })).toBeVisible();
  });

  test('snapshot image failures update evidence badges without changing owner media state', async ({
    page,
  }) => {
    const entrySnapshot = {
      ...visitRow.entrySnapshot,
      media: { state: 'available', owner: 'alerts', ref: 'entry-forbidden' },
    };
    const exitSnapshot = {
      ...visitRow.exitSnapshot,
      media: { state: 'available', owner: 'alerts', ref: 'exit-missing' },
    };
    const visitDetail = {
      ...visitRow,
      entrySnapshot,
      exitSnapshot,
      snapshots: [entrySnapshot, exitSnapshot],
    };
    const lprWrites: string[] = [];
    page.on('request', (request) => {
      if (
        new URL(request.url()).pathname.startsWith('/web-api/lpr/visit-sessions/') &&
        request.method() !== 'GET'
      ) {
        lprWrites.push(`${request.method()} ${new URL(request.url()).pathname}`);
      }
    });
    await installBrowserStubs(page);
    await mockLprApis(page, { visitDetailPayload: visitDetail });
    await page.route('**/web-api/media/alerts/entry-forbidden/preview', (route) =>
      route.fulfill({ status: 403 }),
    );
    await page.route('**/web-api/media/alerts/exit-missing/preview', (route) =>
      route.fulfill({ status: 404 }),
    );
    await seedLocalSession(page.context(), 'admin');
    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    const inspector = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(
      inspector.getByText('Entry snapshot: Evidence is not available', { exact: true }),
    ).toBeVisible();
    await expect(
      inspector.getByText('Exit snapshot: Evidence is not available', { exact: true }),
    ).toBeVisible();
    expect(entrySnapshot.media.state).toBe('available');
    expect(exitSnapshot.media.state).toBe('available');
    expect(lprWrites).toEqual([]);
  });

  for (const locale of ['en', 'ar'] as const) {
    test(`${locale} policy dialogs restore the actual Add and Edit opener on every close route`, async ({
      page,
    }) => {
      const labels = LNPR_MESSAGES[locale].lnpr;
      let policyWrites = 0;
      await installBrowserStubs(page);
      await mockLprApis(page, {
        onPolicySave: () => {
          policyWrites += 1;
        },
      });
      await seedLocalSession(page.context(), 'admin');
      await page.goto(`/${locale}/lnpr`, { waitUntil: 'domcontentloaded' });

      const add = page.getByRole('button', { name: labels.dashboard.configurePolicy, exact: true });
      const tableEdit = page
        .getByRole('row', { name: /DL10CV8821/i })
        .getByTitle(labels.ledger.actionTitles.configurePolicy);
      const dialog = page.getByRole('dialog', { name: labels.policyDialog.title, exact: true });
      for (const opener of [add, tableEdit]) {
        for (const close of ['escape', 'cancel', 'save']) {
          await opener.focus();
          await page.keyboard.press('Enter');
          await expect(dialog.getByLabel(labels.policyDialog.vehicleNumber)).toBeFocused();
          if (close === 'escape') {
            await page.keyboard.press('Escape');
          } else if (close === 'cancel') {
            await dialog.getByRole('button', { name: labels.policyDialog.cancel, exact: true }).click();
          } else {
            await dialog.getByLabel(labels.policyDialog.vehicleNumber).fill('DL10CV8821');
            await dialog.getByRole('button', { name: labels.policyDialog.save, exact: true }).click();
          }
          await expect(dialog).not.toBeVisible();
          await expect(opener).toBeFocused();
        }
      }
      expect(policyWrites).toBe(2);

      await page.getByRole('row', { name: /DL10CV8821/i }).click();
      const inspector = page.getByRole('dialog', { name: labels.inspector.title, exact: true });
      const inspectorEdit = inspector.getByRole('button', {
        name: labels.inspector.configurePolicy,
        exact: true,
      });
      await inspectorEdit.click();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(inspectorEdit).toBeFocused();

      await inspectorEdit.click();
      await inspectorEdit.evaluate((button: HTMLButtonElement) => {
        button.disabled = true;
      });
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(inspector).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(inspector).not.toBeVisible();

      await add.click();
      const pageRoot = page.getByTestId('lpr-policy-inventory').locator('..');
      await add.evaluate((button) => button.remove());
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(pageRoot).toBeFocused();
      expect(policyWrites).toBe(2);
    });
  }

  test('manual unseen plates can be added as policies from the dashboard', async ({ page }) => {
    let savedPolicy: Record<string, unknown> | null = null;

    await installBrowserStubs(page);
    await mockLprApis(page, {
      onPolicySave: (body) => {
        savedPolicy = body;
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('button', { name: 'Add plate policy' }).click();
    await page.getByLabel('Vehicle number').fill('ka01aa1234');
    await page.getByRole('combobox', { name: 'Policy type' }).click();
    await page.getByRole('option', { name: 'Allowed vehicle' }).click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();

    expect(savedPolicy).toMatchObject({
      plateText: 'KA01AA1234',
      alertOnDetection: false,
      automateGateAccess: true,
      restrictEntry: false,
    });
  });

  test('existing vehicle policy edits use the policy id instead of creating duplicates', async ({
    page,
  }) => {
    const savedRequestCapture: {
      value: { method: string; url: string; body: Record<string, unknown> } | null;
    } = { value: null };

    await installBrowserStubs(page);
    await mockLprApis(page, {
      policiesPayload: {
        data: [
          {
            id: 'policy-allowed-1',
            plateText: 'DL10CV8821',
            normalizedPlateText: 'DL10CV8821',
            mode: 'auto_allow',
            enabled: true,
            alertOnDetection: false,
            automateGateAccess: true,
            restrictEntry: false,
          },
        ],
      },
      onPolicySave: (body, request) => {
        savedRequestCapture.value = { method: request.method(), url: request.url(), body };
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByRole('row', { name: /DL10CV8821/i }).getByText('Allowed vehicle'),
    ).toBeVisible();
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const edit = page.getByRole('button', { name: 'Restrict Entry' });
    await edit.click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();
    await expect(page.getByRole('dialog', { name: 'Configure vehicle policy' })).not.toBeVisible();
    await expect(edit).toBeFocused();

    expect(savedRequestCapture.value).toMatchObject({
      method: 'PUT',
      body: {
        plateText: 'DL10CV8821',
        alertOnDetection: true,
        automateGateAccess: false,
        restrictEntry: true,
      },
    });
    expect(savedRequestCapture.value?.url).toContain(
      '/web-api/lpr/vehicle-policies/policy-allowed-1',
    );
  });

  test('authorized users see distinct watchlist, policy, and visit-state semantics in the inspector', async ({
    page,
  }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, {
      ledgerPayload: {
        data: [semanticVisitRow],
        meta: { page: 1, limit: 20, total: 1 },
      },
      visitDetailPayload: semanticVisitRow,
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    const semanticRow = page.getByRole('row', { name: /MH12AB7777/i });
    await expect(semanticRow.getByText(formatLnprStatusLabel('whitelisted'))).toBeVisible();
    await expect(semanticRow.getByText(formatLprPolicyLabel('monitor'))).toBeVisible();
    await expect(semanticRow.getByText('Inside site')).toBeVisible();
    await semanticRow.click();
    const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });

    await expect(inspectorSheet).toBeVisible();
    await expect(inspectorSheet.getByText(formatLnprStatusLabel('whitelisted'))).toBeVisible();
    await expect(inspectorSheet.getByText(formatLprPolicyLabel('monitor'))).toBeVisible();
    await expect(inspectorSheet.getByText('Inside site', { exact: true }).first()).toBeVisible();
    await expect(inspectorSheet.getByText('Session state', { exact: true })).toBeVisible();
    await expect(page.getByText('Exit pending')).toBeVisible();
  });

  test('authorized users keep partial snapshot and recording evidence visible', async ({
    page,
  }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, {
      ledgerPayload: {
        data: [partialEvidenceVisitRow],
        meta: { page: 1, limit: 20, total: 1 },
      },
      visitDetailPayload: partialEvidenceVisitRow,
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('row', { name: /DL10CV7777/i }).click();
    const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });

    await expect(inspectorSheet).toBeVisible();
    await expect(inspectorSheet.getByText('Snapshots')).toBeVisible();
    await expect(inspectorSheet.getByText('Entry snapshot: Evidence available')).toBeVisible();
    await expect(inspectorSheet.getByText('Recordings')).toBeVisible();
    await expect(
      inspectorSheet.getByText(
        'Recording received from AI service. Open it in a new tab or download it for evidence retention.',
      ),
    ).toBeVisible();
    await expect(inspectorSheet.getByRole('link', { name: 'Play recording' })).toHaveCount(0);
    await expect(inspectorSheet.getByRole('link', { name: 'Download recording' })).toHaveCount(0);
  });

  test('shows the empty authorized state when no cameras are LPR-enabled', async ({ page }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, {
      camerasPayload: {
        data: [
          {
            id: 'tenant-demo-cam-01',
            cameraId: 'cam-01',
            name: 'Gate Camera 01',
            agentId: 'agent-01',
            permitted: true,
            lnprEnabled: false,
            gateControlEnabled: false,
          },
        ],
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('No LPR-enabled cameras yet')).toBeVisible();
    await expect(page.getByText('Enable LPR for cameras in Site Topology')).toBeVisible();
  });

  test('unauthorized users are blocked from the LPR page', async ({ page }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, { accessSummary: noLnprAccessSummary });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/en\/?$/);
    await expect(page.getByText('LPR visit ledger')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'LPR' })).toHaveCount(0);
  });

  test('read-only users can review visits but cannot submit LPR actions', async ({ page }) => {
    const decisionWrites: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/web-api/lpr/visit-sessions/') && request.method() !== 'GET') {
        decisionWrites.push(`${request.method()} ${url.pathname}`);
      }
    });
    await installBrowserStubs(page);
    await mockLprApis(page, { accessSummary: readOnlySummary });
    await seedLocalSession(page.context(), 'operator');

    await page.goto('/en/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('LPR visit ledger')).toBeVisible();
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(inspectorSheet).toBeVisible();
    await expect(inspectorSheet.getByRole('button', { name: 'Alert on Detection' })).toBeDisabled();
    await expect(inspectorSheet.getByRole('button', { name: 'Allow Entry' })).toBeDisabled();
    await expect(inspectorSheet.getByRole('button', { name: 'Restrict Entry' })).toBeDisabled();
    for (const decision of [
      'Denied entry',
      'Authorized once',
      'Authorized by manager',
      'False read',
      'Escalated',
      'Resolved',
    ]) {
      await expect(
        inspectorSheet.getByRole('button', { name: decision, exact: true }),
      ).toBeDisabled();
    }
    await expect(
      inspectorSheet.getByRole('button', { name: 'Flag to authorities' }),
    ).toBeDisabled();
    await expect(
      inspectorSheet.getByRole('button', { name: 'Add visit log' }).first(),
    ).toBeDisabled();
    expect(decisionWrites).toEqual([]);
  });
});

for (const locale of ['en', 'ar'] as const) {
  test(`${locale} missing LPR resource names never become machine labels`, async ({ page }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, { ledgerPayload: { data: [{ ...visitRow,
      cameraName: '', cameraId: 'raw-camera-reference', zoneName: '', zoneId: 'raw-zone-reference',
    }], meta: { page: 1, limit: 20, total: 1 } } });
    await seedLocalSession(page.context(), 'admin');
    await page.goto(`/${locale}/lnpr`, { waitUntil: 'domcontentloaded' });
    const row = page.getByRole('row', { name: /DL10CV8821/i });
    await expect(row).toContainText(locale === 'ar' ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable');
    await expect(row).toContainText(locale === 'ar' ? 'اسم المنطقة غير متاح' : 'Zone name unavailable');
    await expect(row).not.toContainText(/raw-(camera|zone)-reference/);
  });

  test(`${locale} rejected vehicle policy keeps the draft and hides backend errors`, async ({ page }) => {
    const labels = LNPR_MESSAGES[locale].lnpr;
    await installBrowserStubs(page);
    await mockLprApis(page);
    await page.route('**/web-api/lpr/vehicle-policies', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      await route.fulfill({ status: 400, json: { message: 'SCHEMA_INTERNAL: tenant.secret.raw_field' } });
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto(`/${locale}/lnpr`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: labels.dashboard.configurePolicy, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: labels.policyDialog.title, exact: true });
    await dialog.getByLabel(labels.policyDialog.vehicleNumber).fill('KA01AA1234');
    await dialog.getByRole('button', { name: labels.policyDialog.save, exact: true }).click();
    await expect(page.getByText(labels.toasts.policyRejectedDescription, { exact: true })).toBeVisible();
    await expect(dialog.getByLabel(labels.policyDialog.vehicleNumber)).toHaveValue('KA01AA1234');
    await expect(page.locator('body')).not.toContainText('SCHEMA_INTERNAL');
  });
}
