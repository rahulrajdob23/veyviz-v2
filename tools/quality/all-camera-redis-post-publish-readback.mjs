#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request as playwrightRequest } from '@playwright/test';
import { bootstrapCookies } from './product-visual-live-proof.mjs';

const DEFAULT_BASE_URL = 'https://hub.veyviz.com';
const DEFAULT_OUTPUT = 'artifacts/live-war-room/all-camera-redis-post-publish-readback.json';

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function parseArgs(argv = process.argv.slice(2)) {
  const args = {
    baseURL: env('E2E_WEB_BASE_URL', DEFAULT_BASE_URL),
    output: env('VEYVIZ_ALL_CAMERA_READBACK_OUTPUT', DEFAULT_OUTPUT),
    matrixJson: env('VEYVIZ_ALL_CAMERA_READBACK_MATRIX_JSON', ''),
    matrixFile: env('VEYVIZ_ALL_CAMERA_READBACK_MATRIX_FILE', ''),
    runId: env('VEYVIZ_ALL_CAMERA_READBACK_RUN_ID', ''),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) {
        throw new Error(`${item} requires a value`);
      }
      return argv[index];
    };
    if (item === '--base-url') args.baseURL = next();
    else if (item === '--output') args.output = next();
    else if (item === '--matrix-json') args.matrixJson = next();
    else if (item === '--matrix-file') args.matrixFile = next();
    else if (item === '--run-id') args.runId = next();
    else throw new Error(`unknown argument ${item}`);
  }
  return args;
}

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function loadMatrix(args) {
  const raw =
    args.matrixJson || (args.matrixFile ? readFileSync(resolve(args.matrixFile), 'utf8') : '');
  if (!raw.trim()) {
    throw new Error(
      'tenant matrix is required through --matrix-json, --matrix-file, or VEYVIZ_ALL_CAMERA_READBACK_MATRIX_JSON',
    );
  }
  const matrix = JSON.parse(raw);
  if (!Array.isArray(matrix) || matrix.length < 1) {
    throw new Error('tenant matrix must be a non-empty array');
  }
  return matrix.map((entry, index) => normalizeTenant(entry, index));
}

function normalizeTenant(entry, index) {
  const tenantId = String(entry.tenantId ?? '').trim();
  const label = String(entry.label ?? tenantId).trim();
  const username = String(entry.username ?? env(entry.usernameEnv ?? '') ?? '').trim();
  const password = String(entry.password ?? env(entry.passwordEnv ?? '') ?? '').trim();
  const expectedCameras = Array.isArray(entry.expectedCameras)
    ? entry.expectedCameras.map((camera) => String(camera).trim()).filter(Boolean)
    : [];
  if (!tenantId || !username || !password) {
    throw new Error(`tenant matrix entry ${index} must resolve tenantId, username, and password`);
  }
  return {
    tenantId,
    label,
    username,
    password,
    credentialLabel: String(entry.credentialLabel ?? 'tenant-web-user'),
    expectedCameras,
  };
}

export function asArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.items)) return value.data.items;
  if (Array.isArray(value?.cameras)) return value.cameras;
  if (Array.isArray(value?.data?.cameras)) return value.data.cameras;
  return [];
}

export function cameraRegistryId(camera) {
  return String(camera?.id || camera?.registryId || camera?.deviceId || '').trim();
}

export function cameraShortId(camera) {
  return String(camera?.cameraId || camera?.shortId || camera?.sourceCameraId || '').trim();
}

export function cameraAgentId(camera) {
  return String(camera?.agentId || camera?.floorId || camera?.floor?.id || '').trim();
}

export function extractTrend(payload) {
  const candidates = [
    payload?.data?.trend,
    payload?.trend,
    payload?.data?.trendData,
    payload?.trendData,
    payload?.data?.history,
    payload?.history,
    payload?.data?.series,
    payload?.series,
    payload?.data?.points,
    payload?.points,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

export function buildAlertsStatsPath({ severity, from, to } = {}) {
  const params = new URLSearchParams();
  if (severity) params.set('severity', String(severity));
  if (from !== undefined) params.set('from', String(from));
  if (to !== undefined) params.set('to', String(to));
  const query = params.toString();
  return `/web-api/alerts/stats${query ? `?${query}` : ''}`;
}

function numberValue(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function summarizeTrend(trend) {
  let entries = 0;
  let trueOccupancy = 0;
  let peakOccupancy = 0;
  let nonZeroBuckets = 0;
  for (const row of trend) {
    const rowEntries = numberValue(
      row.entries ?? row.entryCount ?? row.flow ?? row.flowVolume ?? row.count,
    );
    const rowOccupancy = numberValue(
      row.trueOccupancy ??
        row.avg_occupancy ??
        row.avgOccupancy ??
        row.occupancy ??
        row.peopleCount,
    );
    const rowPeak = numberValue(
      row.peakOccupancy ?? row.peak_occupancy ?? row.maxOccupancy ?? row.peak ?? row.peopleCount,
    );
    entries += rowEntries;
    trueOccupancy += rowOccupancy;
    peakOccupancy = Math.max(peakOccupancy, rowPeak);
    if (rowEntries > 0 || rowOccupancy > 0 || rowPeak > 0) {
      nonZeroBuckets += 1;
    }
  }
  return {
    trendCount: trend.length,
    nonZeroBuckets,
    entries,
    trueOccupancy,
    peakOccupancy,
  };
}

async function readJson(api, path) {
  const response = await api.fetch(path, { headers: { accept: 'application/json' } });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status(), textDigest: sha256(text), json };
}

async function ensureLegal(api) {
  const current = await readJson(api, '/web-api/legal/me');
  if (current.status !== 200) {
    throw new Error(`legal status failed status=${current.status}`);
  }
  if (current.json?.productAccessAllowed === true) {
    return { acceptedBeforeProof: true };
  }
  const accepted = await api.fetch('/web-api/legal/accept', { method: 'POST' });
  if (accepted.status() >= 300) {
    throw new Error(`legal accept failed status=${accepted.status()}`);
  }
  return { acceptedBeforeProof: false };
}

async function readTenant(spec, baseURL) {
  const cookies = await bootstrapCookies(
    { tenantId: spec.tenantId, username: spec.username, password: spec.password },
    baseURL,
  );
  const api = await playwrightRequest.newContext({
    baseURL,
    ignoreHTTPSErrors: env('E2E_IGNORE_HTTPS_ERRORS', '1') === '1',
    storageState: { cookies, origins: [] },
  });
  try {
    const legal = await ensureLegal(api);
    const registry = await readJson(api, '/web-api/cameras/registry');
    const live = await readJson(api, '/web-api/live/cameras');
    const dashboard = await readJson(api, '/web-api/dashboard/snapshot');
    const analyticsKpis = await readJson(api, '/web-api/analytics/kpis');
    const analyticsTrends = await readJson(api, '/web-api/analytics/trends?range=day');
    const alerts = await readJson(api, '/web-api/alerts?limit=100&severity=all');
    const now = Date.now();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const alertsStatsDefault = await readJson(api, buildAlertsStatsPath({ severity: 'all' }));
    const alertsStatsAllTime = await readJson(
      api,
      buildAlertsStatsPath({ severity: 'all', from: 0, to: now }),
    );
    const alertsStatsTodayCriticalHigh = await readJson(
      api,
      buildAlertsStatsPath({
        severity: 'critical,high',
        from: startOfDay.getTime(),
        to: now,
      }),
    );
    const cameras = asArray(registry.json)
      .map((camera) => ({
        id: cameraRegistryId(camera),
        cameraId: cameraShortId(camera),
        agentId: cameraAgentId(camera),
        name: camera?.name || camera?.label || camera?.displayName || '',
        streamStatus: camera?.streamStatus || camera?.status || '',
        aiHdRunning: Boolean(camera?.streamRuntime?.aiHdRunning),
        sdRunning: Boolean(camera?.streamRuntime?.sdRunning),
      }))
      .filter((camera) => camera.id);
    const unitHistories = [];
    for (const camera of cameras) {
      const history = await readJson(
        api,
        `/web-api/analytics/units/${encodeURIComponent(camera.id)}/history?range=day&type=camera`,
      );
      unitHistories.push({
        id: camera.id,
        cameraId: camera.cameraId,
        agentId: camera.agentId,
        status: history.status,
        ...summarizeTrend(extractTrend(history.json)),
      });
    }
    const dashboardData = dashboard.json?.data ?? dashboard.json ?? {};
    const analyticsData = analyticsKpis.json?.data ?? analyticsKpis.json ?? {};
    const liveItems = asArray(live.json);
    const alertsItems = asArray(alerts.json);
    return {
      tenantId: spec.tenantId,
      label: spec.label,
      credentialLabel: spec.credentialLabel,
      legal,
      statuses: {
        registry: registry.status,
        live: live.status,
        dashboard: dashboard.status,
        analyticsKpis: analyticsKpis.status,
        analyticsTrends: analyticsTrends.status,
        alerts: alerts.status,
        alertsStatsDefault: alertsStatsDefault.status,
        alertsStatsAllTime: alertsStatsAllTime.status,
        alertsStatsTodayCriticalHigh: alertsStatsTodayCriticalHigh.status,
      },
      registryCameraCount: cameras.length,
      liveCameraCount: liveItems.length,
      liveOnlineCount: liveItems.filter((camera) =>
        /online|up|healthy/i.test(
          String(camera.status || camera.streamStatus || camera.state || ''),
        ),
      ).length,
      dashboard: {
        peopleCount: dashboardData.peopleCount ?? dashboardData.occupancy ?? null,
        camerasOnline: dashboardData.camerasOnline ?? null,
        camerasTotal: dashboardData.camerasTotal ?? null,
        floorPeople: (dashboardData.floors || []).map((floor) => ({
          floorId: floor.id || floor.floorId,
          peopleCount: floor.peopleCount ?? floor.occupancy ?? null,
          camerasLive: floor.camerasLive ?? floor.camerasOnline ?? null,
          camerasTotal: floor.camerasTotal ?? null,
        })),
      },
      analyticsKpis: analyticsData,
      analyticsTrendSummary: summarizeTrend(
        asArray(analyticsTrends.json?.data ?? analyticsTrends.json),
      ),
      alerts: {
        listCount: alertsItems.length,
        listMetaTotal: alerts.json?.meta?.total ?? null,
        statsDefaultTotal:
          alertsStatsDefault.json?.total ?? alertsStatsDefault.json?.data?.total ?? null,
        statsDefaultFrom:
          alertsStatsDefault.json?.from ?? alertsStatsDefault.json?.data?.from ?? null,
        statsDefaultTo: alertsStatsDefault.json?.to ?? alertsStatsDefault.json?.data?.to ?? null,
        statsAllTimeTotal:
          alertsStatsAllTime.json?.total ?? alertsStatsAllTime.json?.data?.total ?? null,
        statsTodayCriticalHighTotal:
          alertsStatsTodayCriticalHigh.json?.total ??
          alertsStatsTodayCriticalHigh.json?.data?.total ??
          null,
      },
      cameras,
      unitHistories,
      expectedCameraStatus: spec.expectedCameras.map((id) => {
        const found = unitHistories.find((unit) => unit.id === id);
        return {
          id,
          found: Boolean(found),
          positive: Boolean(found && found.nonZeroBuckets > 0),
          summary: found || null,
        };
      }),
    };
  } finally {
    await api.dispose();
  }
}

export async function runReadback({ baseURL, output, matrix, runId }) {
  const result = {
    suite: 'all-camera-redis-post-publish-api-readback',
    ok: false,
    baseURL,
    runId,
    generatedAt: new Date().toISOString(),
    tenants: [],
  };
  for (const spec of matrix) {
    try {
      result.tenants.push(await readTenant(spec, baseURL));
    } catch (error) {
      result.tenants.push({
        tenantId: spec.tenantId,
        ok: false,
        error: String(error?.message || error),
      });
    }
  }
  result.ok = result.tenants.every(
    (tenant) =>
      !tenant.error && Object.values(tenant.statuses || {}).every((status) => status === 200),
  );
  result.allExpectedCamerasPositive = result.tenants.every((tenant) =>
    (tenant.expectedCameraStatus || []).every((item) => item.positive),
  );
  result.tenantIsolationDigest = sha256(
    JSON.stringify(
      result.tenants.map((tenant) => ({
        tenantId: tenant.tenantId,
        cameras: tenant.cameras?.map((camera) => camera.id),
      })),
    ),
  );
  if (output) {
    mkdirSync(dirname(resolve(output)), { recursive: true });
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
  }
  return result;
}

async function main() {
  const args = parseArgs();
  const matrix = loadMatrix(args);
  const result = await runReadback({
    baseURL: args.baseURL.replace(/\/$/, ''),
    output: args.output,
    matrix,
    runId: args.runId || (args.output && existsSync(args.output) ? '' : undefined),
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: result.ok,
        allExpectedCamerasPositive: result.allExpectedCamerasPositive,
        runId: result.runId,
        tenants: result.tenants.map((tenant) => ({
          tenantId: tenant.tenantId,
          error: tenant.error,
          registryCameraCount: tenant.registryCameraCount,
          liveOnlineCount: tenant.liveOnlineCount,
          dashboard: tenant.dashboard,
          analyticsKpis: tenant.analyticsKpis,
          alerts: tenant.alerts,
          expectedCameraStatus: tenant.expectedCameraStatus,
        })),
      },
      null,
      2,
    )}\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : String(error));
    process.exit(1);
  });
}
