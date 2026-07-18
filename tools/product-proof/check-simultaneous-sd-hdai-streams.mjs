#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  canonicalStreamPath,
  classifyHttpFailure,
  probeRtspTicket,
  redactSensitive,
  requestRtspTicket,
  summarizeSamples,
} from './check-service-client-hd-ai-stream.mjs';

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCookieHeader(cookieHeader, baseUrl) {
  return text(cookieHeader)
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const separator = part.indexOf('=');
      if (separator <= 0) return null;
      return {
        name: part.slice(0, separator).trim(),
        value: part.slice(separator + 1).trim(),
        url: baseUrl,
        httpOnly: true,
        secure: baseUrl.startsWith('https://'),
        sameSite: 'Lax',
      };
    })
    .filter(Boolean);
}

export async function createBrowserSdProbe({ baseUrl, cookieHeader, timeoutMs = 15_000 }) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: false });
  const cookies = parseCookieHeader(cookieHeader, baseUrl);
  if (cookies.length) await context.addCookies(cookies);
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

  return {
    async probe(target) {
      return page.evaluate(
        async ({ tenantId, agentId, cameraId, timeout }) => {
          const classifyStatus = (status) => {
            if (status === 401 || status === 403) return 'auth_failed';
            if (status === 404) return 'publisher_absent';
            if (status === 408 || status === 504) return 'timeout';
            if (status === 502 || status === 503 || status >= 500) {
              return 'media_server_unavailable';
            }
            return 'ticket_failed';
          };
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), timeout);
          let peer = null;
          try {
            const tokenUrl = new URL('/web-api/live/stream-token', window.location.origin);
            tokenUrl.searchParams.set('agentId', agentId);
            tokenUrl.searchParams.set('cameraId', cameraId);
            const tokenResponse = await fetch(tokenUrl, {
              headers: { accept: 'application/json' },
              cache: 'no-store',
              signal: controller.signal,
            });
            if (!tokenResponse.ok) return { status: classifyStatus(tokenResponse.status) };
            const tokenPayload = await tokenResponse.json().catch(() => ({}));
            const token = typeof tokenPayload?.token === 'string' ? tokenPayload.token : '';
            if (!token) return { status: 'ticket_failed' };

            peer = new RTCPeerConnection();
            peer.addTransceiver('video', { direction: 'recvonly' });
            const offer = await peer.createOffer({ offerToReceiveVideo: true });
            await peer.setLocalDescription(offer);
            if (peer.iceGatheringState !== 'complete') {
              await new Promise((resolveGathering) => {
                const done = () => {
                  if (peer?.iceGatheringState === 'complete') {
                    peer.removeEventListener('icegatheringstatechange', done);
                    resolveGathering();
                  }
                };
                peer.addEventListener('icegatheringstatechange', done);
                window.setTimeout(resolveGathering, 3_000);
              });
            }
            const path = `/web-api/live/whep/tenants/${encodeURIComponent(tenantId)}/agents/${encodeURIComponent(
              agentId,
            )}/${encodeURIComponent(cameraId)}/sd/whep`;
            const answer = await fetch(path, {
              method: 'POST',
              headers: {
                accept: 'application/sdp',
                'content-type': 'application/sdp',
                'x-veyviz-stream-token': token,
              },
              body: peer.localDescription?.sdp || offer.sdp || '',
              signal: controller.signal,
            });
            if (!answer.ok)
              return { status: classifyStatus(answer.status), httpStatus: answer.status };
            const sdp = await answer.text();
            if (!sdp.trimStart().startsWith('v=')) return { status: 'stream_source_offline' };
            await peer.setRemoteDescription({ type: 'answer', sdp });

            const deadline = Date.now() + timeout;
            while (Date.now() < deadline) {
              const reports = await peer.getStats();
              let framesDecoded = 0;
              let codec = null;
              reports.forEach((report) => {
                if (report.type === 'inbound-rtp' && report.kind === 'video') {
                  framesDecoded += Number(report.framesDecoded || 0);
                }
                if (report.type === 'codec' && report.mimeType?.startsWith('video/')) {
                  codec = report.mimeType;
                }
              });
              if (framesDecoded > 0) return { status: 'success', framesDecoded, codec };
              await new Promise((resolveWait) => window.setTimeout(resolveWait, 250));
            }
            return { status: 'timeout' };
          } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError')
              return { status: 'timeout' };
            if (!navigator.onLine) return { status: 'media_server_unavailable' };
            return { status: 'stream_source_offline' };
          } finally {
            window.clearTimeout(timer);
            peer?.close();
          }
        },
        { ...target, timeout: timeoutMs },
      );
    },
    async close() {
      await browser.close();
    },
  };
}

export async function createServiceClientHdAiProbe({
  baseUrl,
  bearerToken,
  timeoutMs = 12_000,
  ffprobeBin = 'ffprobe',
}) {
  const successByTarget = new Set();
  return async (target) => {
    const key = `${target.tenantId}:${target.agentId}:${target.cameraId}`;
    const ticket = await requestRtspTicket({ baseUrl, bearerToken, target, variant: 'hd_ai' });
    if (ticket.status !== 'success') return ticket;
    const result = await probeRtspTicket({
      ticket: ticket.ticket,
      timeoutMs,
      ffprobeBin,
      hadSuccess: successByTarget.has(key),
    });
    if (result.status === 'success') successByTarget.add(key);
    return result;
  };
}

export async function runSimultaneousProof({
  targets,
  browserSdProbe,
  serviceClientHdAiProbe,
  durationMs = 60_000,
  intervalMs = 5_000,
  now = () => new Date(),
  sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
}) {
  const startedAt = now();
  const deadline = startedAt.getTime() + Math.max(0, durationMs);
  const entries = targets.map((target) => ({ target, sdSamples: [], hdAiSamples: [] }));
  let firstPass = true;
  while (firstPass || now().getTime() < deadline) {
    firstPass = false;
    await Promise.all(
      entries.map(async (entry) => {
        const sampledAt = now().toISOString();
        const [sd, hdAi] = await Promise.all([
          browserSdProbe(entry.target).catch((error) => ({
            status: error?.name === 'TimeoutError' ? 'timeout' : 'media_server_unavailable',
          })),
          serviceClientHdAiProbe(entry.target).catch((error) => ({
            status: error?.name === 'TimeoutError' ? 'timeout' : 'media_server_unavailable',
          })),
        ]);
        entry.sdSamples.push(
          redactSensitive({
            sampledAt,
            status: sd.status,
            httpStatus: sd.httpStatus ?? null,
            framesDecoded: sd.framesDecoded ?? null,
            codec: sd.codec ?? null,
          }),
        );
        entry.hdAiSamples.push(
          redactSensitive({
            sampledAt,
            status: hdAi.status,
            codec: hdAi.codec ?? null,
            width: hdAi.width ?? null,
            height: hdAi.height ?? null,
          }),
        );
      }),
    );
    if (now().getTime() >= deadline) break;
    await sleep(Math.min(intervalMs, Math.max(0, deadline - now().getTime())));
  }

  const streams = entries.map(({ target, sdSamples, hdAiSamples }) => {
    const sd = summarizeSamples(sdSamples);
    const hdAi = summarizeSamples(hdAiSamples);
    return {
      tenantId: target.tenantId,
      agentId: target.agentId,
      cameraId: target.cameraId,
      sdPath: canonicalStreamPath(target, 'sd'),
      hdAiPath: canonicalStreamPath(target, 'hd_ai'),
      browserSd: { variant: 'sd', transport: 'whep_webrtc', ...sd, samples: sdSamples },
      serviceClientHdAi: { variant: 'hd_ai', transport: 'rtsp_tcp', ...hdAi, samples: hdAiSamples },
      simultaneousPassed: sd.finalStatus === 'success' && hdAi.finalStatus === 'success',
      rootCauseClassification:
        sd.finalStatus !== 'success'
          ? `browser_sd:${sd.finalStatus}`
          : hdAi.finalStatus !== 'success'
            ? `service_client_hd_ai:${hdAi.finalStatus}`
            : 'success',
    };
  });
  return redactSensitive({
    schemaVersion: 'veyviz.simultaneous-sd-hd-ai-proof.v1',
    startedAt: startedAt.toISOString(),
    finishedAt: now().toISOString(),
    requestedDurationSeconds: durationMs / 1000,
    intervalSeconds: intervalMs / 1000,
    separation: {
      browser: { variant: 'sd', transport: 'whep_webrtc' },
      serviceClient: { variant: 'hd_ai', transport: 'rtsp_tcp' },
      browserHdAiAllowed: false,
    },
    streams,
    passed: streams.length > 0 && streams.every((stream) => stream.simultaneousPassed),
  });
}

function parseArgs(argv) {
  const options = { cameras: [], targets: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === '--camera') {
      options.cameras.push(...text(value).split(',').map(text).filter(Boolean));
      index += 1;
    } else if (key === '--target') {
      options.targets.push(text(value));
      index += 1;
    } else if (key?.startsWith('--')) {
      options[key.slice(2)] = value;
      index += 1;
    }
  }
  return options;
}

function parseTargets(options) {
  const explicit = options.targets.map((value) => {
    const [tenantId, agentId, cameraId] = value.split(':').map(text);
    return tenantId && agentId && cameraId ? { tenantId, agentId, cameraId } : null;
  });
  const tenantId = text(options.tenant);
  const agentId = text(options.agent);
  const simple = options.cameras.map((cameraId) =>
    tenantId && agentId ? { tenantId, agentId, cameraId } : null,
  );
  return [...explicit, ...simple].filter(Boolean);
}

function usage() {
  return [
    'Usage: node tools/product-proof/check-simultaneous-sd-hdai-streams.mjs',
    '  --base-url https://app.example --tenant TENANT --agent AGENT --camera cam-01[,cam-02...]',
    '  or repeat --target TENANT:AGENT:CAMERA for a multi-tenant matrix',
    '  [--bearer-env VEYVIZ_SERVICE_CLIENT_BEARER_TOKEN]',
    '  [--browser-cookie-env VEYVIZ_BROWSER_SESSION_COOKIE]',
    '  [--duration-seconds 60] [--interval-seconds 5] [--output artifact.json]',
    '',
    'Browser SD is negotiated through WHEP in Chromium. Service-client HD_AI uses RTSP/TCP.',
    'Cookie, bearer token, stream token and RTSP ticket are never written to evidence.',
  ].join('\n');
}

async function main(argv) {
  if (argv.includes('--help')) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const options = parseArgs(argv);
  const baseUrl = text(options['base-url']);
  const targets = parseTargets(options);
  const bearerEnv = text(options['bearer-env']) || 'VEYVIZ_SERVICE_CLIENT_BEARER_TOKEN';
  const browserCookieEnv = text(options['browser-cookie-env']) || 'VEYVIZ_BROWSER_SESSION_COOKIE';
  const bearerToken = text(process.env[bearerEnv]);
  const cookieHeader = text(process.env[browserCookieEnv]);
  if (!baseUrl || !targets.length || !bearerToken || !cookieHeader) {
    process.stderr.write(`${usage()}\n`);
    return 2;
  }

  const browserProbe = await createBrowserSdProbe({
    baseUrl,
    cookieHeader,
    timeoutMs: positiveNumber(options['timeout-ms'], 15_000),
  });
  try {
    const hdAiProbe = await createServiceClientHdAiProbe({
      baseUrl,
      bearerToken,
      timeoutMs: positiveNumber(options['timeout-ms'], 12_000),
      ffprobeBin: text(options['ffprobe-bin']) || 'ffprobe',
    });
    const artifact = await runSimultaneousProof({
      targets,
      browserSdProbe: (target) => browserProbe.probe(target),
      serviceClientHdAiProbe: hdAiProbe,
      durationMs: positiveNumber(options['duration-seconds'], 60) * 1000,
      intervalMs: positiveNumber(options['interval-seconds'], 5) * 1000,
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
  } finally {
    await browserProbe.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      const status = classifyHttpFailure(
        500,
        error instanceof Error ? error.message : String(error),
      );
      process.stderr.write(`Simultaneous stream proof failed: ${status}\n`);
      process.exitCode = 1;
    });
}
