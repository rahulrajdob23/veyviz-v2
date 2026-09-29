import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import fs from 'node:fs/promises';
import { formatLprPolicyLabel, formatLnprStatusLabel } from '@/lib/lnpr';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

function createAccessSummary(permissions: string[]) {
  return {
    principalType: 'user' as const,
    principalIds: ['e2e-admin'],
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
  },
  exitSnapshot: undefined,
  snapshots: [
    {
      tag: 'entry',
      ts: '2026-04-14T04:30:00.000Z',
      imageUrl: 'https://example.test/images/partial-entry.jpg',
    },
  ],
  recording: {
    url: 'https://example.test/recordings/partial.mp4',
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

  await page.route('**/web-api/analytics/lpr-visit-sessions/*', async (route) => {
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
    currentVisitDetail = {
      ...currentVisitDetail,
      operatorActions: [
        {
          id: `decision-${operatorActions.length + 1}`,
          action: 'visit_decision',
          decision: body.decision,
          approvalNote: body.approvalNote,
          createdAt: '2026-04-14T05:10:00.000Z',
          approvedByName: 'operator@example.test',
        },
        ...operatorActions,
      ],
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentVisitDetail),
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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Total visits')).toBeVisible();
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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });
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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });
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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('No LPR visit sessions matched the active filters.')).toBeVisible();
    await expect(page.getByText('Total visits')).toBeVisible();
    await expect(page.getByText(/^0$/).first()).toBeVisible();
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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('row', { name: /DL10CV8821/i }).click();

    await page.getByRole('button', { name: 'Alert on Detection' }).click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();
    await expect(page.getByRole('dialog', { name: 'Configure vehicle policy' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Gate automation scaffold' }).click();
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

  test('authorized users record visit decisions without changing vehicle policy', async ({
    page,
  }) => {
    let savedPolicyCount = 0;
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
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(inspectorSheet.getByText('Vehicle policy', { exact: true })).toBeVisible();
    await expect(inspectorSheet.getByText('Visit decision', { exact: true })).toBeVisible();
    for (const label of [
      'Denied entry',
      'Authorized once',
      'Authorized by manager',
      'False read',
      'Escalated',
      'Resolved',
    ]) {
      await expect(inspectorSheet.getByRole('button', { name: label })).toBeVisible();
    }
    page.once('dialog', (dialog) => dialog.dismiss());
    await inspectorSheet.getByRole('button', { name: 'Denied entry' }).click();
    expect(savedDecisionCapture.value).toBeNull();
    let releaseDecision!: () => void;
    const decisionWait = new Promise<void>((resolve) => {
      releaseDecision = resolve;
    });
    await page.route('**/web-api/lpr/visit-sessions/*/decision', async (route) => {
      await decisionWait;
      await route.fallback();
    });
    page.once('dialog', (dialog) => dialog.accept());
    await inspectorSheet.getByRole('button', { name: 'Denied entry' }).click();
    await expect(inspectorSheet.getByRole('button', { name: 'Saving...' })).toHaveCount(1);
    await expect(inspectorSheet.getByRole('button', { name: 'Authorized once' })).toBeDisabled();
    releaseDecision();
    await expect.poll(() => savedDecisionCapture.value).not.toBeNull();

    expect(savedDecisionCapture.value).toMatchObject({
      body: {
        decision: 'denied_entry',
        approvalNote: 'Denied entry',
      },
    });
    expect(savedDecisionCapture.value?.url).toContain(
      '/web-api/lpr/visit-sessions/visit-1/decision',
    );
    expect(savedPolicyCount).toBe(0);
    await expect(inspectorSheet.getByText('Decision history')).toBeVisible();
    await expect(inspectorSheet.getByText('operator@example.test')).toBeVisible();
  });

  test('manual unseen plates can be added as policies from the dashboard', async ({ page }) => {
    let savedPolicy: Record<string, unknown> | null = null;

    await installBrowserStubs(page);
    await mockLprApis(page, {
      onPolicySave: (body) => {
        savedPolicy = body;
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByRole('row', { name: /DL10CV8821/i }).getByText('Allowed vehicle'),
    ).toBeVisible();
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    await page.getByRole('button', { name: 'Restrict Entry' }).click();
    await page.getByRole('button', { name: 'Save vehicle policy' }).click();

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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await page.getByRole('row', { name: /DL10CV7777/i }).click();
    const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });

    await expect(inspectorSheet).toBeVisible();
    await expect(inspectorSheet.getByText('Snapshots')).toBeVisible();
    await expect(inspectorSheet.getByText('Entry snapshot attached')).toBeVisible();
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

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('No LPR-enabled cameras yet')).toBeVisible();
    await expect(page.getByText('Enable LPR for cameras in Site Topology')).toBeVisible();
  });

  test('unauthorized users are blocked from the LPR page', async ({ page }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, { accessSummary: noLnprAccessSummary });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'LPR access denied' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'LPR Monitor' })).toHaveCount(0);
  });

  test('read-only users can review visits but cannot manage policy actions', async ({ page }) => {
    await installBrowserStubs(page);
    await mockLprApis(page, { accessSummary: readOnlySummary });
    await seedLocalSession(page.context(), 'operator');

    await page.goto('/lnpr', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('LPR visit ledger')).toBeVisible();
    await page.getByRole('row', { name: /DL10CV8821/i }).click();
    const inspectorSheet = page.getByRole('dialog', { name: 'Visit inspector' });
    await expect(inspectorSheet).toBeVisible();
    await expect(inspectorSheet.getByRole('button', { name: 'Alert on Detection' })).toBeDisabled();
    await expect(
      inspectorSheet.getByRole('button', { name: 'Gate automation scaffold' }),
    ).toBeDisabled();
    await expect(inspectorSheet.getByRole('button', { name: 'Restrict Entry' })).toBeDisabled();
    await expect(
      inspectorSheet.getByRole('button', { name: 'Flag to authorities' }),
    ).toBeDisabled();
    await expect(
      inspectorSheet.getByRole('button', { name: 'Add visit log' }).first(),
    ).toBeDisabled();
  });
});
