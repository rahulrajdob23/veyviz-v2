#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { resolve } from 'node:path';

const DEFAULT_INGEST_BASE = 'https://hubingest.veyviz.com/ingest-api';

function env(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

function requiredEnv(name) {
  const value = env(name);
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function redactBody(json, text) {
  if (json && typeof json === 'object') {
    const data = JSON.stringify(json);
    const safeFields = {};
    for (const key of [
      'acknowledged',
      'accepted',
      'replayed',
      'cameraId',
      'siteId',
      'direction',
      'timestamp',
      'status',
    ]) {
      const value = json[key];
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        safeFields[key] = value;
      }
    }
    if (json.materialized && typeof json.materialized === 'object') {
      const materialized = json.materialized;
      safeFields.materialized = {};
      for (const key of [
        'materialized',
        'sourceEventIdHash',
        'lnprUpserted',
        'visitSessionUpserted',
      ]) {
        const value = materialized[key];
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          safeFields.materialized[key] = value;
        }
      }
      if (Object.keys(safeFields.materialized).length === 0) {
        delete safeFields.materialized;
      }
    }
    const problem =
      typeof json.type === 'string' ||
      typeof json.title === 'string' ||
      typeof json.detail === 'string'
        ? {
            type: typeof json.type === 'string' ? json.type : undefined,
            title: typeof json.title === 'string' ? json.title : undefined,
            status: typeof json.status === 'number' ? json.status : undefined,
            detail: typeof json.detail === 'string' ? json.detail.slice(0, 500) : undefined,
          }
        : undefined;
    return {
      digest: sha256(data),
      keys: Object.keys(json).slice(0, 20),
      ...(Object.keys(safeFields).length > 0 ? { safeFields } : {}),
      ...(problem ? { problem } : {}),
    };
  }
  return {
    digest: sha256(text ?? ''),
    keys: [],
  };
}

function requestJson(urlValue, { method = 'GET', certPath, keyPath, body } = {}) {
  const url = new URL(urlValue);
  const bodyText = body ? JSON.stringify(body) : undefined;
  const options = {
    method,
    hostname: url.hostname,
    port: url.port || 443,
    path: `${url.pathname}${url.search}`,
    cert: certPath ? readFileSync(certPath) : undefined,
    key: keyPath ? readFileSync(keyPath) : undefined,
    headers: bodyText
      ? {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(bodyText),
        }
      : {
          accept: 'application/json',
        },
    timeout: Number(env('VEYVIZ_PROOF_REQUEST_TIMEOUT_MS', '45000')),
  };

  return new Promise((resolveResult, reject) => {
    const startedAt = Date.now();
    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        resolveResult({
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
          json,
          text,
          body: redactBody(json, text),
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    if (bodyText) req.write(bodyText);
    req.end();
  });
}

function chooseCamera(topology) {
  const cameras = topology?.data?.cameras;
  if (!Array.isArray(cameras) || cameras.length === 0) {
    throw new Error('topology snapshot did not include any cameras');
  }
  const requested = env('VEYVIZ_PROOF_CAMERA_ID');
  const selected = requested
    ? cameras.find((camera) => camera.id === requested || camera.cameraId === requested)
    : (cameras.find((camera) => camera.permitted !== false) ?? cameras[0]);
  if (!selected) {
    throw new Error(`camera ${requested} was not present in topology snapshot`);
  }
  return selected;
}

function chooseZone(topology, camera) {
  const zones = topology?.data?.zones;
  const zoneId = env('VEYVIZ_PROOF_ZONE_ID', camera.zoneId);
  const zone = Array.isArray(zones) ? zones.find((entry) => entry.id === zoneId) : undefined;
  return {
    id: zoneId,
    name: env('VEYVIZ_PROOF_ZONE_NAME', zone?.name ?? camera.name ?? zoneId),
  };
}

function okStatus(status) {
  return status === 200 || status === 201;
}

async function main() {
  const certPath = resolve(requiredEnv('VEYVIZ_SERVICE_CLIENT_CERT_PATH'));
  const keyPath = resolve(requiredEnv('VEYVIZ_SERVICE_CLIENT_KEY_PATH'));
  const tenantId = requiredEnv('VEYVIZ_PROOF_TENANT_ID');
  const ingestBase = env('VEYVIZ_INGEST_BASE_URL', DEFAULT_INGEST_BASE).replace(/\/$/, '');
  const outputPath = resolve(
    env(
      'VEYVIZ_PROOF_OUTPUT',
      `artifacts/live-war-room/${new Date().toISOString().slice(0, 10)}-${tenantId}-lpr-recording-proof.json`,
    ),
  );

  for (const file of [certPath, keyPath]) {
    if (!existsSync(file)) {
      throw new Error(`file does not exist: ${file}`);
    }
  }

  const topology = await requestJson(`${ingestBase}/api/topology/snapshot`, {
    certPath,
    keyPath,
  });
  if (!okStatus(topology.status) || !topology.json) {
    throw new Error(`topology snapshot failed status=${topology.status}`);
  }

  const camera = chooseCamera(topology.json);
  const agentId = env('VEYVIZ_PROOF_AGENT_ID', camera.agentId);
  if (!agentId) {
    throw new Error(
      'selected camera does not have an agentId and VEYVIZ_PROOF_AGENT_ID was not set',
    );
  }
  const zone = chooseZone(topology.json, camera);
  const now = Date.now();
  const runId = env('VEYVIZ_PROOF_RUN_ID', `external-service-proof-${now}`);
  const plateText = env('VEYVIZ_PROOF_PLATE_TEXT', `KA05${String(now).slice(-6)}`);

  const lprPayload = {
    timestamp: now,
    camera: {
      id: env('VEYVIZ_LPR_PAYLOAD_CAMERA_ID', camera.cameraId ?? camera.id),
      name: camera.name ?? camera.cameraId ?? camera.id,
    },
    agent: {
      id: agentId,
      name: env('VEYVIZ_PROOF_AGENT_NAME', agentId),
    },
    zone,
    plate: {
      text: plateText,
      confidence: Number(env('VEYVIZ_PROOF_PLATE_CONFIDENCE', '0.94')),
    },
    snapshot: {
      publicUrl: env('VEYVIZ_PROOF_SNAPSHOT_PUBLIC_URL', 'https://hub.veyviz.com/pwa-512x512.png'),
    },
    metadata: {
      source: 'codex-external-service-live-proof',
      runId,
      sourceEventIdOmittedOnPurpose: true,
    },
  };

  const lpr = await requestJson(`${ingestBase}/api/lpr/recognitions`, {
    method: 'POST',
    certPath,
    keyPath,
    body: lprPayload,
  });

  const recordingBucket = requiredEnv('VEYVIZ_RECORDING_BUCKET');
  const recordingObjectKey = requiredEnv('VEYVIZ_RECORDING_OBJECT_KEY');
  const recordingId = env('VEYVIZ_RECORDING_ID', `${runId}-recording`);
  const recordingStart = Number(env('VEYVIZ_RECORDING_START_MS', String(now - 10000)));
  const recordingEnd = Number(env('VEYVIZ_RECORDING_END_MS', String(now)));
  const recordingPayload = {
    recordingId,
    camera: {
      id: env('VEYVIZ_RECORDING_PAYLOAD_CAMERA_ID', camera.cameraId ?? camera.id),
      name: camera.name ?? camera.cameraId ?? camera.id,
    },
    floor: {
      id: agentId,
      name: env('VEYVIZ_PROOF_FLOOR_NAME', agentId),
    },
    zone,
    time: {
      start: recordingStart,
      end: recordingEnd,
    },
    media: {
      bucket: recordingBucket,
      objectKey: recordingObjectKey,
      durationSeconds: Number(env('VEYVIZ_RECORDING_DURATION_SECONDS', '10')),
    },
    metadata: {
      source: 'codex-external-service-live-proof',
      runId,
      sourceAlertId: env('VEYVIZ_RECORDING_SOURCE_ALERT_ID'),
      registryId: camera.id,
      sourceCameraId: camera.cameraId ?? camera.id,
      agentId,
    },
  };

  const recording = await requestJson(`${ingestBase}/api/media/recordings`, {
    method: 'POST',
    certPath,
    keyPath,
    body: recordingPayload,
  });

  const artifact = {
    suite: 'external-service-lpr-recording-live-proof',
    ok: okStatus(lpr.status) && okStatus(recording.status),
    generatedAt: new Date().toISOString(),
    tenantId,
    ingestBase,
    runId,
    selectedCamera: {
      id: camera.id,
      cameraId: camera.cameraId,
      agentId,
      zoneId: zone.id,
    },
    checks: [
      {
        id: 'topology-snapshot-status',
        ok: okStatus(topology.status),
        status: topology.status,
        durationMs: topology.durationMs,
        cameraCount: topology.json?.data?.cameras?.length ?? 0,
      },
      {
        id: 'lpr-ingest-clean',
        ok: okStatus(lpr.status),
        status: lpr.status,
        durationMs: lpr.durationMs,
        body: lpr.body,
        sourceEventIdOmittedOnPurpose: true,
      },
      {
        id: 'recording-ingest-clean',
        ok: okStatus(recording.status),
        status: recording.status,
        durationMs: recording.durationMs,
        body: recording.body,
      },
    ],
    requestSummary: {
      lprCameraId: lprPayload.camera.id,
      lprAgentId: agentId,
      lprPlateText: plateText,
      recordingId,
      recordingCameraId: recordingPayload.camera.id,
      recordingBucket,
      recordingObjectKey,
    },
    rawSecretMaterialPrinted: false,
  };

  mkdirSync(resolve(outputPath, '..'), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  console.log(
    JSON.stringify({
      ok: artifact.ok,
      suite: artifact.suite,
      tenantId,
      runId,
      outputPath,
      lprStatus: lpr.status,
      recordingStatus: recording.status,
    }),
  );

  if (!artifact.ok) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error?.message ?? String(error));
  process.exit(1);
});
