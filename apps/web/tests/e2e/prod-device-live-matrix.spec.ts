import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ADMIN_USERNAME = process.env.E2E_PROD_ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.E2E_PROD_ADMIN_PASSWORD;
const ENABLE_MUTATION_TESTS = process.env.E2E_PROD_MUTATION_TESTS === '1';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WEB_APP_ROOT = path.resolve(REPO_ROOT, 'apps/web');
const WEB_BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'https://app.veyviz.com';
const DEFAULT_VM_HELPER = path.join(REPO_ROOT, 'tmp', 'ssh-vm.cmd');
const DEFAULT_PI_HELPER = path.join(REPO_ROOT, 'tmp', 'ssh-pi.cmd');
const PROD_AUTH_BOOTSTRAP = path.join(
  WEB_APP_ROOT,
  'tests',
  'e2e',
  'helpers',
  'prod-auth-bootstrap.cjs',
);
const TARGET_CAMERA_IDS = ['Gate-cam-01', 'Gate-cam-02', 'Gate-cam-03', 'Gate-cam-04'];
const RUNTIME_PROOF_BACKEND = resolveRuntimeProofBackend();
const K8S_NAMESPACE = process.env.E2E_K8S_NAMESPACE?.trim() || 'veyviz-prod';
const DEFAULT_TENANT_ID =
  process.env.E2E_DEFAULT_TENANT?.trim() || process.env.E2E_PROD_TENANT?.trim() || 'kgf-studio';
const VIEWER_HD_TTL_SEC = Math.max(120, Number(process.env.E2E_PROD_VIEWER_HD_TTL_SEC ?? 180));
const VIEWER_HD_RENEW_INTERVAL_MS = Math.max(10_000, Math.floor((VIEWER_HD_TTL_SEC * 1000) / 3));

type CameraTarget = {
  id: string;
  tenantId?: string;
  name?: string;
  agentId: string;
  cameraId: string;
  zoneId?: string;
  siteId?: string;
  site?: string;
  permitted?: boolean;
  rtspUrl?: string;
  floorLabel?: string;
  zoneLabel?: string;
  labels?: string[];
  lnprEnabled?: boolean;
  gateControlEnabled?: boolean;
  lprFlowRole?: 'entry' | 'exit' | 'bidirectional';
  streamPolicy?: {
    aiHdEnabled?: boolean;
  };
};

type PiCameraRuntime = {
  cameraId: string;
  agentId: string;
  desired?: {
    aiHdEnabled?: boolean;
    viewerHdEnabled?: boolean;
  };
  streamRuntime?: {
    aiHdRunning?: boolean;
    viewerHdRunning?: boolean;
  };
};

type PiRuntimeStatus = {
  mqttConnected?: boolean;
  streamingCount?: number;
  cameras?: PiCameraRuntime[];
};

type ViewerHdLeaseRegistry = Map<string, string>;

type MediaMtxPathList = {
  items?: Array<{
    name?: string;
    ready?: boolean;
  }>;
};

type ProcessorCameraManifestItem = {
  agentId?: string;
  cameraId?: string;
  sdPath?: string;
};

type LiveTranscoderManifestItem = {
  tenantId?: string;
  agentId?: string;
  cameraId?: string;
  sourcePath?: string;
  targetPath?: string;
};

function requireEnv(name: string, value: string | undefined) {
  expect(value, `Missing ${name}`).toBeTruthy();
  return value as string;
}

function resolveRuntimeProofBackend() {
  const explicit = process.env.E2E_RUNTIME_PROOF_BACKEND?.trim().toLowerCase();
  if (explicit === 'vm' || explicit === 'gke' || explicit === 'k8s') {
    return explicit === 'k8s' ? 'gke' : explicit;
  }
  if (process.env.E2E_K8S_NAMESPACE?.trim() || WEB_BASE_URL.includes('hub.veyviz.com')) {
    return 'gke';
  }
  return 'vm';
}

function commandHelper(envName: string, fallbackPath: string) {
  const override = process.env[envName]?.trim();
  if (override) {
    return override;
  }
  expect(
    fs.existsSync(fallbackPath),
    `Missing helper ${fallbackPath}; set ${envName} to override`,
  ).toBeTruthy();
  return fallbackPath;
}

async function execHelper(helperPath: string, command: string) {
  const { stdout, stderr } = await execFileAsync('cmd.exe', ['/c', helperPath, command], {
    cwd: REPO_ROOT,
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (stderr?.trim()) {
    console.warn(stderr.trim());
  }
  return stdout.trim();
}

async function execKubectl(args: string[]) {
  const { stdout, stderr } = await execFileAsync(
    process.env.KUBECTL_BIN?.trim() || 'kubectl',
    args,
    {
      cwd: REPO_ROOT,
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  if (stderr?.trim()) {
    console.warn(stderr.trim());
  }
  return stdout.trim();
}

async function sshVm(command: string) {
  return execHelper(commandHelper('E2E_VM_SSH_HELPER', DEFAULT_VM_HELPER), command);
}

async function sshPi(command: string) {
  return execHelper(commandHelper('E2E_PI_SSH_HELPER', DEFAULT_PI_HELPER), command);
}

async function appJson(
  page: Page,
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) {
  const response = await appRequest(page, url, init);
  if (!response.ok) {
    throw new Error(`Request failed ${response.status} ${url}: ${response.text}`);
  }
  return response.json as Record<string, unknown>;
}

async function appRequest(
  page: Page,
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) {
  const cookies = await page.context().cookies(WEB_BASE_URL);
  const headers = new Headers(init?.headers);
  if (cookies.length) {
    headers.set('cookie', cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '));
  }

  const response = await fetch(new URL(url, WEB_BASE_URL), {
    method: init?.method ?? 'GET',
    headers,
    body: init?.body,
    redirect: 'follow',
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return {
    ok: response.ok,
    status: response.status,
    text,
    json,
  };
}

async function readSession(page: Page) {
  return appJson(page, '/api/auth/session');
}

async function ensureLegalAccepted(page: Page) {
  const status = await appJson(page, '/web-api/legal/me');
  if (status.productAccessAllowed === true) {
    return;
  }

  const accepted = await appRequest(page, '/web-api/legal/accept', { method: 'POST' });
  expect(accepted.status, accepted.text).toBeLessThan(300);

  await expect
    .poll(
      async () => {
        const nextStatus = await appJson(page, '/web-api/legal/me');
        return nextStatus.productAccessAllowed === true;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

function payloadRows(payload: Record<string, unknown>) {
  if (Array.isArray(payload.data)) return payload.data as Array<Record<string, unknown>>;
  if (Array.isArray(payload.items)) return payload.items as Array<Record<string, unknown>>;
  return [];
}

async function signIn(page: Page, username: string, password: string) {
  const { stdout, stderr } = await execFileAsync('node', [PROD_AUTH_BOOTSTRAP], {
    cwd: WEB_APP_ROOT,
    timeout: 240_000,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      E2E_WEB_BASE_URL: process.env.E2E_WEB_BASE_URL ?? 'https://app.veyviz.com',
      E2E_IGNORE_HTTPS_ERRORS: process.env.E2E_IGNORE_HTTPS_ERRORS ?? '1',
      E2E_PROD_ADMIN_USERNAME: '',
      E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username,
      E2E_PROD_PASSWORD: password,
    },
  });
  if (stderr?.trim()) {
    console.warn(stderr.trim());
  }

  const cookies = JSON.parse(stdout) as Array<{
    name: string;
    value: string;
    domain?: string;
    path?: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
  }>;

  await page.context().addCookies(cookies);

  await page.goto('/en', { waitUntil: 'domcontentloaded' });
  await expect
    .poll(
      async () => {
        try {
          const session = await readSession(page);
          return Boolean(session.roles || session.permissions || session.scopedPermissions);
        } catch {
          return false;
        }
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();
}

async function loadTargetCameras(page: Page): Promise<CameraTarget[]> {
  const payload = await appJson(page, '/web-api/cameras/registry');
  const rows = payloadRows(payload);
  const cameras = rows
    .filter(
      (row): row is CameraTarget =>
        typeof row?.id === 'string' &&
        typeof row?.agentId === 'string' &&
        typeof row?.cameraId === 'string' &&
        TARGET_CAMERA_IDS.includes(row.cameraId),
    )
    .sort((left, right) => left.cameraId.localeCompare(right.cameraId));
  expect(cameras).toHaveLength(TARGET_CAMERA_IDS.length);
  return cameras;
}

async function loadTargetCamerasById(page: Page) {
  const cameras = await loadTargetCameras(page);
  return new Map(cameras.map((camera) => [camera.cameraId, camera]));
}

async function readPiRuntime(): Promise<PiRuntimeStatus> {
  const stdout = await sshPi('sudo cat /var/lib/veyviz-connector/runtime-status.json');
  return JSON.parse(stdout) as PiRuntimeStatus;
}

async function readMediaMtxPaths(): Promise<MediaMtxPathList> {
  const stdout = await sshVm(
    "cd ~/veyviz-hub && docker exec veyviz-hub-api-gateway-core-1 sh -lc 'wget -qO- --no-check-certificate https://mediamtx:9997/v3/paths/list'",
  );
  return JSON.parse(stdout) as MediaMtxPathList;
}

async function readAclText() {
  if (RUNTIME_PROOF_BACKEND === 'gke') {
    return execKubectl([
      '-n',
      K8S_NAMESPACE,
      'get',
      'cm',
      'runtime-config-mqtt-acl',
      '-o',
      'jsonpath={.data.vmq\\.acl}',
    ]);
  }

  return sshVm('cat /home/quad_associations_gmail_com/veyviz-hub/docker/vernemq/vmq.acl.generated');
}

async function readProcessorManifest(): Promise<ProcessorCameraManifestItem[]> {
  const text = await execKubectl([
    '-n',
    K8S_NAMESPACE,
    'get',
    'cm',
    'runtime-config-processor-cameras',
    '-o',
    'jsonpath={.data.processor-cameras\\.json}',
  ]);
  return JSON.parse(text) as ProcessorCameraManifestItem[];
}

async function readLiveTranscoderManifest(): Promise<LiveTranscoderManifestItem[]> {
  const text = await execKubectl([
    '-n',
    K8S_NAMESPACE,
    'get',
    'cm',
    'runtime-config-live-transcoder-cameras',
    '-o',
    'jsonpath={.data.live-transcoder-cameras\\.json}',
  ]);
  return JSON.parse(text) as LiveTranscoderManifestItem[];
}

function grayCodeSubsets<T>(items: T[]) {
  const total = 1 << items.length;
  return Array.from({ length: total }, (_, index) => {
    const gray = index ^ (index >> 1);
    return new Set(items.filter((_, bit) => (gray & (1 << bit)) !== 0));
  });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aclBlockForUser(aclText: string, userId: string) {
  const match = aclText.match(
    new RegExp(`(?:^|\\n)(user ${escapeRegExp(userId)}\\n[\\s\\S]*?)(?=\\nuser |$)`),
  );
  return match?.[1] ?? '';
}

function pathReady(paths: MediaMtxPathList, pathName: string) {
  return Boolean(paths.items?.some((item) => item.name === pathName && item.ready === true));
}

function piCamera(runtime: PiRuntimeStatus, cameraId: string) {
  return runtime.cameras?.find((camera) => camera.cameraId === cameraId);
}

function cameraPath(camera: CameraTarget, variant: 'sd' | 'hd_ai' | 'hd_source' | 'hd_hevc') {
  return `tenants/${cameraTenantId(camera)}/agents/${camera.agentId}/${camera.cameraId}/${variant}`;
}

function viewerLeaseKey(camera: CameraTarget) {
  return `${camera.agentId}:${camera.cameraId}`;
}

async function setAiHdSubset(page: Page, cameras: CameraTarget[], enabled: Set<string>) {
  await Promise.all(
    cameras.map((camera) =>
      appJson(page, `/web-api/cameras/${encodeURIComponent(camera.id)}/stream-policy`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ aiHdEnabled: enabled.has(camera.cameraId) }),
      }),
    ),
  );
}

async function refreshCameraHealth(page: Page, cameras: CameraTarget[]) {
  if (RUNTIME_PROOF_BACKEND !== 'gke') {
    return;
  }

  const now = Date.now();
  await Promise.all(
    cameras.map((camera) =>
      appJson(page, '/web-api/cameras/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: camera.id,
          name: camera.name ?? camera.cameraId,
          agentId: camera.agentId,
          cameraId: camera.cameraId,
          siteId: camera.siteId ?? camera.site,
          zoneId: camera.zoneId,
          labels: camera.labels ?? ['prod-device-live-matrix'],
          permitted: camera.permitted ?? true,
          rtspUrl: camera.rtspUrl ?? `rtsp://example.invalid/${camera.cameraId}`,
          floorLabel: camera.floorLabel,
          zoneLabel: camera.zoneLabel,
          health: { status: 'healthy', lastStreamUp: now },
          lnprEnabled: camera.lnprEnabled ?? false,
          gateControlEnabled: camera.gateControlEnabled ?? false,
          lprFlowRole: camera.lprFlowRole ?? 'bidirectional',
        }),
      }),
    ),
  );
}

async function setViewerHdSubset(
  page: Page,
  cameras: CameraTarget[],
  enabled: Set<string>,
  leases: ViewerHdLeaseRegistry,
  ttlSec = VIEWER_HD_TTL_SEC,
) {
  await Promise.all(
    cameras.map(async (camera) => {
      const key = viewerLeaseKey(camera);
      const leaseId = leases.get(key);
      if (enabled.has(camera.cameraId)) {
        if (leaseId) {
          await appJson(page, `/web-api/live/hd-leases/${encodeURIComponent(leaseId)}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              ttlSec,
              reason: 'prod-device-live-matrix-renew',
            }),
          });
          return;
        }

        const response = await appJson(page, '/web-api/live/hd-leases', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            agentId: camera.agentId,
            cameraId: camera.cameraId,
            ttlSec,
            surfaceId: `prod-device-live-matrix:${camera.cameraId}`,
            tabId: 'prod-device-live-matrix',
            idempotencyKey: `prod-device-live-matrix:${camera.agentId}:${camera.cameraId}`,
            purpose: 'active_playback',
            targetWarmLevel: 'hevc',
            reason: 'prod-device-live-matrix',
          }),
        });
        expect(typeof response.leaseId).toBe('string');
        leases.set(key, response.leaseId as string);
        return;
      }

      if (!leaseId) {
        return;
      }
      await appJson(page, `/web-api/live/hd-leases/${encodeURIComponent(leaseId)}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'user_selected_sd' }),
      });
      leases.delete(key);
    }),
  );
}

async function waitForViewerSubsetConvergence(
  page: Page,
  cameras: CameraTarget[],
  enabled: Set<string>,
  leases: ViewerHdLeaseRegistry,
) {
  const subsetLabel = [...enabled].sort().join(',') || '(none)';
  console.log(`viewer-HD subset => ${subsetLabel}`);
  let lastRenewAt = Date.now();
  await expect
    .poll(
      async () => {
        try {
          if (Date.now() - lastRenewAt >= VIEWER_HD_RENEW_INTERVAL_MS) {
            await setViewerHdSubset(page, cameras, enabled, leases);
            lastRenewAt = Date.now();
          }
          await refreshCameraHealth(page, cameras);
          await assertViewerSubset(page, cameras, enabled);
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 120_000, intervals: [1000, 2000, 3000] },
    )
    .toBe(true);
}

function manifestHasCamera<T extends { agentId?: string; cameraId?: string }>(
  manifest: T[],
  camera: CameraTarget,
) {
  return manifest.some(
    (item) => item.agentId === camera.agentId && item.cameraId === camera.cameraId,
  );
}

function cameraTenantId(camera: CameraTarget) {
  return camera.tenantId?.trim() || DEFAULT_TENANT_ID;
}

function cameraMqttTopicBase(camera: CameraTarget) {
  return `tenants/${cameraTenantId(camera)}/agents/${camera.agentId}/cameras/${camera.cameraId}`;
}

async function assertGkeRuntimeBaseline(page: Page, cameras: CameraTarget[]) {
  const [aclText, processorManifest, transcoderManifest, livePayload] = await Promise.all([
    readAclText(),
    readProcessorManifest(),
    readLiveTranscoderManifest(),
    appJson(page, '/web-api/live/cameras'),
  ]);
  const liveRows = payloadRows(livePayload);

  expect(aclBlockForUser(aclText, 'rpi-studio')).toContain(
    `topic write tenants/${cameraTenantId(cameras[0])}/agents/${cameras[0].agentId}/heartbeats`,
  );
  for (const camera of cameras) {
    expect(aclText).toContain(`${cameraMqttTopicBase(camera)}/state`);
    expect(manifestHasCamera(processorManifest, camera)).toBe(true);
    expect(manifestHasCamera(transcoderManifest, camera)).toBe(true);

    const liveRow = liveRows.find(
      (row) => row?.cameraId === camera.cameraId && row?.agentId === camera.agentId,
    ) as { streams?: { sd?: string } } | undefined;
    expect(typeof liveRow?.streams?.sd).toBe('string');
    expect(liveRow?.streams?.sd).toContain(camera.cameraId);
  }
}

async function assertSdBaseline(page: Page, cameras: CameraTarget[]) {
  if (RUNTIME_PROOF_BACKEND === 'gke') {
    await assertGkeRuntimeBaseline(page, cameras);
    return;
  }

  const runtime = await readPiRuntime();
  expect(runtime.mqttConnected).toBe(true);
  for (const camera of cameras) {
    const current = piCamera(runtime, camera.cameraId);
    expect(current?.streamRuntime?.viewerHdRunning ?? false).toBe(false);
  }

  const paths = await readMediaMtxPaths();
  for (const camera of cameras) {
    expect(pathReady(paths, cameraPath(camera, 'sd'))).toBe(true);
  }
}

async function assertAiSubset(page: Page, cameras: CameraTarget[], enabled: Set<string>) {
  if (RUNTIME_PROOF_BACKEND === 'gke') {
    const currentById = await loadTargetCamerasById(page);
    const processorManifest = await readProcessorManifest();
    for (const camera of cameras) {
      const expected = enabled.has(camera.cameraId);
      expect(currentById.get(camera.cameraId)?.streamPolicy?.aiHdEnabled === true).toBe(expected);
      expect(manifestHasCamera(processorManifest, camera)).toBe(true);
    }
    return;
  }

  const runtime = await readPiRuntime();
  const paths = await readMediaMtxPaths();

  for (const camera of cameras) {
    const expected = enabled.has(camera.cameraId);
    const current = piCamera(runtime, camera.cameraId);
    expect(Boolean(current?.desired?.aiHdEnabled)).toBe(expected);
    expect(Boolean(current?.streamRuntime?.aiHdRunning)).toBe(expected);
    expect(pathReady(paths, cameraPath(camera, 'hd_ai'))).toBe(expected);
  }
}

async function assertViewerSubset(page: Page, cameras: CameraTarget[], enabled: Set<string>) {
  if (RUNTIME_PROOF_BACKEND === 'gke') {
    const transcoderManifest = await readLiveTranscoderManifest();
    const livePayload = await appJson(page, '/web-api/live/cameras');
    const liveRows = payloadRows(livePayload);

    for (const camera of cameras) {
      const expected = enabled.has(camera.cameraId);
      expect(manifestHasCamera(transcoderManifest, camera)).toBe(true);

      const liveRow = liveRows.find(
        (row) => row?.cameraId === camera.cameraId && row?.agentId === camera.agentId,
      ) as { streams?: { hd?: string } } | undefined;
      const liveHdPath = typeof liveRow?.streams?.hd === 'string' ? liveRow.streams.hd : '';
      expect(Boolean(liveHdPath)).toBe(expected);
      if (expected) {
        expect(liveHdPath).toContain(camera.cameraId);
      }
    }
    return;
  }

  const runtime = await readPiRuntime();
  const paths = await readMediaMtxPaths();
  const livePayload = await appJson(page, '/web-api/live/cameras');
  const liveRows = payloadRows(livePayload);

  for (const camera of cameras) {
    const expected = enabled.has(camera.cameraId);
    const current = piCamera(runtime, camera.cameraId);
    expect(Boolean(current?.desired?.viewerHdEnabled)).toBe(expected);
    expect(Boolean(current?.streamRuntime?.viewerHdRunning)).toBe(expected);
    expect(pathReady(paths, cameraPath(camera, 'hd_source'))).toBe(expected);
    expect(pathReady(paths, cameraPath(camera, 'hd_hevc'))).toBe(expected);

    const liveRow = liveRows.find(
      (row) => row?.cameraId === camera.cameraId && row?.agentId === camera.agentId,
    ) as { streams?: { hd?: string } } | undefined;
    const liveHdPath = typeof liveRow?.streams?.hd === 'string' ? liveRow.streams.hd : '';
    expect(Boolean(liveHdPath)).toBe(expected);
  }
}

test.describe('Prod device mapping and live stream matrix', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(
    !ENABLE_MUTATION_TESTS,
    'Set E2E_PROD_MUTATION_TESTS=1 to run production mutation matrix',
  );

  test.beforeEach(async ({ page }, testInfo) => {
    testInfo.setTimeout(180_000);
    await signIn(
      page,
      requireEnv('E2E_PROD_ADMIN_USERNAME', ADMIN_USERNAME),
      requireEnv('E2E_PROD_ADMIN_PASSWORD', ADMIN_PASSWORD),
    );
    await ensureLegalAccepted(page);
  });

  test('device mapping add/remove/delete converges into broker ACL', async ({ page }) => {
    test.setTimeout(10 * 60_000);

    const cameras = await loadTargetCameras(page);
    const tempDeviceId = `e2e-matrix-${Date.now()}`;
    const targetCamera = cameras[0];

    const deviceList = await appJson(page, '/web-api/device?limit=200');
    const existingDevices = payloadRows(deviceList);
    const mypc = existingDevices.find((row) => row?.deviceId === 'mypc');
    if (mypc) {
      const mappings = await appJson(page, `/web-api/device/mypc/mappings`);
      console.log('mypc mappings snapshot', JSON.stringify(mappings));
    }

    let createdTempDevice = false;
    try {
      await appJson(page, '/web-api/device/enroll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId: tempDeviceId, status: 'active' }),
      });
      createdTempDevice = true;

      await appJson(page, `/web-api/device/${encodeURIComponent(tempDeviceId)}/mappings/agents`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agentIds: [targetCamera.agentId] }),
      });

      await expect
        .poll(async () => aclBlockForUser(await readAclText(), tempDeviceId), {
          timeout: 90_000,
          intervals: [1000, 2000, 3000],
        })
        .toContain(
          `topic write tenants/${cameraTenantId(targetCamera)}/agents/${targetCamera.agentId}/heartbeats`,
        );

      await appJson(
        page,
        `/web-api/device/${encodeURIComponent(tempDeviceId)}/mappings/agents/${encodeURIComponent(targetCamera.agentId)}`,
        { method: 'DELETE' },
      );

      await expect
        .poll(async () => aclBlockForUser(await readAclText(), tempDeviceId), {
          timeout: 90_000,
          intervals: [1000, 2000, 3000],
        })
        .not.toContain(
          `topic write tenants/${cameraTenantId(targetCamera)}/agents/${targetCamera.agentId}/heartbeats`,
        );

      const conflictResponse = await appRequest(
        page,
        `/web-api/device/${encodeURIComponent(tempDeviceId)}/mappings/cameras`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            cameras: [
              {
                cameraId: targetCamera.cameraId,
                agentId: targetCamera.agentId,
                siteId: targetCamera.siteId ?? targetCamera.site,
              },
            ],
          }),
        },
      );

      expect(conflictResponse.status).toBe(400);
      expect(conflictResponse.text).toContain('camera ownership conflict');
      expect(conflictResponse.text).toContain('rpi-studio');

      await expect
        .poll(async () => aclBlockForUser(await readAclText(), tempDeviceId), {
          timeout: 90_000,
          intervals: [1000, 2000, 3000],
        })
        .not.toContain(`topic write ${cameraMqttTopicBase(targetCamera)}/state`);
    } finally {
      if (createdTempDevice) {
        const deleteResponse = await appRequest(
          page,
          `/web-api/device/${encodeURIComponent(tempDeviceId)}`,
          {
            method: 'DELETE',
          },
        );
        expect([200, 204, 404]).toContain(deleteResponse.status);

        await expect
          .poll(async () => await readAclText(), { timeout: 90_000, intervals: [1000, 2000, 3000] })
          .not.toContain(`user ${tempDeviceId}`);
      }
    }
  });

  test('sd baseline plus all AI-HD camera subsets converge end to end', async ({ page }) => {
    test.setTimeout(20 * 60_000);
    const cameras = await loadTargetCameras(page);
    const originalAi = new Set(
      cameras
        .filter((camera) => camera.streamPolicy?.aiHdEnabled === true)
        .map((camera) => camera.cameraId),
    );

    try {
      await assertSdBaseline(page, cameras);

      for (const subset of grayCodeSubsets(cameras.map((camera) => camera.cameraId))) {
        await setAiHdSubset(page, cameras, subset);
        await expect
          .poll(
            async () => {
              try {
                await assertAiSubset(page, cameras, subset);
                return true;
              } catch {
                return false;
              }
            },
            { timeout: 120_000, intervals: [1000, 2000, 3000] },
          )
          .toBe(true);
      }
    } finally {
      await setAiHdSubset(page, cameras, originalAi);
      await expect
        .poll(
          async () => {
            try {
              await assertAiSubset(page, cameras, originalAi);
              return true;
            } catch {
              return false;
            }
          },
          { timeout: 120_000, intervals: [1000, 2000, 3000] },
        )
        .toBe(true);
    }
  });

  test('all viewer-HD camera subsets converge through hd_source and hd_hevc', async ({ page }) => {
    test.setTimeout(20 * 60_000);
    const cameras = await loadTargetCameras(page);
    const originalViewer =
      RUNTIME_PROOF_BACKEND === 'gke'
        ? new Set<string>()
        : new Set(
            (await readPiRuntime()).cameras
              ?.filter((camera) => camera.desired?.viewerHdEnabled === true)
              .map((camera) => camera.cameraId) ?? [],
          );
    const viewerLeases: ViewerHdLeaseRegistry = new Map();

    try {
      await setViewerHdSubset(page, cameras, originalViewer, viewerLeases);

      for (const subset of grayCodeSubsets(cameras.map((camera) => camera.cameraId))) {
        await setViewerHdSubset(page, cameras, subset, viewerLeases);
        await waitForViewerSubsetConvergence(page, cameras, subset, viewerLeases);
      }
    } finally {
      await setViewerHdSubset(page, cameras, originalViewer, viewerLeases);
      await waitForViewerSubsetConvergence(page, cameras, originalViewer, viewerLeases);
    }
  });
});
