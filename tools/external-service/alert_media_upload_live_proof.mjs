#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { STAGING_INGEST_BASE, stagingIngestBase, canonicalCameraFromTopology, prepareNativeMedia, putNativeMedia } from './native-media-upload.mjs';

const DEFAULT_INGEST_BASE = STAGING_INGEST_BASE;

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
      : undefined,
    timeout: 30000,
  };

  return new Promise((resolveResult, reject) => {
    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          // Keep JSON null; callers receive a digest instead of raw body.
        }
        resolveResult({
          status: res.statusCode,
          headers: res.headers,
          bodyText: text,
          bodyDigest: sha256(text),
          json,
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
  return canonicalCameraFromTopology(topology, env('VEYVIZ_ALERT_CAMERA_ID'));
}

function chooseZone(topology, camera) {
  const zones = topology?.data?.zones;
  const zoneId = env('VEYVIZ_ALERT_ZONE_ID', camera.zoneId);
  const zone = Array.isArray(zones) ? zones.find((entry) => entry.id === zoneId) : undefined;
  return {
    id: zoneId,
    name: zone?.name ?? camera.name ?? zoneId,
  };
}

async function main() {
  const certPath = resolve(requiredEnv('VEYVIZ_SERVICE_CLIENT_CERT_PATH'));
  const keyPath = resolve(requiredEnv('VEYVIZ_SERVICE_CLIENT_KEY_PATH'));
  const mediaPath = resolve(requiredEnv('VEYVIZ_ALERT_MEDIA_FILE'));
  const contentType = requiredEnv('VEYVIZ_ALERT_MEDIA_CONTENT_TYPE');
  const recordingMediaPath = env('VEYVIZ_ALERT_RECORDING_MEDIA_FILE')
    ? resolve(requiredEnv('VEYVIZ_ALERT_RECORDING_MEDIA_FILE'))
    : undefined;
  const recordingContentType = recordingMediaPath
    ? requiredEnv('VEYVIZ_ALERT_RECORDING_MEDIA_CONTENT_TYPE')
    : undefined;
  const tenantId = env('VEYVIZ_PROOF_TENANT_ID', 'unknown-tenant');
  const ingestBase = stagingIngestBase(env('VEYVIZ_INGEST_BASE_URL', DEFAULT_INGEST_BASE));
  const outputPath = resolve(
    env(
      'VEYVIZ_PROOF_OUTPUT',
      `artifacts/external-ai-live-proof/${tenantId}-alert-media-upload-url-proof.json`,
    ),
  );

  for (const file of [certPath, keyPath, mediaPath, recordingMediaPath].filter(Boolean)) {
    if (!existsSync(file)) throw new Error(`file does not exist: ${file}`);
  }
  const snapshotFacts = prepareNativeMedia(readFileSync(mediaPath), contentType);
  const recordingFacts = recordingMediaPath ? prepareNativeMedia(readFileSync(recordingMediaPath), recordingContentType) : undefined;

  const topology = await requestJson(`${ingestBase}/api/topology/snapshot`, {
    certPath,
    keyPath,
  });
  if (topology.status !== 200 || !topology.json) {
    throw new Error(`topology snapshot failed status=${topology.status}`);
  }

  const camera = chooseCamera(topology.json);
  const agentId = camera.agentId;
  const zone = chooseZone(topology.json, camera);
  const now = Date.now();
  const alertId = `${env('VEYVIZ_ALERT_ID_PREFIX', 'external-ai-media-proof')}-${now}`;
  const fileName = basename(mediaPath);

  const uploadUrl = await requestJson(`${ingestBase}/api/media/alerts/upload-url`, {
    method: 'POST',
    certPath,
    keyPath,
    body: {
      alertId,
      camera: { id: camera.id },
      kind: 'snapshot',
      contentType,
      fileName,
      ttlSeconds: Number(env('VEYVIZ_ALERT_MEDIA_UPLOAD_TTL_SECONDS', '300')),
      sizeBytes: snapshotFacts.sizeBytes,
      md5Base64: snapshotFacts.md5Base64,
    },
  });
  if (uploadUrl.status !== 201 && uploadUrl.status !== 200) {
    throw new Error(`upload-url failed status=${uploadUrl.status}`);
  }
  const uploadData = uploadUrl.json?.data ?? uploadUrl.json;
  const upload = await putNativeMedia(uploadData, snapshotFacts, { mediaKind: 'alert' });
  if (upload.status < 200 || upload.status > 299) {
    throw new Error(`signed upload PUT failed status=${upload.status}`);
  }

  let recordingUploadUrl = null;
  let recordingUpload = null;
  if (recordingMediaPath && recordingContentType) {
    recordingUploadUrl = await requestJson(`${ingestBase}/api/media/alerts/upload-url`, {
      method: 'POST',
      certPath,
      keyPath,
      body: {
        alertId,
        camera: { id: camera.id },
        kind: 'alertRecording',
        contentType: recordingContentType,
        fileName: basename(recordingMediaPath),
        ttlSeconds: Number(env('VEYVIZ_ALERT_MEDIA_UPLOAD_TTL_SECONDS', '300')),
        sizeBytes: recordingFacts.sizeBytes,
        md5Base64: recordingFacts.md5Base64,
      },
    });
    if (recordingUploadUrl.status !== 201 && recordingUploadUrl.status !== 200) {
      throw new Error(`recording upload-url failed status=${recordingUploadUrl.status}`);
    }
    const recordingUploadData = recordingUploadUrl.json?.data ?? recordingUploadUrl.json;
    recordingUpload = await putNativeMedia(recordingUploadData, recordingFacts, { mediaKind: 'alert' });
    if (recordingUpload.status < 200 || recordingUpload.status > 299) {
      throw new Error(`recording signed upload PUT failed status=${recordingUpload.status}`);
    }
  }

  const recordingUploadData = recordingUploadUrl?.json?.data ?? recordingUploadUrl?.json;

  const payload = {
    alertId,
    type: env('VEYVIZ_ALERT_TYPE', 'crowd_threshold_exceeded'),
    severity: env('VEYVIZ_ALERT_SEVERITY', 'medium'),
    category: env('VEYVIZ_ALERT_CATEGORY', 'operational'),
    timestamp: now,
    camera: {
      id: camera.id,
      name: camera.name ?? camera.id,
    },
    floor: {
      id: agentId,
      name: env('VEYVIZ_ALERT_FLOOR_NAME', agentId),
    },
    zone,
    snapshot: upload.media,
    ...(recordingUploadData && recordingMediaPath
      ? {
          alertRecording: recordingUpload.media,
        }
      : {}),
    metadata: {
      source: 'codex-external-ai-upload-url-live-proof',
      proofToken: alertId,
      registryId: camera.id,
      canonicalCameraId: camera.id,
      agentId,
      tenantEvidenceLabel: tenantId,
      uploadUrlFlow: true,
    },
  };

  const ingest = await requestJson(`${ingestBase}/api/media/alerts`, {
    method: 'POST',
    certPath,
    keyPath,
    body: payload,
  });
  if (ingest.status !== 201 && ingest.status !== 200) {
    throw new Error(`alert ingest failed status=${ingest.status}`);
  }

  const artifact = {
    suite: 'external-ai-alert-media-upload-url-live-proof',
    ok: true,
    generatedAt: new Date().toISOString(),
    tenantId,
    alertId,
    ingestBase,
    checks: [
      {
        id: 'topology-snapshot',
        ok: true,
        status: topology.status,
        cameraCount: topology.json?.data?.cameras?.length ?? 0,
        selectedCamera: {
          id: camera.id,
          cameraId: camera.cameraId,
          agentId,
          zoneId: zone.id,
        },
      },
      {
        id: 'upload-url-issued',
        ok: true,
        status: uploadUrl.status,
        bucket: uploadData.bucket,
        objectKey: uploadData.objectKey,
        expiresAt: uploadData.expiresAt,
        uploadGrantId: upload.media.uploadGrantId,
        uploadUrlPrinted: false,
      },
      {
        id: 'signed-upload-put',
        ok: true,
        status: upload.status,
        contentType,
        bytes: snapshotFacts.sizeBytes,
      },
      ...(recordingUploadUrl && recordingUpload && recordingUploadData && recordingMediaPath
        ? [
            {
              id: 'recording-upload-url-issued',
              ok: true,
              status: recordingUploadUrl.status,
              bucket: recordingUploadData.bucket,
              objectKey: recordingUploadData.objectKey,
              expiresAt: recordingUploadData.expiresAt,
              uploadGrantId: recordingUpload.media.uploadGrantId,
              uploadUrlPrinted: false,
            },
            {
              id: 'recording-signed-upload-put',
              ok: true,
              status: recordingUpload.status,
              contentType: recordingContentType,
              bytes: recordingFacts.sizeBytes,
            },
          ]
        : []),
      {
        id: 'alert-ingest',
        ok: true,
        status: ingest.status,
        responseDigest: ingest.bodyDigest,
      },
    ],
    requestSummary: {
      cameraId: payload.camera.id,
      agentId,
      zoneId: zone.id,
      snapshotBucket: payload.snapshot.bucket,
      snapshotObjectKey: payload.snapshot.objectKey,
      snapshotUploadGrantId: payload.snapshot.uploadGrantId,
      alertRecordingBucket: payload.alertRecording?.bucket,
      alertRecordingObjectKey: payload.alertRecording?.objectKey,
      alertRecordingUploadGrantId: payload.alertRecording?.uploadGrantId,
    },
    rawSecretMaterialPrinted: false,
    signedUploadUrlPrinted: false,
  };

  mkdirSync(resolve(outputPath, '..'), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  console.log(
    JSON.stringify({
      ok: true,
      suite: artifact.suite,
      tenantId,
      alertId,
      outputPath,
    }),
  );
}

main().catch((error) => {
  console.error(error?.message ?? String(error));
  process.exit(1);
});
