#!/usr/bin/env node
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign,
  verify,
  X509Certificate,
} from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const webRequire = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium, expect } = webRequire('@playwright/test');
const execFileAsync = promisify(execFile);
const authBootstrap = resolve('apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs');

async function bootstrapCookies({ tenantId, username, password }, baseURL) {
  const { stdout } = await execFileAsync('node', [authBootstrap], {
    cwd: resolve('apps/web'), timeout: 240_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, E2E_WEB_BASE_URL: baseURL, E2E_IGNORE_HTTPS_ERRORS: '1',
      E2E_DEFAULT_TENANT: tenantId, E2E_PROD_ADMIN_USERNAME: '', E2E_PROD_ADMIN_PASSWORD: '',
      E2E_PROD_USERNAME: username, E2E_PROD_PASSWORD: password },
  });
  return JSON.parse(stdout);
}

function fixturePassword(masterSecret, runId, realm, persona) {
  return `${createHmac('sha256', masterSecret)
    .update(JSON.stringify(['veyviz-staging-fixture-v1', runId, realm, persona]))
    .digest('base64url')}aA1!`;
}

const baseURL = 'https://staging.veyviz.com';
const tenantId = 'gated-community';
let siteId = null;
let floorId = null;
let zoneId = null;
let cameraId = null;
let recordingId = `v01-current-${Date.now()}`;
const clientId = 'v01-current-recording-client';
const roleId = 'v01-current-recording-role';
const bindingId = 'v01-current-recording-binding';
const expected = {
  bytes: 4_392_489,
  sha256: 'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f',
  from: null,
  to: null,
};
const clipPath = resolve(process.env.V01_CLIP_PATH ?? 'tools/quality/v01-synthetic-people-vehicles.mp4');
const output = '/workspace/v01-output/v01-current-revalidation.actual.json';
const proof = {
  schema: 'v01-current-revalidation-v1',
  familyId: 'V01',
  target: 'veyviz-staging',
  recordingId,
  cameraId,
  assertion: 'Current owner metadata, exact stored bytes and actual advancing/seekable decoded playback remain valid.',
  writes: 0,
};

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

const der = (tag, value) => {
  const bytes = Buffer.from(value);
  const length = bytes.length < 128
    ? Buffer.from([bytes.length])
    : (() => {
        let hex = bytes.length.toString(16);
        if (hex.length % 2) hex = `0${hex}`;
        const encoded = Buffer.from(hex, 'hex');
        return Buffer.concat([Buffer.from([0x80 | encoded.length]), encoded]);
      })();
  return Buffer.concat([Buffer.from([tag]), length, bytes]);
};
const sequence = (...values) => der(0x30, Buffer.concat(values));

function createCsr(subjectId) {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = pair.publicKey.export({ type: 'spki', format: 'der' });
  const commonName = der(
    0x31,
    sequence(der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from(subjectId))),
  );
  const info = sequence(
    der(0x02, Buffer.from([0])),
    sequence(commonName),
    spki,
    der(0xa0, Buffer.alloc(0)),
  );
  const signature = sign('sha256', info, pair.privateKey);
  if (!verify('sha256', info, pair.publicKey, signature)) throw new Error('V01 CSR verification failed');
  const request = sequence(
    info,
    sequence(der(0x06, Buffer.from('2a864886f70d01010b', 'hex')), der(0x05, Buffer.alloc(0))),
    der(0x03, Buffer.concat([Buffer.from([0]), signature])),
  );
  return {
    key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicKey: pair.publicKey,
    csr: `-----BEGIN CERTIFICATE REQUEST-----\n${request.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE REQUEST-----\n`,
  };
}

function machinePost(urlValue, { certificate, privateKey, body }) {
  const url = new URL(urlValue);
  const bytes = Buffer.from(JSON.stringify(body));
  return new Promise((resolveRequest, reject) => {
    const request = https.request({
      protocol: 'https:',
      hostname: url.hostname,
      port: url.port || 443,
      path: `${url.pathname}${url.search}`,
      method: 'POST',
      cert: certificate,
      key: privateKey,
      rejectUnauthorized: true,
      headers: {
        'content-type': 'application/json',
        'content-length': String(bytes.length),
      },
      timeout: 30_000,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const responseBytes = Buffer.concat(chunks);
        let json = null;
        try { json = responseBytes.length ? JSON.parse(responseBytes) : null; } catch { json = null; }
        resolveRequest({ status: response.statusCode, json, responseBytes });
      });
    });
    request.on('timeout', () => request.destroy(new Error('V01 machine request timed out')));
    request.on('error', reject);
    request.end(bytes);
  });
}

function unwrap(value) {
  return value?.data ?? value;
}

function rows(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  if (json?.data && typeof json.data === 'object') return rows(json.data);
  if (Array.isArray(json?.items)) return json.items;
  if (Array.isArray(json?.rows)) return json.rows;
  return [];
}

async function jsonResponse(response) {
  const text = await response.text();
  return { status: response.status(), json: text ? JSON.parse(text) : null };
}

async function main() {
  const masterSecret = process.env.V01_ADMIN_MASTER_PASSWORD?.trim();
  if (!masterSecret) throw new Error('V01_ADMIN_MASTER_PASSWORD is required');
  const cookies = await bootstrapCookies({
    tenantId: 'gated-community',
    username: 'stg133-20261010-r01.admin@acceptance.veyviz.invalid',
    password: fixturePassword(masterSecret, 'stg133-20261010-r01', 'gated-community', 'admin'),
  }, baseURL);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.addCookies(cookies);
  let issuedCertificateActive = false;
  const adminPost = async (route, body, { sensitive = false } = {}) => {
    const response = await context.request.post(`${baseURL}${route}`, { data: body });
    const parsed = await jsonResponse(response);
    proof.writes += 1;
    proof.ownerOperations ??= [];
    proof.ownerOperations.push({
      method: 'POST',
      route,
      status: parsed.status,
      ...(sensitive ? { responseStored: false } : {}),
    });
    if (![200, 201].includes(parsed.status)) {
      throw new Error(`V01 owner operation refused ${route} HTTP ${parsed.status}`);
    }
    return unwrap(parsed.json);
  };
  try {
    const legalResponse = await context.request.get(`${baseURL}/web-api/legal/me`);
    const legalBody = await jsonResponse(legalResponse);
    proof.legal = {
      status: legalBody.status,
      productAccessAllowed: legalBody.json?.productAccessAllowed,
    };
    if (legalBody.status !== 200 || legalBody.json?.productAccessAllowed !== true) {
      throw new Error('The admitted V01 actor does not currently have product access');
    }
    const iamResponse = await context.request.get(`${baseURL}/web-api/iam/me`);
    const iamBody = await jsonResponse(iamResponse);
    const iam = unwrap(iamBody.json);
    const permissions = [...new Set([...(iam?.permissions ?? []), ...(iam?.scopedPermissions ?? [])])];
    const requiredPermissions = [
      'camera.registry.read',
      'topology.zones.read',
      'topology.service_identity.configure',
      'iam.roles.write',
      'iam.bindings.grant',
    ];
    proof.actor = {
      iamStatus: iamBody.status,
      principalQualified: iam?.principalIds?.includes('7e232969-dd03-4b4f-b8b0-e5532e01bc2a') === true,
      permissionsCount: permissions.length,
      permissionsSha256: sha256(Buffer.from(JSON.stringify([...permissions].sort()))),
      requiredPermissionsPresent: requiredPermissions.every((permission) => permissions.includes(permission)),
    };
    if (iamBody.status !== 200 || !proof.actor.principalQualified || !proof.actor.requiredPermissionsPresent) {
      throw new Error('The controlled V01 fixture administrator is not currently admitted');
    }

    const inputClip = readFileSync(clipPath);
    if (inputClip.length !== expected.bytes || sha256(inputClip) !== expected.sha256) {
      throw new Error('The controlled V01 input clip does not match the original accepted bytes');
    }

    const cameraResponse = await context.request.get(`${baseURL}/web-api/cameras?limit=100`);
    const cameraBody = await jsonResponse(cameraResponse);
    const cameras = rows(cameraBody.json);
    if (cameraBody.status !== 200) {
      throw new Error(`The V01 camera lookup failed HTTP ${cameraBody.status}`);
    }
    const selectedCamera = cameras.find((candidate) => candidate?.permitted !== false &&
      typeof candidate?.id === 'string' && typeof candidate?.siteId === 'string' &&
      typeof candidate?.agentId === 'string');
    if (!selectedCamera) {
      throw new Error('The controlled V01 actor has no currently permitted camera');
    }
    cameraId = selectedCamera.id;
    siteId = selectedCamera.siteId;
    floorId = selectedCamera.agentId;
    const zonesResponse = await context.request.get(`${baseURL}/web-api/zones`);
    const zonesBody = await jsonResponse(zonesResponse);
    const zones = rows(zonesBody.json);
    const selectedZone = zones.find((candidate) => candidate?.id === selectedCamera.zoneId) ??
      zones.find((candidate) => candidate?.floorId === floorId);
    if (zonesBody.status !== 200 || !selectedZone?.id) {
      throw new Error('The selected V01 camera has no currently readable zone');
    }
    zoneId = selectedZone.id;
    proof.cameraId = cameraId;
    proof.coordinates = { siteId, floorId, zoneId, cameraId };

    let clientBody = { status: null, json: null };
    let client = null;
    const initialClientResponse = await context.request.get(`${baseURL}/web-api/service-clients/${clientId}`);
    clientBody = await jsonResponse(initialClientResponse);
    if (clientBody.status === 404) {
      await adminPost('/web-api/service-clients', {
        clientId,
        displayName: `V01 current recording proof ${recordingId}`,
        description: 'Run-owned recording ingest identity for current V01 acceptance proof',
        requestedPurposes: ['recordings_ingest'],
        adminStatus: 'active',
        environment: 'veyviz-staging',
      });
      await adminPost('/web-api/iam/roles', {
        id: roleId,
        name: roleId,
        permissionIds: ['recordings.ingest.write'],
      });
      await adminPost('/web-api/iam/bindings', {
        id: bindingId,
        principalType: 'client',
        principalId: clientId,
        roleId,
        scope: 'camera',
        scopeId: cameraId,
      });
      proof.fixtureProvisioned = true;
    } else if (clientBody.status !== 200) {
      throw new Error(`The dedicated V01 service client lookup failed HTTP ${clientBody.status}`);
    }
    for (let attempt = 1; attempt <= 15; attempt += 1) {
      const currentClientResponse = await context.request.get(`${baseURL}/web-api/service-clients/${clientId}`);
      clientBody = await jsonResponse(currentClientResponse);
      client = unwrap(clientBody.json);
      if (clientBody.status === 200 && client?.clientId === clientId && client?.tenantId === tenantId &&
          client?.effectiveRuntimePermissions?.includes('recordings.ingest.write')) break;
      if (attempt < 15) await new Promise((resolveWait) => setTimeout(resolveWait, 2_000));
    }
    proof.fixture = {
      clientStatus: clientBody.status,
      clientId: client?.clientId,
      tenantId: client?.tenantId,
      cameraId,
      inputBytes: inputClip.length,
      inputSha256: sha256(inputClip),
    };
    if (clientBody.status !== 200 || client?.clientId !== clientId || client?.tenantId !== tenantId ||
        !client?.effectiveRuntimePermissions?.includes('recordings.ingest.write')) {
      throw new Error('The fresh dedicated V01 service client did not receive its camera-scoped recording permission');
    }
    if (client?.certificateSummary?.status === 'active') {
      await adminPost(`/web-api/service-clients/${clientId}/revoke-active-certificate`, {});
    }

    const bootstrap = await adminPost('/web-api/service-clients/bootstrap-token', {
      clientId,
      ttlMinutes: 5,
    }, { sensitive: true });
    const keyPair = createCsr(clientId);
    const bootstrapEndpoint = new URL(bootstrap.bootstrapEndpoint);
    if (bootstrapEndpoint.protocol !== 'https:' ||
        !['staging.veyviz.com', 'ingest-staging.veyviz.com'].includes(bootstrapEndpoint.hostname) ||
        !['/api/service-clients/bootstrap-cert', '/ingest-bootstrap/api/service-clients/bootstrap-cert'].includes(bootstrapEndpoint.pathname)) {
      throw new Error('The V01 owner returned an unapproved certificate endpoint');
    }
    const certificateResponse = await fetch(bootstrapEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId,
        tenantId,
        bootstrapToken: bootstrap.bootstrapToken,
        csr: keyPair.csr,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    proof.writes += 1;
    proof.ownerOperations.push({ method: 'POST', route: bootstrapEndpoint.pathname, status: certificateResponse.status, responseStored: false });
    const issuedBody = await certificateResponse.json();
    const issued = unwrap(issuedBody);
    if (certificateResponse.status !== 201 || typeof issued?.certificatePem !== 'string') {
      throw new Error(`V01 certificate issuance failed HTTP ${certificateResponse.status}`);
    }
    const certificate = [issued.certificatePem, ...(issued.certificateChainPem ?? [])].join('\n');
    const parsedCertificate = new X509Certificate(issued.certificatePem);
    issuedCertificateActive = true;
    proof.certificate = {
      fingerprint256: parsedCertificate.fingerprint256.replaceAll(':', '').toLowerCase(),
      validTo: parsedCertificate.validTo,
      secretMaterialStored: false,
    };

    const ingestEndpoint = new URL(bootstrap.recordingsIngestEndpoint);
    if (ingestEndpoint.protocol !== 'https:' || ingestEndpoint.hostname !== 'ingest-staging.veyviz.com' ||
        ingestEndpoint.pathname !== '/ingest-api/api/media/recordings') {
      throw new Error('The V01 owner returned an unapproved recording ingest endpoint');
    }
    const uploadDecisionResponse = await machinePost(`${ingestEndpoint}${ingestEndpoint.pathname.endsWith('/') ? '' : ''}/upload-url`, {
      certificate,
      privateKey: keyPair.key,
      body: {
        recordingId,
        camera: { id: cameraId },
        floor: { id: floorId },
        contentType: 'video/mp4',
        fileName: 'synthetic-people-vehicles.mp4',
        ttlSeconds: 300,
      },
    });
    proof.writes += 1;
    proof.ownerOperations.push({ method: 'POST', route: `${ingestEndpoint.pathname}/upload-url`, status: uploadDecisionResponse.status, responseStored: false });
    const uploadDecision = unwrap(uploadDecisionResponse.json);
    if (uploadDecisionResponse.status !== 201 || typeof uploadDecision?.uploadUrl !== 'string') {
      throw new Error(`V01 upload decision failed HTTP ${uploadDecisionResponse.status}`);
    }
    const signedUpload = new URL(uploadDecision.uploadUrl);
    if (signedUpload.protocol !== 'https:' || signedUpload.hostname !== 'storage.googleapis.com') {
      throw new Error('The V01 owner returned an unapproved signed upload target');
    }
    const uploadResponse = await fetch(signedUpload, {
      method: 'PUT',
      headers: uploadDecision.headers ?? { 'content-type': 'video/mp4' },
      body: inputClip,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    });
    proof.writes += 1;
    proof.ownerOperations.push({ method: 'PUT', route: 'signed-object-upload', status: uploadResponse.status, responseStored: false });
    if (![200, 201].includes(uploadResponse.status)) {
      throw new Error(`V01 object upload failed HTTP ${uploadResponse.status}`);
    }

    expected.to = Date.now();
    expected.from = expected.to - 16_467;
    const recordingMedia = uploadDecision.recordingMedia ?? {
      bucket: uploadDecision.bucket,
      objectKey: uploadDecision.objectKey,
    };
    const ingestResponse = await machinePost(ingestEndpoint, {
      certificate,
      privateKey: keyPair.key,
      body: {
        recordingId,
        camera: { id: cameraId },
        site: { id: siteId },
        floor: { id: floorId },
        zone: { id: zoneId },
        time: { start: expected.from, end: expected.to },
        media: {
          ...recordingMedia,
          sizeBytes: inputClip.length,
          durationSeconds: 16.466667,
        },
        metadata: { fixture: 'V01', inputSha256: expected.sha256 },
      },
    });
    proof.writes += 1;
    proof.ownerOperations.push({ method: 'POST', route: ingestEndpoint.pathname, status: ingestResponse.status, responseStored: false });
    const ingested = unwrap(ingestResponse.json);
    if (ingestResponse.status !== 201 || (ingested?.id ?? ingested?.recordingId) !== recordingId) {
      throw new Error(`V01 recording ingest failed HTTP ${ingestResponse.status}`);
    }
    proof.recordingId = recordingId;
    proof.interval = { from: expected.from, to: expected.to };

    const listQuery = new URLSearchParams({
      cameraId,
      from: String(expected.from),
      to: String(expected.to),
      page: '1',
      limit: '100',
    });
    let metadataBody = { status: null, json: null };
    let metadata = null;
    let matching = [];
    let listBody = { status: null, json: null };
    let clipStatus = null;
    let clip = Buffer.alloc(0);
    const settleStartedAt = Date.now();
    let settleAttempts = 0;
    for (let attempt = 1; attempt <= 30; attempt += 1) {
      settleAttempts = attempt;
      const metadataResponse = await context.request.get(`${baseURL}/web-api/recordings/${recordingId}`);
      metadataBody = await jsonResponse(metadataResponse);
      metadata = metadataBody.json?.data ?? metadataBody.json;
      const metadataFrom = metadata?.tStart ?? metadata?.start ?? metadata?.time?.start;
      const metadataTo = metadata?.tEnd ?? metadata?.end ?? metadata?.time?.end;
      const metadataReady = metadataBody.status === 200 && metadata?.id === recordingId &&
        metadata?.cameraId === cameraId && metadataFrom === expected.from && metadataTo === expected.to &&
        metadata?.hasMedia === true;
      if (metadataReady) {
        const listResponse = await context.request.get(`${baseURL}/web-api/recordings?${listQuery}`);
        listBody = await jsonResponse(listResponse);
        matching = rows(listBody.json).filter((row) => (row?.id ?? row?.recordingId) === recordingId);
        if (listBody.status === 200 && matching.length === 1) {
          const clipResponse = await context.request.get(`${baseURL}/web-api/media/recordings/${recordingId}/clip`);
          clipStatus = clipResponse.status();
          clip = await clipResponse.body();
          if (clipStatus === 200 && clip.length === expected.bytes && sha256(clip) === expected.sha256) break;
        }
      }
      if (attempt < 30) await new Promise((resolveWait) => setTimeout(resolveWait, 2_000));
    }
    proof.settling = {
      attempts: settleAttempts,
      elapsedMs: Date.now() - settleStartedAt,
      maximumMs: 60_000,
    };
    const from = metadata?.tStart ?? metadata?.start ?? metadata?.time?.start;
    const to = metadata?.tEnd ?? metadata?.end ?? metadata?.time?.end;
    proof.metadata = {
      status: metadataBody.status,
      id: metadata?.id,
      cameraId: metadata?.cameraId,
      from,
      to,
      hasMedia: metadata?.hasMedia,
    };
    if (metadataBody.status !== 200 || metadata?.id !== recordingId || metadata?.cameraId !== cameraId ||
        from !== expected.from || to !== expected.to || metadata?.hasMedia !== true) {
      throw new Error('Current owner metadata no longer matches the admitted V01 recording');
    }

    proof.index = { status: listBody.status, matchingRecordingCount: matching.length };
    if (listBody.status !== 200 || matching.length !== 1) {
      throw new Error('The exact V01 recording is not present exactly once in its current camera/time index');
    }

    proof.object = { status: clipStatus, bytes: clip.length, sha256: sha256(clip) };
    if (clipStatus !== 200 || clip.length !== expected.bytes || proof.object.sha256 !== expected.sha256) {
      throw new Error('Current V01 object bytes differ from the admitted upload');
    }

    const page = await context.newPage();
    await page.route('**/*', (route) => ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
      ? route.continue()
      : route.abort());
    const deepLink = new URL('/en/recordings', baseURL);
    deepLink.searchParams.set('recordingId', recordingId);
    deepLink.searchParams.set('cameraId', cameraId);
    deepLink.searchParams.set('from', String(expected.from));
    deepLink.searchParams.set('to', String(expected.to));
    await page.goto(deepLink.toString(), { waitUntil: 'domcontentloaded', timeout: 90_000 });
    const dialog = page.getByRole('dialog', { name: /Recording segment/i });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    const video = dialog.locator('video');
    await expect(video).toHaveAttribute('src', `/web-api/media/recordings/${recordingId}/clip`, { timeout: 30_000 });
    proof.playback = await video.evaluate(async (element) => {
      element.muted = true;
      await element.play();
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const advancing = {
        position: element.currentTime,
        decoded: element.getVideoPlaybackQuality().totalVideoFrames,
        duration: element.duration,
      };
      element.currentTime = Math.max(0, element.duration - 0.8);
      await new Promise((resolve, reject) => {
        element.onseeked = resolve;
        element.onerror = () => reject(new Error('V01 seek failed'));
      });
      element.pause();
      return {
        advancing,
        nearEnd: {
          position: element.currentTime,
          decoded: element.getVideoPlaybackQuality().totalVideoFrames,
        },
      };
    });
    if (!(proof.playback.advancing.position > 0 && proof.playback.advancing.decoded > 0 &&
          proof.playback.nearEnd.position >= proof.playback.advancing.duration - 1)) {
      throw new Error('V01 video did not prove advancing decoded playback and near-end seek');
    }

    const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      proof.anonymous = {};
      for (const [name, route] of [
        ['metadata', `/web-api/recordings/${recordingId}`],
        ['clip', `/web-api/media/recordings/${recordingId}/clip`],
      ]) {
        const response = await anonymous.request.get(`${baseURL}${route}`, { maxRedirects: 0 });
        const location = response.headers().location;
        const challenge = location ? new URL(location, baseURL) : null;
        const denied = [401, 403].includes(response.status()) ||
          ([302, 303, 307, 308].includes(response.status()) && challenge?.origin === baseURL &&
           /\/(?:[a-z]{2}\/)?login$/.test(challenge.pathname));
        proof.anonymous[name] = { status: response.status(), redirectPath: challenge?.pathname, denied };
        if (!denied) throw new Error(`Anonymous ${name} access was not denied`);
      }
    } finally {
      await anonymous.close();
    }

    proof.result = 'PASS';
    proof.completed = true;
  } catch (error) {
    proof.result = 'FAIL';
    proof.completed = false;
    proof.failure = String(error?.message ?? error).replace(/https?:\/\/\S+/g, '[URL omitted]').slice(0, 800);
    process.exitCode = 1;
  } finally {
    if (issuedCertificateActive) {
      try {
        await adminPost(`/web-api/service-clients/${clientId}/revoke-active-certificate`, {});
        proof.cleanup = { temporaryCertificateRevoked: true };
        issuedCertificateActive = false;
      } catch (cleanupError) {
        proof.cleanup = {
          temporaryCertificateRevoked: false,
          failure: String(cleanupError?.message ?? cleanupError).replace(/https?:\/\/\S+/g, '[URL omitted]').slice(0, 400),
        };
        if (proof.completed) {
          proof.result = 'FAIL';
          proof.completed = false;
          proof.failure = 'V01 product assertions passed but temporary certificate cleanup failed';
          process.exitCode = 1;
        }
      }
    }
    proof.observedAtUtc = new Date().toISOString();
    mkdirSync('/workspace/v01-output', { recursive: true });
    writeFileSync(output, `${JSON.stringify(proof, null, 2)}\n`);
    console.log(JSON.stringify({ familyId: 'V01', completed: proof.completed, result: proof.result, failure: proof.failure }));
    await context.close();
    await browser.close();
  }
}

await main();
