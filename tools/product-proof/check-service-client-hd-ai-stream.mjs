#!/usr/bin/env node

import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);

export const STREAM_RESULTS = Object.freeze([
  'success',
  'auth_failed',
  'ticket_failed',
  'publisher_absent',
  'stream_source_offline',
  'media_server_unavailable',
  'timeout',
]);

const SECRET_KEY_PATTERN =
  /authorization|bearer|cookie|credential|password|secret|ticket|token|url/iu;
const SECRET_TEXT_PATTERN =
  /(?:bearer\s+|[?&](?:st|token|ticket|password)=|rtsp:\/\/[^\s/@:]+:)[^\s&@]+/giu;

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function redactSensitive(value) {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        SECRET_KEY_PATTERN.test(key) ? '<redacted>' : redactSensitive(nested),
      ]),
    );
  }
  if (typeof value === 'string') {
    return value.replace(SECRET_TEXT_PATTERN, '<redacted>');
  }
  return value;
}

export function canonicalStreamPath(target, variant = 'hd_ai') {
  const tenantId = encodeURIComponent(text(target.tenantId));
  const agentId = encodeURIComponent(text(target.agentId));
  const cameraId = encodeURIComponent(text(target.cameraId));
  return `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`;
}

export function classifyHttpFailure(status, body = '') {
  const normalized = text(body).toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    /auth|unauthor|forbidden|scope|wrong tenant/u.test(normalized)
  ) {
    return 'auth_failed';
  }
  if (
    status === 404 ||
    /publisher[_ -]?absent|no publisher|path not found|not found/u.test(normalized)
  ) {
    return 'publisher_absent';
  }
  if (status === 408 || status === 504 || /timed? ?out|timeout/u.test(normalized)) {
    return 'timeout';
  }
  if (
    status === 502 ||
    status === 503 ||
    status >= 500 ||
    /media[_ -]?server[_ -]?unavailable|connection refused|service unavailable/u.test(normalized)
  ) {
    return 'media_server_unavailable';
  }
  return 'ticket_failed';
}

export function classifyProbeFailure({ stderr = '', timedOut = false, hadSuccess = false } = {}) {
  const normalized = text(stderr).toLowerCase();
  if (timedOut || /timed? ?out|timeout/u.test(normalized)) return 'timeout';
  if (/401|403|unauthor|forbidden|authentication/u.test(normalized)) return 'auth_failed';
  if (/404|no publisher|publisher absent|path not found|not found/u.test(normalized)) {
    return hadSuccess ? 'stream_source_offline' : 'publisher_absent';
  }
  if (
    /connection refused|bad gateway|service unavailable|network is unreachable/u.test(normalized)
  ) {
    return 'media_server_unavailable';
  }
  if (/end of file|\beof\b|connection reset|broken pipe|input\/output error/u.test(normalized)) {
    return hadSuccess ? 'stream_source_offline' : 'publisher_absent';
  }
  return hadSuccess ? 'stream_source_offline' : 'publisher_absent';
}

function credentialedRtspUrl(ticket) {
  const rawUrl = text(ticket?.rtspUrl);
  if (!rawUrl) return null;
  const parsed = new URL(rawUrl);
  const username = text(ticket?.username);
  const password = text(ticket?.password);
  if (username) parsed.username = username;
  if (password) parsed.password = password;
  return parsed.toString();
}

export async function requestRtspTicket({
  baseUrl,
  bearerToken,
  target,
  variant = 'hd_ai',
  fetchImpl = fetch,
}) {
  const url = new URL('/web-api/live/client/rtsp-access', `${baseUrl.replace(/\/$/u, '')}/`);
  url.searchParams.set('agentId', target.agentId);
  url.searchParams.set('cameraId', target.cameraId);
  url.searchParams.set('variant', variant);

  let response;
  try {
    response = await fetchImpl(url, {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${bearerToken}`,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const timedOut =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return { status: timedOut ? 'timeout' : 'media_server_unavailable' };
  }

  const responseText = await response.text().catch(() => '');
  if (!response.ok) {
    return {
      status: classifyHttpFailure(response.status, responseText),
      httpStatus: response.status,
    };
  }

  let payload;
  try {
    payload = JSON.parse(responseText);
  } catch {
    return { status: 'ticket_failed', httpStatus: response.status };
  }
  const ticket = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
  if (text(ticket?.variant) !== variant || !credentialedRtspUrl(ticket)) {
    return { status: 'ticket_failed', httpStatus: response.status };
  }
  return { status: 'success', httpStatus: response.status, ticket };
}

export async function probeRtspTicket({
  ticket,
  timeoutMs = 12_000,
  ffprobeBin = 'ffprobe',
  hadSuccess = false,
  execFileImpl = execFileAsync,
}) {
  const rtspUrl = credentialedRtspUrl(ticket);
  if (!rtspUrl) return { status: 'ticket_failed' };
  try {
    const { stdout = '' } = await execFileImpl(
      ffprobeBin,
      [
        '-v',
        'error',
        '-rtsp_transport',
        'tcp',
        '-rw_timeout',
        String(Math.max(1, timeoutMs) * 1000),
        '-show_entries',
        'stream=codec_type,codec_name,width,height',
        '-of',
        'json',
        rtspUrl,
      ],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout || '{}');
    const video = Array.isArray(parsed.streams)
      ? parsed.streams.find((stream) => stream?.codec_type === 'video')
      : null;
    if (!video) return { status: hadSuccess ? 'stream_source_offline' : 'publisher_absent' };
    return {
      status: 'success',
      codec: text(video.codec_name) || null,
      width: Number.isFinite(Number(video.width)) ? Number(video.width) : null,
      height: Number.isFinite(Number(video.height)) ? Number(video.height) : null,
    };
  } catch (error) {
    return {
      status: classifyProbeFailure({
        stderr: error instanceof Error ? String(error.stderr || error.message) : '',
        timedOut: Boolean(error?.killed || error?.code === 'ETIMEDOUT'),
        hadSuccess,
      }),
    };
  }
}

const CGNAT_HOST_PATTERN = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/u;

export function isCgnatHost(hostname) {
  return CGNAT_HOST_PATTERN.test(text(hostname));
}

function urlHostname(rawUrl) {
  try {
    return new URL(text(rawUrl)).hostname;
  } catch {
    return '';
  }
}

// Opt-in direct-mode proof (Task B7): the default proof above always asserts the cloud
// path; this variant asserts the pilot's tailnet direct feed instead. It never runs
// unless --delivery-mode=direct is passed, so the default export above is unaffected.
export function assertDirectRegistryFields(fields = {}) {
  const errors = [];
  const delivery = text(fields.aiHdDelivery);
  if (delivery !== 'direct') {
    errors.push(`aiHdDelivery must be 'direct', found '${delivery}'`);
  }
  const url = text(fields.aiHdUrl);
  if (!url) {
    errors.push('aiHdUrl must be non-empty in direct mode');
  } else if (!isCgnatHost(urlHostname(url))) {
    errors.push(`aiHdUrl host is not CGNAT-hosted: '${urlHostname(url)}'`);
  }
  const path = text(fields.aiHdPath);
  if (path !== '') {
    errors.push(
      `aiHdPath must be empty in direct mode (cloud path is intentionally dead), found '${path}'`,
    );
  }
  return errors;
}

export async function runDirectModeProof({
  baseUrl,
  bearerToken,
  target,
  recordId,
  redisClient,
  timeoutMs = 12_000,
  ffprobeBin = 'ffprobe',
  attemptTailnetPull = false,
  ticketRequester = requestRtspTicket,
  streamProber = probeRtspTicket,
}) {
  const registryKey = `ai:camera:${target.tenantId}:${recordId}`;
  const fields = (await redisClient.hgetall(registryKey)) ?? {};
  const registryErrors = assertDirectRegistryFields(fields);

  const cloudTicket = await ticketRequester({ baseUrl, bearerToken, target, variant: 'hd_ai' });
  const cloudProbe =
    cloudTicket.status === 'success'
      ? await streamProber({ ticket: cloudTicket.ticket, timeoutMs, ffprobeBin })
      : cloudTicket;
  // Only a conclusive "nothing is publishing this path" answer proves the cloud feed is
  // dead. auth_failed (expired/wrong-tenant bearer), ticket_failed, media_server_unavailable
  // (fetch/network error) and timeout all mean the probe never reached a verdict, so they
  // must fail the proof instead of being read as absence.
  const cloudPublisherAbsent = cloudProbe.status === 'publisher_absent';
  const cloudPublisherInconclusive = !cloudPublisherAbsent && cloudProbe.status !== 'success';

  let tailnetPull = null;
  if (attemptTailnetPull) {
    tailnetPull = await streamProber({
      ticket: { rtspUrl: fields.aiHdUrl },
      timeoutMs,
      ffprobeBin,
    });
  }

  const passed =
    registryErrors.length === 0 &&
    cloudPublisherAbsent &&
    (!attemptTailnetPull || tailnetPull?.status === 'success');

  return redactSensitive({
    schemaVersion: 'veyviz.service-client-hd-ai-direct-proof.v1',
    registryKey,
    registryFields: {
      aiHdDelivery: fields.aiHdDelivery ?? null,
      aiHdUrl: fields.aiHdUrl ?? null,
      aiHdPath: fields.aiHdPath ?? null,
    },
    registryErrors,
    cloudPublisherStatus: cloudProbe.status,
    cloudPublisherAbsent,
    cloudPublisherInconclusive,
    tailnetPullAttempted: attemptTailnetPull,
    tailnetPull,
    passed,
  });
}

export function summarizeSamples(samples) {
  const counts = Object.fromEntries(STREAM_RESULTS.map((status) => [status, 0]));
  for (const sample of samples) {
    if (Object.hasOwn(counts, sample.status)) counts[sample.status] += 1;
  }
  const successCount = counts.success;
  const failedCount = samples.length - successCount;
  let finalStatus = 'success';
  if (!samples.length) finalStatus = 'timeout';
  else if (failedCount > 0) {
    const latestFailure = [...samples].reverse().find((sample) => sample.status !== 'success');
    finalStatus = latestFailure?.status || 'stream_source_offline';
  }
  return {
    finalStatus,
    sampleCount: samples.length,
    successCount,
    failedCount,
    availabilityPercent: samples.length
      ? Number(((successCount / samples.length) * 100).toFixed(2))
      : 0,
    counts,
  };
}

export async function runHdAiProof({
  baseUrl,
  bearerToken,
  targets,
  durationMs = 60_000,
  intervalMs = 5_000,
  timeoutMs = 12_000,
  ffprobeBin = 'ffprobe',
  now = () => new Date(),
  sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
  ticketRequester = requestRtspTicket,
  streamProber = probeRtspTicket,
}) {
  const startedAt = now();
  const results = targets.map((target) => ({ target, samples: [], hadSuccess: false }));
  const deadline = startedAt.getTime() + Math.max(0, durationMs);
  let firstPass = true;

  while (firstPass || now().getTime() < deadline) {
    firstPass = false;
    await Promise.all(
      results.map(async (entry) => {
        const sampledAt = now().toISOString();
        const ticketResult = await ticketRequester({ baseUrl, bearerToken, target: entry.target });
        let probeResult = ticketResult;
        if (ticketResult.status === 'success') {
          probeResult = await streamProber({
            ticket: ticketResult.ticket,
            timeoutMs,
            ffprobeBin,
            hadSuccess: entry.hadSuccess,
          });
        }
        if (probeResult.status === 'success') entry.hadSuccess = true;
        entry.samples.push(
          redactSensitive({
            sampledAt,
            status: probeResult.status,
            httpStatus: ticketResult.httpStatus ?? null,
            codec: probeResult.codec ?? null,
            width: probeResult.width ?? null,
            height: probeResult.height ?? null,
          }),
        );
      }),
    );
    if (now().getTime() >= deadline) break;
    await sleep(Math.min(intervalMs, Math.max(0, deadline - now().getTime())));
  }

  const finishedAt = now();
  const streams = results.map(({ target, samples }) => ({
    tenantId: target.tenantId,
    agentId: target.agentId,
    cameraId: target.cameraId,
    variant: 'hd_ai',
    path: canonicalStreamPath(target, 'hd_ai'),
    ...summarizeSamples(samples),
    samples,
  }));
  return redactSensitive({
    schemaVersion: 'veyviz.service-client-hd-ai-proof.v1',
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    requestedDurationSeconds: durationMs / 1000,
    intervalSeconds: intervalMs / 1000,
    transport: 'rtsp_tcp',
    reader: 'service_client',
    variantBoundary: { browser: ['sd', 'sd_h264', 'hd_hevc'], serviceClient: ['hd_ai'] },
    streams,
    passed: streams.length > 0 && streams.every((stream) => stream.finalStatus === 'success'),
  });
}

function parseArgs(argv) {
  const options = { cameras: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === '--camera') {
      options.cameras.push(...text(value).split(',').map(text).filter(Boolean));
      index += 1;
    } else if (key?.startsWith('--')) {
      options[key.slice(2)] = value;
      index += 1;
    }
  }
  return options;
}

function usage() {
  return [
    'Usage: node tools/product-proof/check-service-client-hd-ai-stream.mjs',
    '  --base-url https://app.example --tenant TENANT --agent AGENT --camera cam-01[,cam-02...]',
    '  [--bearer-env VEYVIZ_SERVICE_CLIENT_BEARER_TOKEN] [--duration-seconds 60]',
    '  [--interval-seconds 5] [--timeout-ms 12000] [--output artifact.json]',
    '  [--delivery-mode direct --redis-url redis://... --record-id ID',
    '   --attempt-tailnet-pull true]',
    '',
    'delivery-mode direct is an opt-in pilot check: asserts the ai:camera registry',
    'points at a CGNAT direct feed with the cloud path dead, and that the cloud',
    'publisher is absent. Default (cloud) behavior is unchanged.',
    '',
    'The bearer token and issued RTSP ticket are used in memory and never written to evidence.',
  ].join('\n');
}

async function runDirectModeCli({ options, baseUrl, bearerToken, tenantId, agentId, cameras }) {
  const cameraId = cameras[0];
  const recordId = text(options['record-id']) || cameraId;
  const redisUrl = text(options['redis-url']) || text(process.env.AI_REDIS_URL);
  const attemptTailnetPull = /^(1|true)$/iu.test(text(options['attempt-tailnet-pull']));
  if (!redisUrl) {
    process.stderr.write('--delivery-mode direct requires --redis-url (or AI_REDIS_URL)\n');
    return 2;
  }
  const { default: Redis } = await import('ioredis');
  const redisClient = new Redis(redisUrl, { lazyConnect: true });
  await redisClient.connect();
  let artifact;
  try {
    artifact = await runDirectModeProof({
      baseUrl,
      bearerToken,
      target: { tenantId, agentId, cameraId },
      recordId,
      redisClient,
      timeoutMs: positiveNumber(options['timeout-ms'], 12_000),
      ffprobeBin: text(options['ffprobe-bin']) || 'ffprobe',
      attemptTailnetPull,
    });
  } finally {
    await redisClient.quit();
  }
  const output = text(options.output);
  if (output) {
    const outputPath = resolve(output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  } else {
    process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`);
  }
  return artifact.passed ? 0 : 1;
}

async function main(argv) {
  if (argv.includes('--help')) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const options = parseArgs(argv);
  const bearerEnv = text(options['bearer-env']) || 'VEYVIZ_SERVICE_CLIENT_BEARER_TOKEN';
  const bearerToken = text(process.env[bearerEnv]);
  const baseUrl = text(options['base-url']);
  const tenantId = text(options.tenant);
  const agentId = text(options.agent);
  const cameras = [...new Set(options.cameras)];
  if (!baseUrl || !tenantId || !agentId || !cameras.length || !bearerToken) {
    process.stderr.write(`${usage()}\n`);
    return 2;
  }
  const deliveryMode = text(options['delivery-mode']) || text(process.env.HD_AI_DELIVERY_MODE);
  if (deliveryMode === 'direct') {
    return runDirectModeCli({ options, baseUrl, bearerToken, tenantId, agentId, cameras });
  }
  const artifact = await runHdAiProof({
    baseUrl,
    bearerToken,
    targets: cameras.map((cameraId) => ({ tenantId, agentId, cameraId })),
    durationMs: positiveNumber(options['duration-seconds'], 60) * 1000,
    intervalMs: positiveNumber(options['interval-seconds'], 5) * 1000,
    timeoutMs: positiveNumber(options['timeout-ms'], 12_000),
    ffprobeBin: text(options['ffprobe-bin']) || 'ffprobe',
  });
  const output = text(options.output);
  if (output) {
    const outputPath = resolve(output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  } else {
    process.stdout.write(`${JSON.stringify(artifact, null, 2)}\n`);
  }
  return artifact.passed ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(
        `Stream proof failed: ${redactSensitive(error instanceof Error ? error.message : String(error))}\n`,
      );
      process.exitCode = 1;
    });
}
