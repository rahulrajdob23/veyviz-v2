import { expect, test, type Locator, type Page } from '@playwright/test';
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

const liveAccessSummary = createAccessSummary([
  'analytics.lnpr.read',
  'camera.streams.read',
  'camera.ptz.control',
]);
const DEFAULT_TEST_TENANT_ID = process.env.E2E_DEFAULT_TENANT ?? 'master';

function tenantScopedStreamPath(
  body: Record<string, unknown>,
  variant: 'sd' | 'sd_h264' | 'hd_source' | 'hd_hevc',
) {
  const tenantId =
    typeof body.tenantId === 'string' && body.tenantId.trim()
      ? body.tenantId.trim()
      : DEFAULT_TEST_TENANT_ID;
  return `tenants/${tenantId}/agents/${body.agentId}/${body.cameraId}/${variant}`;
}

async function installLiveBrowserStubs(
  page: Page,
  options?: {
    bytesReceived?: number;
    bytesReceivedStep?: number;
    framesDecoded?: number;
    framesPerSecond?: number;
  },
) {
  const bytesReceived = options?.bytesReceived ?? 2048;
  const bytesReceivedStep = options?.bytesReceivedStep ?? 0;
  const framesDecoded = options?.framesDecoded ?? 60;
  const framesPerSecond = options?.framesPerSecond ?? 30;

  await page.addInitScript(
    ({ bytesReceived, bytesReceivedStep, framesDecoded, framesPerSecond }) => {
      const liveWindow = window as Window &
        typeof globalThis & {
          __veyvizWsConnections?: Array<{ url: string; protocols: string[] }>;
          __veyvizPeerConnections?: Array<{
            closed: boolean;
            localDescription?: string;
            remoteDescription?: string;
          }>;
        };
      liveWindow.__veyvizWsConnections = [];
      liveWindow.__veyvizPeerConnections = [];

      class FakeWebSocket {
        readyState = 0;
        onopen: ((event: Event) => void) | null = null;
        onclose: ((event: CloseEvent) => void) | null = null;
        onmessage: ((event: MessageEvent) => void) | null = null;
        onerror: ((event: Event) => void) | null = null;

        constructor(url?: string | URL, protocols?: string | string[]) {
          liveWindow.__veyvizWsConnections?.push({
            url: String(url ?? ''),
            protocols: Array.isArray(protocols) ? protocols : protocols ? [protocols] : [],
          });
          window.setTimeout(() => {
            this.readyState = 1;
            this.onopen?.(new Event('open'));
          }, 20);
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
        iceGatheringState = 'complete';
        oniceconnectionstatechange: (() => void) | null = null;
        onconnectionstatechange: (() => void) | null = null;
        private statsCallCount = 0;
        private readonly record = {
          closed: false,
          localDescription: '',
          remoteDescription: '',
        };

        constructor() {
          liveWindow.__veyvizPeerConnections?.push(this.record);
        }

        addEventListener() {}
        removeEventListener() {}
        addTransceiver() {}
        async createOffer() {
          return { type: 'offer', sdp: 'v=0\r\n' };
        }
        async setLocalDescription(description?: RTCSessionDescriptionInit) {
          this.record.localDescription = description?.sdp ?? '';
        }
        async setRemoteDescription(description?: RTCSessionDescriptionInit) {
          if (!description?.sdp?.trimStart().startsWith('v=')) {
            throw new Error('Invalid SDP answer');
          }
          this.record.remoteDescription = description.sdp;
          this.iceConnectionState = 'connected';
          this.connectionState = 'connected';
          this.oniceconnectionstatechange?.();
          this.onconnectionstatechange?.();
        }
        async getStats() {
          this.statsCallCount += 1;
          const currentBytes = bytesReceived + bytesReceivedStep * this.statsCallCount;
          const currentFrames =
            framesDecoded +
            (framesPerSecond > 0
              ? Math.max(0, this.statsCallCount - 1) * Math.max(1, Math.round(framesPerSecond))
              : 0);
          return new Map([
            [
              'video',
              {
                type: 'inbound-rtp',
                kind: 'video',
                bytesReceived: currentBytes,
                framesDecoded: currentFrames,
                packetsLost: 0,
                framesPerSecond,
              },
            ],
          ]);
        }
        close() {
          this.record.closed = true;
          this.iceConnectionState = 'closed';
          this.connectionState = 'closed';
        }
      }

      liveWindow.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
      (window as Window & typeof globalThis).RTCPeerConnection =
        FakeRTCPeerConnection as unknown as typeof RTCPeerConnection;
    },
    { bytesReceived, bytesReceivedStep, framesDecoded, framesPerSecond },
  );
}

type MockLiveCamera = {
  id: string;
  agentId: string;
  cameraId: string;
  zoneId?: string;
  name: string;
  site: string;
  status: 'online' | 'offline' | 'error';
  fps: number;
  alertCount: number;
  streams: {
    sd: string;
    sdH264?: string;
    hd?: string;
  };
  snapshotUrl?: string;
  rtspUrl: string;
};

async function mockLiveApis(
  page: Page,
  options?: {
    cameraCount?: number;
    cameras?: MockLiveCamera[];
    sites?: Array<{ id: string; name: string }>;
    hdAvailable?: (camera: { agentId: string; cameraId: string }) => boolean;
    includeSnapshotUrl?: boolean;
    streamCapabilities?: Record<string, unknown>;
    onLiveCredentials?: () => Promise<void>;
    onStreamToken?: (url: URL) => void;
    onLiveCameras?: (url: URL) => void;
  },
) {
  const cameraCount = options?.cameraCount ?? 2;
  const cameras: MockLiveCamera[] =
    options?.cameras ??
    Array.from({ length: cameraCount }, (_, index) => {
      const number = String(index + 1).padStart(2, '0');
      const cameraId = `cam-${number}`;
      return {
        id: `agent-01-${cameraId}`,
        agentId: 'agent-01',
        cameraId,
        zoneId: 'zone-1',
        name: `Gate Camera ${number}`,
        site: 'Main Site',
        status: 'online',
        fps: 15,
        alertCount: 0,
        streams: {
          sd: `https://example.test/whep/agents/agent-01/${cameraId}/sd`,
          sdH264: `https://example.test/whep/agents/agent-01/${cameraId}/sd_h264`,
          hd: `https://example.test/whep/agents/agent-01/${cameraId}/hd_hevc`,
        },
        snapshotUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
        rtspUrl: `rtsp://example.test/${cameraId}`,
      };
    });
  const sites = options?.sites ?? [{ id: 'main', name: 'Main Site' }];

  await page.route('**/web-api/iam/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(liveAccessSummary),
    });
  });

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

  await page.route('**/web-api/live/cameras*', async (route) => {
    const url = new URL(route.request().url());
    options?.onLiveCameras?.(url);
    const selectedSiteId = url.searchParams.get('siteId')?.trim();
    const sourceRows = selectedSiteId
      ? cameras.filter((camera) => camera.site === selectedSiteId)
      : cameras;
    const rows = sourceRows.map((camera) => {
      const row =
        options?.includeSnapshotUrl === false
          ? Object.fromEntries(Object.entries(camera).filter(([key]) => key !== 'snapshotUrl'))
          : camera;
      const hdAvailable = options?.hdAvailable?.({
        agentId: camera.agentId,
        cameraId: camera.cameraId,
      });
      if (hdAvailable !== false) {
        return options?.streamCapabilities
          ? {
              ...row,
              streamCapabilities: options.streamCapabilities,
            }
          : row;
      }
      return {
        ...row,
        ...(options?.streamCapabilities ? { streamCapabilities: options.streamCapabilities } : {}),
        streams: {
          ...camera.streams,
          hd: undefined,
        },
      };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: rows }),
    });
  });

  await page.route('**/web-api/agents*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{ id: 'agent-01', name: 'Agent 01', lastSeen: Date.now(), siteId: 'main' }],
      }),
    });
  });

  await page.route('**/web-api/cameras/registry*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: cameras.map((camera) => ({
          id: camera.id,
          name: camera.name,
          agentId: camera.agentId,
          cameraId: camera.cameraId,
          zoneId: camera.zoneId,
          site: camera.site ?? '',
          streamStatus: camera.status === 'online' ? 'up' : 'down',
          permitted: true,
          rtspUrl: camera.rtspUrl ?? '',
        })),
      }),
    });
  });

  await page.route('**/web-api/sites*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: sites }),
    });
  });

  await page.route('**/web-api/zones*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'zone-1', name: 'Gate' }] }),
    });
  });

  await page.route('**/web-api/ws-ticket*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ticket: 'live-ticket' }),
    });
  });

  await page.route('**/web-api/live/credentials*', async (route) => {
    await options?.onLiveCredentials?.();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ iceServers: [] }),
    });
  });

  await page.route('**/web-api/live/stream-token*', async (route) => {
    options?.onStreamToken?.(new URL(route.request().url()));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'stream-token' }),
    });
  });
}

type SdH264LeaseEvent = {
  method: string;
  leaseId: string;
  agentId?: unknown;
  cameraId?: unknown;
  reason?: unknown;
  body: Record<string, unknown>;
};

async function mockSdH264LeaseApis(page: Page, events: SdH264LeaseEvent[]) {
  let sequence = 0;
  const leaseCamera = new Map<string, { agentId?: unknown; cameraId?: unknown }>();

  await page.route('**/web-api/live/sd-h264-leases', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    const leaseId = `sdh-${++sequence}`;
    leaseCamera.set(leaseId, { agentId: body.agentId, cameraId: body.cameraId });
    events.push({
      method: 'POST',
      leaseId,
      agentId: body.agentId,
      cameraId: body.cameraId,
      reason: body.reason,
      body,
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leaseId,
        state: 'active',
        agentId: body.agentId,
        cameraId: body.cameraId,
        expiresAt: '2026-05-03T12:02:00.000Z',
        renewAfterMs: 30_000,
        activeLeaseCount: 1,
        playback: {
          sourceVariant: 'sd',
          targetVariant: 'sd_h264',
          sourcePath: tenantScopedStreamPath(body, 'sd'),
          targetPath: tenantScopedStreamPath(body, 'sd_h264'),
        },
      }),
    });
  });

  await page.route('**/web-api/live/sd-h264-leases/**', async (route) => {
    const url = new URL(route.request().url());
    const leaseId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const method = route.request().method();
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    const mapped = leaseCamera.get(leaseId) ?? {};
    events.push({
      method,
      leaseId,
      agentId: mapped.agentId,
      cameraId: mapped.cameraId,
      reason: body.reason,
      body,
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leaseId,
        state: method === 'DELETE' ? 'released' : 'active',
        agentId: mapped.agentId ?? 'agent-01',
        cameraId: mapped.cameraId ?? 'cam-01',
        expiresAt: '2026-05-03T12:02:00.000Z',
        renewAfterMs: 30_000,
        activeLeaseCount: method === 'DELETE' ? 0 : 1,
        playback: {
          sourceVariant: 'sd',
          targetVariant: 'sd_h264',
          sourcePath: '',
          targetPath: '',
        },
      }),
    });
  });
}

function requestedCameraIds(events: SdH264LeaseEvent[]) {
  return events
    .filter((event) => event.method === 'POST')
    .map((event) => String(event.cameraId ?? ''));
}

function webrtcPlayer(scope: Locator, suffix: string) {
  return scope.locator(`[data-testid="webrtc-player"][data-stream-suffix="${suffix}"]`);
}

function jpegPlayer(scope: Locator) {
  return scope.locator('[data-testid="sd-jpeg-player"]');
}

type HdLeaseEvent = {
  method: string;
  leaseId: string;
  leaseIds?: string[];
  agentId?: unknown;
  cameraId?: unknown;
  reason?: unknown;
  body: Record<string, unknown>;
};

async function mockViewerHdLeaseApis(
  page: Page,
  events: HdLeaseEvent[],
  options?: {
    postStatus?: number;
    postBody?: Record<string, unknown>;
    onPost?: (body: Record<string, unknown>) => void;
  },
) {
  let sequence = 0;
  const leaseCamera = new Map<string, { agentId?: unknown; cameraId?: unknown }>();

  await page.route('**/web-api/live/hd-leases', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    if (options?.postStatus && options.postStatus >= 400) {
      await route.fulfill({
        status: options.postStatus,
        contentType: 'application/json',
        body: JSON.stringify(
          options.postBody ?? {
            error: 'HD is unavailable while the backend prepares the stream.',
          },
        ),
      });
      return;
    }
    const leaseId = `lease-${++sequence}`;
    leaseCamera.set(leaseId, { agentId: body.agentId, cameraId: body.cameraId });
    options?.onPost?.(body);
    events.push({
      method: 'POST',
      leaseId,
      agentId: body.agentId,
      cameraId: body.cameraId,
      reason: body.reason,
      body,
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leaseId,
        state: 'active',
        agentId: body.agentId,
        cameraId: body.cameraId,
        expiresAt: '2026-05-03T12:02:00.000Z',
        renewAfterMs: 30_000,
        activeLeaseCount: 1,
        warmLeaseCount: 0,
        connectorDesired: true,
        controlSent: true,
        playback: {
          sourceVariant: 'hd_source',
          targetVariant: 'hd_hevc',
          sourcePath: tenantScopedStreamPath(body, 'hd_source'),
          targetPath: tenantScopedStreamPath(body, 'hd_hevc'),
        },
      }),
    });
  });

  await page.route('**/web-api/live/hd-leases/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/web-api/live/hd-leases/release-batch')) {
      const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
      const leaseIds = Array.isArray(body.leaseIds)
        ? body.leaseIds.filter((leaseId): leaseId is string => typeof leaseId === 'string')
        : [];
      events.push({
        method: 'POST_BATCH',
        leaseId: 'batch',
        leaseIds,
        reason: body.reason,
        body,
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          released: leaseIds.length,
          failed: 0,
          results: leaseIds.map((leaseId) => ({ leaseId, ok: true, status: 200 })),
        }),
      });
      return;
    }

    const leaseId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const method = route.request().method();
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    const mapped = leaseCamera.get(leaseId) ?? {};
    const released = method === 'DELETE' || (method === 'POST' && body.reason === 'page_unload');
    events.push({
      method,
      leaseId,
      agentId: mapped.agentId,
      cameraId: mapped.cameraId,
      reason: body.reason,
      body,
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leaseId,
        state: released ? 'released' : 'active',
        agentId: mapped.agentId ?? 'agent-01',
        cameraId: mapped.cameraId ?? 'cam-01',
        expiresAt: '2026-05-03T12:02:00.000Z',
        renewAfterMs: 30_000,
        activeLeaseCount: released ? 0 : 1,
        warmLeaseCount: 0,
        connectorDesired: !released,
        controlSent: true,
        playback: {
          sourceVariant: 'hd_source',
          targetVariant: 'hd_hevc',
          sourcePath: '',
          targetPath: '',
        },
      }),
    });
  });
}

test.describe('Live browser slice', () => {
  test('top-left site selector narrows Live cameras without cross-site leakage', async ({
    page,
  }) => {
    const liveCameraRequests: URL[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      sites: [
        { id: 'site-a', name: 'Site A' },
        { id: 'site-b', name: 'Site B' },
      ],
      cameras: [
        {
          id: 'agent-a-cam-01',
          agentId: 'agent-a',
          cameraId: 'cam-01',
          zoneId: 'zone-a',
          name: 'Site A Camera',
          site: 'site-a',
          status: 'online',
          fps: 15,
          alertCount: 0,
          streams: {
            sd: 'https://example.test/whep/agents/agent-a/cam-01/sd',
            sdH264: 'https://example.test/whep/agents/agent-a/cam-01/sd_h264',
            hd: 'https://example.test/whep/agents/agent-a/cam-01/hd_hevc',
          },
          snapshotUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
          rtspUrl: 'rtsp://example.test/cam-01',
        },
        {
          id: 'agent-b-cam-02',
          agentId: 'agent-b',
          cameraId: 'cam-02',
          zoneId: 'zone-b',
          name: 'Site B Camera',
          site: 'site-b',
          status: 'online',
          fps: 15,
          alertCount: 0,
          streams: {
            sd: 'https://example.test/whep/agents/agent-b/cam-02/sd',
            sdH264: 'https://example.test/whep/agents/agent-b/cam-02/sd_h264',
            hd: 'https://example.test/whep/agents/agent-b/cam-02/hd_hevc',
          },
          snapshotUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
          rtspUrl: 'rtsp://example.test/cam-02',
        },
      ],
      onLiveCameras: (url) => liveCameraRequests.push(url),
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Site A Camera')).toBeVisible();
    await expect(page.getByText('Site B Camera')).toBeVisible();

    await page.getByRole('combobox').first().click();
    await page.getByRole('option', { name: 'Site A' }).click();

    await expect
      .poll(
        () =>
          liveCameraRequests.some(
            (url) =>
              url.pathname.endsWith('/web-api/live/cameras') &&
              url.searchParams.get('siteId') === 'site-a',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
    await expect(page.getByText('Site A Camera')).toBeVisible();
    await expect(page.getByText('Site B Camera')).toHaveCount(0);
  });

  test('main Live opens SD-only without starting hidden viewer HD', async ({ page }) => {
    let hiddenHdRequests = 0;
    let legacyHdRequests = 0;
    let sdWhepRequests = 0;
    let rawSdWhepRequests = 0;
    let forbiddenViewerStreams = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await page.route('**/web-api/live/hd-leases', async (route) => {
      hiddenHdRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ leaseId: 'unexpected-hidden-hd' }),
      });
    });
    await page.route('**/web-api/live/hd', async (route) => {
      legacyHdRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      const pathname = new URL(url).pathname;
      if (pathname.endsWith('/sd/whep')) {
        sdWhepRequests += 1;
      }
      if (pathname.endsWith('/sd')) {
        rawSdWhepRequests += 1;
      }
      if (/\/web-api\/live\/whep\/[^?#]*(?:hd_hevc|hd_source|hd_ai)(?:[/?#]|$)/.test(url)) {
        forbiddenViewerStreams += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('grid', { name: 'Camera grid' })).toBeVisible();
    await expect(page.getByText('Gate Camera 01')).toBeVisible();
    await expect(page.getByText('Gate Camera 02')).toBeVisible();
    await expect.poll(() => sdWhepRequests, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
    expect(rawSdWhepRequests).toBe(0);
    await expect.poll(() => hiddenHdRequests, { timeout: 1_500 }).toBe(0);
    await expect.poll(() => legacyHdRequests, { timeout: 1_500 }).toBe(0);
    await expect.poll(() => forbiddenViewerStreams, { timeout: 1_500 }).toBe(0);
  });

  test('viewport visibility drives SD H264 demand as the live grid scrolls', async ({ page }) => {
    const sdH264Events: SdH264LeaseEvent[] = [];
    const sdH264WhepRequestsByCamera = new Map<string, number>();

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      cameraCount: 12,
      streamCapabilities: {
        sd: {
          codec: 'h265',
          ready: true,
          browserPlayable: false,
          preferredPlayback: 'whep',
          fallbackPlayback: 'mqtt_jpeg',
          requiresPlaybackProbe: true,
        },
      },
    });
    await mockSdH264LeaseApis(page, sdH264Events);
    await page.route('**/web-api/live/whep/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      const match = pathname.match(/\/agents\/agent-01\/([^/]+)\/sd_h264(?:\/whep)?$/);
      if (match) {
        const cameraId = decodeURIComponent(match[1]);
        sdH264WhepRequestsByCamera.set(
          cameraId,
          (sdH264WhepRequestsByCamera.get(cameraId) ?? 0) + 1,
        );
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const grid = page.getByRole('grid', { name: 'Camera grid' });
    await expect(grid).toBeVisible();
    await expect(page.getByText('Gate Camera 01')).toBeVisible();
    await expect
      .poll(() => requestedCameraIds(sdH264Events).includes('cam-01'), { timeout: 8_000 })
      .toBe(true);
    expect(requestedCameraIds(sdH264Events)).not.toContain('cam-12');
    expect(sdH264WhepRequestsByCamera.has('cam-12')).toBe(false);

    await grid.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    await page.getByText('Gate Camera 12').scrollIntoViewIfNeeded({ timeout: 10_000 });
    await expect(page.getByText('Gate Camera 12')).toBeInViewport({ timeout: 10_000 });
    await expect
      .poll(() => requestedCameraIds(sdH264Events).includes('cam-12'), { timeout: 10_000 })
      .toBe(true);
    await expect
      .poll(
        () =>
          sdH264Events.some(
            (event) =>
              event.method === 'DELETE' &&
              event.cameraId === 'cam-01' &&
              event.reason === 'route_changed',
          ),
        { timeout: 8_000 },
      )
      .toBe(true);
  });

  test('temporary JPEG fallback upgrades back to SD H264 WHEP when it appears late', async ({
    page,
  }) => {
    const sdH264Events: SdH264LeaseEvent[] = [];
    let sdH264WhepRequests = 0;
    let allowSdH264Whep = false;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      streamCapabilities: {
        sd: {
          codec: 'h265',
          ready: true,
          browserPlayable: false,
          preferredPlayback: 'whep',
          fallbackPlayback: 'mqtt_jpeg',
          requiresPlaybackProbe: true,
        },
      },
    });
    await mockSdH264LeaseApis(page, sdH264Events);
    await page.route('**/web-api/live/whep/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.includes('/sd_h264')) {
        sdH264WhepRequests += 1;
        if (!allowSdH264Whep) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'no stream is available' }),
          });
          return;
        }
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await expect.poll(() => sdH264WhepRequests, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Boolean(
              (
                window as Window & {
                  __veyvizWsConnections?: Array<{ url: string; protocols: string[] }>;
                }
              ).__veyvizWsConnections?.some(
                (connection) =>
                  connection.url.includes('/ws/sd?') && connection.url.includes('cameraId=cam-01'),
              ),
            ),
          ),
        { timeout: 10_000 },
      )
      .toBe(true);

    allowSdH264Whep = true;
    await expect.poll(() => sdH264WhepRequests, { timeout: 12_000 }).toBeGreaterThanOrEqual(2);
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            (
              window as Window & {
                __veyvizPeerConnections?: Array<{ closed: boolean }>;
              }
            ).__veyvizPeerConnections?.some((connection) => !connection.closed),
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    expect(requestedCameraIds(sdH264Events)).toContain('cam-01');
  });

  test('hidden browser tab keeps visible stream demand during grace window', async ({ page }) => {
    const sdH264Events: SdH264LeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      streamCapabilities: {
        sd: {
          codec: 'h265',
          ready: true,
          browserPlayable: false,
          preferredPlayback: 'whep',
          fallbackPlayback: 'mqtt_jpeg',
          requiresPlaybackProbe: true,
        },
      },
    });
    await mockSdH264LeaseApis(page, sdH264Events);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await expect
      .poll(() => requestedCameraIds(sdH264Events).includes('cam-01'), { timeout: 8_000 })
      .toBe(true);

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(4_000);

    expect(
      sdH264Events.some(
        (event) =>
          event.method === 'DELETE' &&
          event.cameraId === 'cam-01' &&
          event.reason === 'route_changed',
      ),
    ).toBe(false);
  });

  test('leaving Live during playback startup does not surface abort page errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    let releaseCredentials: (() => void) | undefined;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      onLiveCredentials: () =>
        new Promise<void>((resolve) => {
          releaseCredentials = resolve;
        }),
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    page.on('pageerror', (error) => {
      pageErrors.push(error.message);
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Gate Camera 01')).toBeVisible();
    await page.getByRole('link', { name: 'Dashboard' }).first().click();
    await expect(page).toHaveURL(/\/en\/?$/);

    releaseCredentials?.();
    await page.waitForTimeout(500);

    expect(pageErrors).toEqual([]);
  });

  test('cached poster frame is shown instead of a black startup panel', async ({ page }) => {
    const posterDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mNk+M9Qz0AEYBxVSFIAAA6QAQfDTSz6AAAAAElFTkSuQmCC';

    await page.addInitScript((posterDataUrl) => {
      window.sessionStorage.setItem(
        'veyviz-live-poster:agent-01:cam-01:sd',
        JSON.stringify({
          dataUrl: posterDataUrl,
          expiresAt: Date.now() + 300_000,
        }),
      );
    }, posterDataUrl);
    await installLiveBrowserStubs(page);
    await mockLiveApis(page, { includeSnapshotUrl: false });
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no stream is available' }),
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await expect(card.getByAltText('Latest video frame')).toBeVisible({ timeout: 5_000 });
    await expect(card.getByText('Waiting for video', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Waiting for stream', { exact: true })).toHaveCount(0);
  });

  test('camera card HD lease uses parent reasons and SD selection stops explicitly', async ({
    page,
  }) => {
    const hdControls: HdLeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(
        () =>
          hdControls.some(
            (event) => event.method === 'POST' && event.reason === 'user_selected_hd',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);

    await card.getByRole('button', { name: 'SD' }).click();
    await expect
      .poll(
        () =>
          hdControls.some(
            (event) => event.method === 'DELETE' && event.reason === 'user_selected_sd',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
    expect(hdControls.some((event) => event.reason === 'viewer_live')).toBe(false);
  });

  test('HD lease API failure shows controlled error without falling back to legacy control', async ({
    page,
  }) => {
    const hdControls: HdLeaseEvent[] = [];
    let legacyHdRequests = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls, {
      postStatus: 503,
      postBody: { error: 'HD is unavailable while the backend prepares the stream.' },
    });
    await page.route('**/web-api/live/hd', async (route) => {
      legacyHdRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect(
      card.getByText('HD is unavailable while the backend prepares the stream.'),
    ).toBeVisible({
      timeout: 5_000,
    });
    expect(hdControls).toEqual([]);
    expect(legacyHdRequests).toBe(0);
  });

  test('HD playback waits for cold transcoder warm-up before declaring the path unavailable', async ({
    page,
  }) => {
    const hdControls: HdLeaseEvent[] = [];
    let hdLeaseStartedAt = 0;
    let hdWhepRequests = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      hdAvailable: (camera) =>
        camera.cameraId !== 'cam-01' ||
        (hdLeaseStartedAt > 0 && Date.now() - hdLeaseStartedAt >= 12_000),
    });
    await mockViewerHdLeaseApis(page, hdControls, {
      onPost: () => {
        hdLeaseStartedAt = Date.now();
      },
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/hd_hevc(?:[/?#]|$)/.test(url)) {
        hdWhepRequests += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.some((event) => event.method === 'POST'), { timeout: 5_000 })
      .toBe(true);
    await expect.poll(() => hdWhepRequests, { timeout: 25_000 }).toBeGreaterThan(0);
    await expect(card.getByText('HD stream is not ready yet')).toBeHidden();
  });

  test('HD playback mints the stream token after cold HD is advertised', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];
    let hdLeaseStartedAt = 0;
    let hdAdvertisedAt = 0;
    let streamTokenRequestedAt = 0;
    let hdWhepRequests = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      hdAvailable: (camera) => {
        const available =
          camera.cameraId !== 'cam-01' ||
          (hdLeaseStartedAt > 0 && Date.now() - hdLeaseStartedAt >= 12_000);
        if (available && camera.cameraId === 'cam-01' && !hdAdvertisedAt) {
          hdAdvertisedAt = Date.now();
        }
        return available;
      },
      onStreamToken: (url) => {
        if (
          hdLeaseStartedAt > 0 &&
          url.searchParams.get('agentId') === 'agent-01' &&
          url.searchParams.get('cameraId') === 'cam-01' &&
          !streamTokenRequestedAt
        ) {
          streamTokenRequestedAt = Date.now();
        }
      },
    });
    await mockViewerHdLeaseApis(page, hdControls, {
      onPost: () => {
        hdLeaseStartedAt = Date.now();
      },
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/hd_hevc(?:[/?#]|$)/.test(url)) {
        hdWhepRequests += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect.poll(() => hdAdvertisedAt, { timeout: 25_000 }).toBeGreaterThan(0);
    await expect.poll(() => hdWhepRequests, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(streamTokenRequestedAt).toBeGreaterThan(0);
    expect(streamTokenRequestedAt).toBeGreaterThanOrEqual(hdAdvertisedAt);
  });

  test('HD playback retries empty 204 WHEP responses until SDP is available', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];
    let emptyResponses = 0;
    let hdWhepRequests = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/hd_hevc(?:[/?#]|$)/.test(url)) {
        hdWhepRequests += 1;
        if (emptyResponses < 2) {
          emptyResponses += 1;
          await route.fulfill({ status: 204 });
          return;
        }
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();

    await expect.poll(() => hdWhepRequests, { timeout: 5_000 }).toBeGreaterThanOrEqual(3);
    await expect.poll(() => emptyResponses, { timeout: 5_000 }).toBe(2);
    await expect(webrtcPlayer(card, 'hd_hevc')).toHaveAttribute('data-stream-status', 'connected', {
      timeout: 5_000,
    });
  });

  test('switching a second camera to HD keeps the previous viewer lease active', async ({
    page,
  }) => {
    const hdControls: HdLeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const firstCard = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    const secondCard = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 02' });
    await expect(firstCard).toBeVisible();
    await expect(secondCard).toBeVisible();

    await firstCard.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(
        () =>
          hdControls.some(
            (event) =>
              event.method === 'POST' &&
              event.reason === 'user_selected_hd' &&
              event.cameraId === 'cam-01',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
    await expect(webrtcPlayer(firstCard, 'hd_hevc')).toHaveAttribute(
      'data-stream-status',
      'connected',
    );

    await secondCard.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(
        () =>
          hdControls.some(
            (event) =>
              event.method === 'POST' &&
              event.reason === 'user_selected_hd' &&
              event.cameraId === 'cam-02',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
    await expect(webrtcPlayer(firstCard, 'hd_hevc')).toHaveAttribute(
      'data-stream-status',
      'connected',
    );
    await expect(webrtcPlayer(secondCard, 'hd_hevc')).toHaveAttribute(
      'data-stream-status',
      'connected',
    );
    expect(
      hdControls.some(
        (event) =>
          event.method === 'DELETE' &&
          event.reason === 'camera_changed' &&
          event.cameraId === 'cam-01',
      ),
    ).toBe(false);
  });

  test('reselecting HD replaces a cached lease when renew reports it missing', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];
    let renewAttempts = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/hd-leases/**', async (route) => {
      const url = new URL(route.request().url());
      const leaseId = decodeURIComponent(url.pathname.split('/').pop() || '');
      const method = route.request().method();
      const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;

      if (method === 'PATCH') {
        renewAttempts += 1;
        hdControls.push({
          method,
          leaseId,
          reason: body.reason,
          body,
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            leaseId,
            state: 'missing',
            agentId: '',
            cameraId: '',
            expiresAt: '2026-05-03T12:02:00.000Z',
            renewAfterMs: 30_000,
            activeLeaseCount: 0,
            warmLeaseCount: 0,
            connectorDesired: false,
            controlSent: false,
            playback: {
              sourceVariant: 'hd_source',
              targetVariant: 'hd_hevc',
              sourcePath: '',
              targetPath: '',
            },
          }),
        });
        return;
      }

      hdControls.push({
        method,
        leaseId,
        reason: body.reason,
        body,
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          leaseId,
          state: method === 'DELETE' ? 'released' : 'active',
          agentId: 'agent-01',
          cameraId: 'cam-01',
          expiresAt: '2026-05-03T12:02:00.000Z',
          renewAfterMs: 30_000,
          activeLeaseCount: method === 'DELETE' ? 0 : 1,
          warmLeaseCount: 0,
          connectorDesired: method !== 'DELETE',
          controlSent: true,
          playback: {
            sourceVariant: 'hd_source',
            targetVariant: 'hd_hevc',
            sourcePath: '',
            targetPath: '',
          },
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
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.filter((event) => event.method === 'POST').length, { timeout: 5_000 })
      .toBe(1);

    await card.getByRole('button', { name: 'HD' }).click();
    await expect.poll(() => renewAttempts, { timeout: 5_000 }).toBeGreaterThan(0);
    await expect
      .poll(() => hdControls.filter((event) => event.method === 'POST').length, { timeout: 5_000 })
      .toBe(2);
  });

  test('periodic renew replaces a missing HD lease without manual reselect', async ({ page }) => {
    test.setTimeout(90_000);
    const hdControls: HdLeaseEvent[] = [];
    let renewAttempts = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/hd-leases/**', async (route) => {
      const url = new URL(route.request().url());
      const leaseId = decodeURIComponent(url.pathname.split('/').pop() || '');
      const method = route.request().method();
      const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;

      if (method === 'PATCH') {
        renewAttempts += 1;
        hdControls.push({
          method,
          leaseId,
          reason: body.reason,
          body,
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            leaseId,
            state: 'missing',
            agentId: '',
            cameraId: '',
            expiresAt: '2026-05-03T12:02:00.000Z',
            renewAfterMs: 30_000,
            activeLeaseCount: 0,
            warmLeaseCount: 0,
            connectorDesired: false,
            controlSent: false,
            playback: {
              sourceVariant: 'hd_source',
              targetVariant: 'hd_hevc',
              sourcePath: '',
              targetPath: '',
            },
          }),
        });
        return;
      }

      hdControls.push({
        method,
        leaseId,
        reason: body.reason,
        body,
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          leaseId,
          state: method === 'DELETE' ? 'released' : 'active',
          agentId: 'agent-01',
          cameraId: 'cam-01',
          expiresAt: '2026-05-03T12:02:00.000Z',
          renewAfterMs: 30_000,
          activeLeaseCount: method === 'DELETE' ? 0 : 1,
          warmLeaseCount: 0,
          connectorDesired: method !== 'DELETE',
          controlSent: true,
          playback: {
            sourceVariant: 'hd_source',
            targetVariant: 'hd_hevc',
            sourcePath: '',
            targetPath: '',
          },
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
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.filter((event) => event.method === 'POST').length, { timeout: 5_000 })
      .toBe(1);
    await expect(webrtcPlayer(card, 'hd_hevc')).toHaveAttribute('data-stream-status', 'connected');

    await expect.poll(() => renewAttempts, { timeout: 70_000 }).toBeGreaterThan(0);
    await expect
      .poll(() => hdControls.filter((event) => event.method === 'POST').length, { timeout: 5_000 })
      .toBe(2);
    await expect(webrtcPlayer(card, 'hd_hevc')).toHaveAttribute('data-stream-status', 'connected');
  });

  test('keyboard HD and SD shortcuts use the parent viewer lease path', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const grid = page.getByRole('grid', { name: 'Camera grid' });
    await expect(grid).toBeVisible();
    await grid.click();

    await page.keyboard.press('h');
    await expect
      .poll(
        () =>
          hdControls.some(
            (event) => event.method === 'POST' && event.reason === 'user_selected_hd',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);

    await page.keyboard.press('s');
    await expect
      .poll(
        () =>
          hdControls.some(
            (event) => event.method === 'DELETE' && event.reason === 'user_selected_sd',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
  });

  test('leaving Live stops active viewer HD with route_changed', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];
    let hdWhepRequests = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/hd_hevc(?:[/?#]|$)/.test(url)) {
        hdWhepRequests += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.some((event) => event.method === 'POST'), { timeout: 5_000 })
      .toBe(true);

    await page.locator('a[href$="/lnpr"]').first().click();
    await expect(page).toHaveURL(/\/en\/lnpr/);
    await expect
      .poll(
        () =>
          hdControls.some((event) => event.method === 'DELETE' && event.reason === 'route_changed'),
        { timeout: 5_000 },
      )
      .toBe(true);

    const hdWhepBeforeReturn = hdWhepRequests;
    await page.locator('a[href$="/live"]').first().click();
    await expect(page).toHaveURL(/\/en\/live/);
    const returnedCard = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(returnedCard).toBeVisible();
    await expect(webrtcPlayer(returnedCard, 'sd')).toHaveAttribute(
      'data-stream-status',
      'connected',
    );
    await expect.poll(() => hdWhepRequests, { timeout: 1_500 }).toBe(hdWhepBeforeReturn);
  });

  test('closing the page releases active viewer HD with page_unload', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.some((event) => event.method === 'POST'), { timeout: 5_000 })
      .toBe(true);

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    });

    await expect
      .poll(
        () =>
          hdControls.some(
            (event) =>
              event.method === 'POST_BATCH' &&
              event.reason === 'page_unload' &&
              event.leaseIds?.length === 1,
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
  });

  test('closing the page releases every active viewer HD lease with page_unload', async ({
    page,
  }) => {
    const hdControls: HdLeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const firstCard = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    const secondCard = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 02' });
    await expect(firstCard).toBeVisible();
    await expect(secondCard).toBeVisible();

    await firstCard.getByRole('button', { name: 'HD' }).click();
    await secondCard.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.filter((event) => event.method === 'POST').length, {
        timeout: 5_000,
      })
      .toBeGreaterThanOrEqual(2);

    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    });

    await expect
      .poll(
        () =>
          hdControls.filter(
            (event) => event.method === 'POST_BATCH' && event.reason === 'page_unload',
          ).length,
        { timeout: 5_000 },
      )
      .toBe(1);
    expect(
      hdControls
        .find((event) => event.method === 'POST_BATCH' && event.reason === 'page_unload')
        ?.leaseIds?.sort(),
    ).toEqual(['lease-1', 'lease-2']);
  });

  test('camera card HD playback failure releases viewer HD and returns to SD', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];

    await installLiveBrowserStubs(page, { framesDecoded: 0, framesPerSecond: 0 });
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/hd_hevc')) {
        await route.fulfill({
          status: 403,
          contentType: 'text/plain',
          body: 'forbidden',
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.some((event) => event.method === 'POST'), { timeout: 5_000 })
      .toBe(true);
    await expect
      .poll(
        () =>
          hdControls.some(
            (event) => event.method === 'DELETE' && event.reason === 'playback_failed',
          ),
        {
          timeout: 10_000,
        },
      )
      .toBe(true);
    await expect(card.getByText('HD failed. SD playback resumed.')).toBeVisible();
    await expect(webrtcPlayer(card, 'sd')).toHaveAttribute('data-stream-status', 'connected', {
      timeout: 5_000,
    });
  });

  test('SD WHEP retry exhaustion opens MQTT JPEG websocket even without a static snapshot', async ({
    page,
  }) => {
    let hiddenHdRequests = 0;
    let sdWhepRequests = 0;
    let forbiddenViewerStreams = 0;

    await installLiveBrowserStubs(page, {
      bytesReceived: 2048,
      bytesReceivedStep: 2048,
      framesDecoded: 0,
      framesPerSecond: 0,
    });
    await mockLiveApis(page, { includeSnapshotUrl: false });
    await page.route('**/web-api/live/hd-leases', async (route) => {
      hiddenHdRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ leaseId: 'unexpected-hidden-hd' }),
      });
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/sd(?:[/?#]|$)/.test(url)) {
        sdWhepRequests += 1;
      }
      if (/\/web-api\/live\/whep\/[^?#]*(?:hd_hevc|hd_source|hd_ai)(?:[/?#]|$)/.test(url)) {
        forbiddenViewerStreams += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await expect.poll(() => sdWhepRequests, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => sdWhepRequests, { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    await expect(jpegPlayer(card)).toBeVisible({ timeout: 30_000 });
    await expect(card.getByText('MQTT JPEG fallback', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Waiting for MQTT JPEG frame', { exact: true })).toHaveCount(0);
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Boolean(
              (
                window as Window & {
                  __veyvizWsConnections?: Array<{ url: string; protocols: string[] }>;
                }
              ).__veyvizWsConnections?.some(
                (connection) =>
                  connection.url.includes('/ws/sd?') &&
                  connection.url.includes('cameraId=cam-01') &&
                  connection.url.includes('agentId=agent-01') &&
                  connection.url.includes('surface=live_grid') &&
                  connection.url.includes('priority=visible') &&
                  connection.url.includes('targetFps=1') &&
                  connection.protocols.includes('ticket.live-ticket'),
              ),
            ),
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    expect(hiddenHdRequests).toBe(0);
    expect(forbiddenViewerStreams).toBe(0);
  });

  test('camera deep link opens once and stays closed after the operator closes it', async ({
    page,
  }) => {
    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live?cameraId=cam-01', { waitUntil: 'domcontentloaded' });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Gate Camera 01')).toBeVisible();

    await page.keyboard.press('Escape');
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(dialog).toBeHidden();
  });

  test('fullscreen HD close stops through explicit parent reason', async ({ page }) => {
    const hdControls: HdLeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Open fullscreen view' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: 'HD', exact: true }).click();
    await expect
      .poll(() => hdControls.some((event) => event.method === 'POST'), { timeout: 5_000 })
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await expect
      .poll(
        () =>
          hdControls.some(
            (event) => event.method === 'DELETE' && event.reason === 'fullscreen_closed',
          ),
        { timeout: 5_000 },
      )
      .toBe(true);
    expect(hdControls.some((event) => event.reason === 'viewer_live')).toBe(false);
  });

  test('SD WHEP with no decoded-frame proof remounts automatically', async ({ page }) => {
    let sdWhepRequests = 0;
    let hiddenHdRequests = 0;

    await installLiveBrowserStubs(page, {
      bytesReceived: 2048,
      bytesReceivedStep: 2048,
      framesDecoded: 0,
      framesPerSecond: 0,
    });
    await mockLiveApis(page);
    await page.route('**/web-api/live/hd-leases', async (route) => {
      hiddenHdRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ leaseId: 'unexpected-hidden-hd' }),
      });
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/sd(?:[/?#]|$)/.test(url)) {
        sdWhepRequests += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Gate Camera 01')).toBeVisible();
    await expect.poll(() => sdWhepRequests, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => sdWhepRequests, { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    expect(hiddenHdRequests).toBe(0);
  });

  test('HD WHEP with no decoded-frame proof remounts automatically before SD fallback', async ({
    page,
  }) => {
    const hdControls: HdLeaseEvent[] = [];
    let hdWhepRequests = 0;

    await installLiveBrowserStubs(page, {
      bytesReceived: 2048,
      bytesReceivedStep: 2048,
      framesDecoded: 0,
      framesPerSecond: 0,
    });
    await mockLiveApis(page);
    await mockViewerHdLeaseApis(page, hdControls);
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/hd_hevc(?:[/?#]|$)/.test(url)) {
        hdWhepRequests += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'HD' }).click();
    await expect
      .poll(() => hdControls.some((event) => event.method === 'POST'), { timeout: 5_000 })
      .toBe(true);
    await expect.poll(() => hdWhepRequests, { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
    await expect.poll(() => hdWhepRequests, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    expect(
      hdControls.some((event) => event.method === 'DELETE' && event.reason === 'playback_failed'),
    ).toBe(false);
    await expect(card.getByText('HD failed. SD playback resumed.')).toBeHidden();
    await expect(webrtcPlayer(card, 'hd_hevc')).toHaveAttribute('data-stream-status', 'connected');
  });

  test('SD WHEP retry exhaustion falls back to MQTT JPEG without starting viewer HD', async ({
    page,
  }) => {
    let hiddenHdRequests = 0;
    let sdWhepRequests = 0;
    let forbiddenViewerStreams = 0;

    await installLiveBrowserStubs(page, {
      bytesReceived: 2048,
      bytesReceivedStep: 2048,
      framesDecoded: 0,
      framesPerSecond: 0,
    });
    await mockLiveApis(page);
    await page.route('**/web-api/live/hd-leases', async (route) => {
      hiddenHdRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ leaseId: 'unexpected-hidden-hd' }),
      });
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/sd(?:[/?#]|$)/.test(url)) {
        sdWhepRequests += 1;
      }
      if (/\/web-api\/live\/whep\/[^?#]*(?:hd_hevc|hd_source|hd_ai)(?:[/?#]|$)/.test(url)) {
        forbiddenViewerStreams += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await expect.poll(() => sdWhepRequests, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => sdWhepRequests, { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    await expect(jpegPlayer(card)).toBeVisible({ timeout: 30_000 });
    await expect(card.getByText('MQTT JPEG fallback', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Waiting for MQTT JPEG frame', { exact: true })).toHaveCount(0);
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Boolean(
              (
                window as Window & {
                  __veyvizWsConnections?: Array<{ url: string; protocols: string[] }>;
                }
              ).__veyvizWsConnections?.some(
                (connection) =>
                  connection.url.includes('/ws/sd?') &&
                  connection.url.includes('cameraId=cam-01') &&
                  connection.url.includes('agentId=agent-01') &&
                  connection.url.includes('surface=live_grid') &&
                  connection.url.includes('priority=visible') &&
                  connection.url.includes('targetFps=1') &&
                  connection.protocols.includes('ticket.live-ticket'),
              ),
            ),
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    expect(hiddenHdRequests).toBe(0);
    expect(forbiddenViewerStreams).toBe(0);
  });

  test('SD cameras advertised as H265 use SD H264 compatibility when browser cannot offer H265', async ({
    page,
  }) => {
    let sdWhepRequests = 0;
    let sdH264WhepRequests = 0;
    const sdH264Events: SdH264LeaseEvent[] = [];

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      streamCapabilities: {
        sd: {
          codec: 'h265',
          ready: true,
          browserPlayable: false,
          preferredPlayback: 'whep',
          fallbackPlayback: 'mqtt_jpeg',
          requiresPlaybackProbe: true,
        },
      },
    });
    await mockSdH264LeaseApis(page, sdH264Events);
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/sd(?:[/?#]|$)/.test(url)) {
        sdWhepRequests += 1;
      }
      if (/\/web-api\/live\/whep\/[^?#]*\/sd_h264(?:[/?#]|$)/.test(url)) {
        sdH264WhepRequests += 1;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/sdp',
        body: 'v=0\r\n',
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await expect(webrtcPlayer(card, 'sd_h264')).toHaveAttribute('data-stream-status', 'connected', {
      timeout: 10_000,
    });
    await expect
      .poll(() => requestedCameraIds(sdH264Events).includes('cam-01'), { timeout: 5_000 })
      .toBe(true);
    expect(sdH264WhepRequests).toBeGreaterThan(0);
    expect(sdWhepRequests).toBe(0);
    await expect(card.getByText('MQTT JPEG fallback', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Showing MQTT JPEG fallback', { exact: true })).toHaveCount(0);
    await expect(
      card.getByText('SD browser playback is using MQTT JPEG fallback.', { exact: true }),
    ).toHaveCount(0);
    await expect(card.getByText('SD WebRTC is reconnecting.', { exact: true })).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        Boolean(
          (
            window as Window & {
              __veyvizWsConnections?: Array<{ url: string; protocols: string[] }>;
            }
          ).__veyvizWsConnections?.some((connection) => connection.url.includes('/ws/sd?')),
        ),
      ),
    ).toBe(false);
  });

  test('fullscreen SD falls back to MQTT JPEG only after SD WHEP failure', async ({ page }) => {
    let sdWhepRequests = 0;

    await installLiveBrowserStubs(page);
    await mockLiveApis(page, {
      streamCapabilities: {
        sd: {
          codec: 'h265',
          ready: true,
          browserPlayable: false,
          preferredPlayback: 'whep',
          fallbackPlayback: 'mqtt_jpeg',
          requiresPlaybackProbe: true,
        },
      },
    });
    await page.route('**/web-api/live/whep/**', async (route) => {
      const url = route.request().url();
      if (/\/web-api\/live\/whep\/[^?#]*\/sd(?:[/?#]|$)/.test(url)) {
        sdWhepRequests += 1;
      }
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no stream is available' }),
      });
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/live', { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('gridcell').filter({ hasText: 'Gate Camera 01' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Open fullscreen view' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(2_500);

    expect(sdWhepRequests).toBeGreaterThan(0);
    await expect(dialog.getByText('MQTT JPEG fallback', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('SD stream unavailable', { exact: true })).toHaveCount(0);
    await expect(jpegPlayer(dialog).first()).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Boolean(
              (
                window as Window & {
                  __veyvizWsConnections?: Array<{ url: string; protocols: string[] }>;
                }
              ).__veyvizWsConnections?.some(
                (connection) =>
                  connection.url.includes('/ws/sd?') &&
                  connection.url.includes('cameraId=cam-01') &&
                  connection.url.includes('agentId=agent-01') &&
                  connection.url.includes('surface=camera_detail') &&
                  connection.url.includes('priority=focused') &&
                  connection.url.includes('targetFps=1') &&
                  connection.protocols.includes('ticket.live-ticket'),
              ),
            ),
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
  });
});
