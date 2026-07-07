#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const apiRequire = createRequire(path.join(repoRoot, 'services', 'api-gateway', 'package.json'));
const webRequire = createRequire(path.join(repoRoot, 'apps', 'web', 'package.json'));
const { SignJWT, importPKCS8 } = apiRequire('jose');
const { chromium } = webRequire('@playwright/test');

const args = new Set(process.argv.slice(2));
const outArg = process.argv.find((a) => a.startsWith('--out='));
const outPath = outArg ? outArg.slice('--out='.length) : null;

const checks = [];

function run(command) {
  try {
    const stdout = execSync(command, {
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout.trim(), stderr: '' };
  } catch (error) {
    return {
      ok: false,
      stdout: String(error.stdout || '').trim(),
      stderr: String(error.stderr || error.message || '').trim(),
    };
  }
}

function addCheck(id, ok, evidence, blocker = null) {
  checks.push({ id, ok, evidence, blocker });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function once(proc, event) {
  return new Promise((resolve) => proc.once(event, resolve));
}

function findEnvValue(name) {
  const direct = process.env[name]?.trim();
  if (direct) return direct;
  const envFiles = ['.env.local.vm', '.env.vm.runtime.prodcheck', '.env.vm'];
  for (const file of envFiles) {
    const abs = path.join(repoRoot, file);
    if (!fs.existsSync(abs)) continue;
    const match = fs.readFileSync(abs, 'utf8').match(new RegExp(`^${name}=(.+)$`, 'm'));
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return '';
}

function findSecretValue(names) {
  for (const name of names) {
    const direct = findEnvValue(name);
    if (direct) return direct;
    const filePath = findEnvValue(`${name}_FILE`);
    if (!filePath) continue;
    const absolute = path.isAbsolute(filePath) ? filePath : path.resolve(repoRoot, filePath);
    if (fs.existsSync(absolute)) {
      const value = fs.readFileSync(absolute, 'utf8').trim();
      if (value) return value;
    }
  }
  return '';
}

function normalizePem(value) {
  return `${value.replace(/\\n/g, '\n').trim()}\n`;
}

function mediamtxLogFailures(logText) {
  const lines = logText.split(/\r?\n/).filter(Boolean);
  return lines.filter((line) =>
    /\b(ERR|FATAL|panic)\b|deadline exceeded|peer connection failed|invalid SRTP|terminated/.test(
      line,
    ),
  );
}

function buildForgedPackets() {
  return Array.from({ length: 250 }, (_, i) => {
    const buf = Buffer.alloc(160, 0);
    buf[0] = 0x80;
    buf[1] = 96;
    buf.writeUInt16BE(i & 0xffff, 2);
    buf.writeUInt32BE(i, 4);
    buf.writeUInt32BE(0x12345678, 8);
    for (let j = 12; j < buf.length; j += 1) {
      buf[j] = (i + j) & 0xff;
    }
    return buf;
  });
}

function buildMalformedPackets() {
  const packets = [];
  for (let i = 0; i < 100; i += 1) packets.push(Buffer.from([0x80]));
  for (let i = 0; i < 100; i += 1) packets.push(Buffer.alloc(3, 0xff));
  for (let i = 0; i < 100; i += 1) packets.push(Buffer.alloc(1500, i & 0xff));
  return packets;
}

async function sendUdpBurst(buffers, port, host) {
  const socket = dgram.createSocket('udp4');
  try {
    await Promise.all(
      buffers.map(
        (buf) =>
          new Promise((resolve, reject) => {
            socket.send(buf, port, host, (error) => {
              if (error) reject(error);
              else resolve();
            });
          }),
      ),
    );
  } finally {
    socket.close();
  }
}

async function runLiveWebrtcProof() {
  const privateKey = findSecretValue([
    'RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM',
    'RTSP_PUBLISH_JWT_PRIVATE_KEY',
  ]);
  if (!privateKey) {
    return {
      ok: false,
      blocker:
        'RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM or RTSP_PUBLISH_JWT_PRIVATE_KEY(_FILE) must be set for live V17 proof.',
    };
  }

  const key = await importPKCS8(normalizePem(privateKey), 'RS256');
  const streamPath = 'agents/asvs-v17/cam-01/hd_hevc';
  const publishToken = await new SignJWT({
    tenant: 'demo',
    deviceId: 'asvs-v17-device',
    agentId: 'asvs-v17',
    cameraId: 'cam-01',
    variant: 'hd_hevc',
    mediamtx_permissions: [{ action: 'publish', path: streamPath }],
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(findEnvValue('RTSP_PUBLISH_JWT_ISSUER') || 'veyviz-hub')
    .setSubject('asvs-v17-device')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(key);
  const readToken = await new SignJWT({
    tenant: 'demo',
    principalType: 'client',
    agentId: 'asvs-v17',
    cameraId: 'cam-01',
    variant: 'hd_hevc',
    mediamtx_permissions: [
      { action: 'read', path: streamPath },
      { action: 'playback', path: streamPath },
    ],
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(findEnvValue('RTSP_PUBLISH_JWT_ISSUER') || 'veyviz-hub')
    .setSubject('asvs-v17-reader')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);

  const publishUrl = `rtsp://127.0.0.1:8554/${streamPath}?jwt=${encodeURIComponent(publishToken)}`;
  const ffmpegArgs = [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-re',
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=640x360:rate=15',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-tune',
    'zerolatency',
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    'baseline',
    '-level:v',
    '3.1',
    '-g',
    '30',
    '-x264-params',
    'keyint=30:min-keyint=30:scenecut=0',
    '-f',
    'rtsp',
    '-rtsp_transport',
    'tcp',
    publishUrl,
  ];

  const startedAt = new Date().toISOString();
  const ffmpeg = spawn('ffmpeg', ffmpegArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: repoRoot,
  });
  let ffmpegOutput = '';
  ffmpeg.stdout.on('data', (chunk) => {
    ffmpegOutput += chunk.toString();
  });
  ffmpeg.stderr.on('data', (chunk) => {
    ffmpegOutput += chunk.toString();
  });

  let browser;
  let context;
  let page;
  try {
    await sleep(5000);
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ ignoreHTTPSErrors: true });
    page = await context.newPage();
    await page.goto('https://hub.localtest.me/', { waitUntil: 'domcontentloaded' });

    await page.evaluate(
      async ({ readToken, streamPath }) => {
        const pc = new RTCPeerConnection({
          iceServers: [
            {
              urls: ['turn:127.0.0.1:3478?transport=udp', 'turn:127.0.0.1:3478?transport=tcp'],
              username: 'veyviz',
              credential: 'Turn@2025',
            },
          ],
        });
        const video = document.createElement('video');
        video.autoplay = true;
        video.muted = true;
        document.body.appendChild(video);
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.ontrack = (event) => {
          if (event.streams[0]) {
            video.srcObject = event.streams[0];
          }
        };
        const offer = await pc.createOffer({ offerToReceiveVideo: true });
        await pc.setLocalDescription(offer);
        await new Promise((resolve) => {
          if (pc.iceGatheringState === 'complete') return resolve();
          const timer = setTimeout(resolve, 5000);
          pc.addEventListener('icegatheringstatechange', () => {
            if (pc.iceGatheringState === 'complete') {
              clearTimeout(timer);
              resolve();
            }
          });
        });
        const response = await fetch(
          `https://127.0.0.1:8889/${streamPath}/whep?jwt=${encodeURIComponent(readToken)}`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/sdp',
              accept: 'application/sdp',
            },
            body: pc.localDescription.sdp,
          },
        );
        const answer = await response.text();
        if (!response.ok) {
          throw new Error(`WHEP ${response.status}: ${answer.slice(0, 300)}`);
        }
        await pc.setRemoteDescription({ type: 'answer', sdp: answer });
        await new Promise((resolve, reject) => {
          const deadline = Date.now() + 10000;
          const tick = () => {
            if (
              pc.connectionState === 'connected' ||
              pc.iceConnectionState === 'connected' ||
              pc.iceConnectionState === 'completed'
            ) {
              resolve();
              return;
            }
            if (Date.now() > deadline) {
              reject(new Error(`connect timeout ${pc.connectionState}/${pc.iceConnectionState}`));
              return;
            }
            setTimeout(tick, 250);
          };
          tick();
        });
        window.__asvsPc = pc;
      },
      { readToken, streamPath },
    );

    const snapshotStats = async (label) =>
      page.evaluate(async (currentLabel) => {
        const pc = window.__asvsPc;
        const stats = await pc.getStats();
        const snapshot = {
          label: currentLabel,
          connectionState: pc.connectionState,
          iceState: pc.iceConnectionState,
          framesDecoded: 0,
          framesReceived: 0,
          bytesReceived: 0,
          packetsLost: 0,
          ssrc: null,
          srtpCipher: null,
          dtlsCipher: null,
          selectedCandidatePairId: null,
        };
        stats.forEach((report) => {
          if (report.type === 'transport') {
            snapshot.srtpCipher = report.srtpCipher || snapshot.srtpCipher;
            snapshot.dtlsCipher = report.dtlsCipher || snapshot.dtlsCipher;
            snapshot.selectedCandidatePairId =
              report.selectedCandidatePairId || snapshot.selectedCandidatePairId;
          }
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            snapshot.framesDecoded = report.framesDecoded || 0;
            snapshot.framesReceived = report.framesReceived || 0;
            snapshot.bytesReceived = report.bytesReceived || 0;
            snapshot.packetsLost = report.packetsLost || 0;
            snapshot.ssrc = report.ssrc || null;
          }
        });
        return snapshot;
      }, label);

    const pre = await snapshotStats('pre');
    await sendUdpBurst(buildForgedPackets(), 8000, '127.0.0.1');
    await sleep(4000);
    const postForged = await snapshotStats('post_forged');
    await sendUdpBurst(buildMalformedPackets(), 8000, '127.0.0.1');
    await sleep(4000);
    const postMalformed = await snapshotStats('post_malformed');
    const mediamtxLogs = run(`docker logs --since "${startedAt}" hub_dashboard-mediamtx-1`);
    const logTail = (mediamtxLogs.stdout || mediamtxLogs.stderr)
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-60);
    const logFailures = mediamtxLogFailures(logTail.join('\n'));

    const negotiatedCipherOk =
      pre.iceState === 'connected' &&
      postMalformed.connectionState === 'connected' &&
      Boolean(postMalformed.dtlsCipher) &&
      Boolean(postMalformed.srtpCipher) &&
      postMalformed.framesDecoded > 0 &&
      postMalformed.bytesReceived > 0;

    const forgedRejectedOk =
      postForged.connectionState === 'connected' &&
      postForged.iceState === 'connected' &&
      postForged.framesDecoded > pre.framesDecoded &&
      postForged.bytesReceived > pre.bytesReceived &&
      postForged.ssrc !== null &&
      postForged.ssrc === postMalformed.ssrc &&
      postForged.selectedCandidatePairId !== null &&
      postForged.selectedCandidatePairId === postMalformed.selectedCandidatePairId;

    const malformedResilientOk =
      postMalformed.connectionState === 'connected' &&
      postMalformed.iceState === 'connected' &&
      postMalformed.framesDecoded > postForged.framesDecoded &&
      postMalformed.bytesReceived > postForged.bytesReceived &&
      logFailures.length === 0;

    return {
      ok: negotiatedCipherOk && forgedRejectedOk && malformedResilientOk,
      pre,
      postForged,
      postMalformed,
      logTail,
      logFailures,
      ffmpegOutput: ffmpegOutput.trim().split(/\r?\n/).slice(-20),
      checks: {
        negotiatedCipherOk,
        forgedRejectedOk,
        malformedResilientOk,
      },
    };
  } finally {
    try {
      if (page) {
        await page.evaluate(() => {
          try {
            window.__asvsPc?.close();
          } catch {
            /* ignore */
          }
        });
      }
    } catch {
      /* ignore */
    }
    if (context) await context.close();
    if (browser) await browser.close();
    ffmpeg.kill('SIGKILL');
    await once(ffmpeg, 'exit').catch(() => {});
  }
}

const mediamtx = fs.readFileSync(path.join(repoRoot, 'mediamtx.yml'), 'utf8');
addCheck(
  'mediamtx.webrtc.encryption.enabled',
  /\nwebrtcEncryption:\s*yes\s*(\n|$)/.test(mediamtx),
  'mediamtx.yml contains webrtcEncryption: yes',
  /\nwebrtcEncryption:\s*yes\s*(\n|$)/.test(mediamtx)
    ? null
    : 'Set webrtcEncryption: yes in mediamtx.yml.',
);
addCheck(
  'mediamtx.webrtc.server.key.cert.pinned',
  /\nwebrtcServerKey:\s*\/run\/webrtc-pki\/mediamtx-webrtc\.key\s*(\n|$)/.test(mediamtx) &&
    /\nwebrtcServerCert:\s*\/run\/webrtc-pki\/mediamtx-webrtc\.crt\s*(\n|$)/.test(mediamtx),
  'mediamtx.yml pins DTLS key/cert mount paths',
  /\nwebrtcServerKey:\s*\/run\/webrtc-pki\/mediamtx-webrtc\.key\s*(\n|$)/.test(mediamtx) &&
    /\nwebrtcServerCert:\s*\/run\/webrtc-pki\/mediamtx-webrtc\.crt\s*(\n|$)/.test(mediamtx)
    ? null
    : 'Pin webrtcServerKey/webrtcServerCert to /run/webrtc-pki paths.',
);

const compose = fs.readFileSync(path.join(repoRoot, 'docker-compose.vm.yml'), 'utf8');
const turnFlags = [
  '--cert=/run/webrtc-pki/turn-webrtc.crt',
  '--pkey=/run/webrtc-pki/turn-webrtc.key',
  '--no-tlsv1',
  '--no-tlsv1_1',
  '--cipher-list=',
  '--ec-curve-name=prime256v1',
  '--no-multicast-peers',
  '--denied-peer-ip=10.0.0.0-10.255.255.255',
  '--denied-peer-ip=::1',
];
const missingFlags = turnFlags.filter((flag) => !compose.includes(flag));
addCheck(
  'turn.config.secure.flags.present',
  missingFlags.length === 0,
  missingFlags.length === 0
    ? 'docker-compose.vm.yml includes required TURN hardening flags'
    : `Missing TURN flags: ${missingFlags.join(', ')}`,
  missingFlags.length === 0
    ? null
    : 'Add missing TURN flags for DTLS/TLS hardening and reserved-network denylist.',
);

const turnRunning = run('docker inspect -f "{{.State.Running}}" hub_dashboard-turn-1');
addCheck(
  'runtime.turn.container.running',
  turnRunning.ok && /^true$/i.test(turnRunning.stdout),
  turnRunning.ok
    ? `inspect running=${turnRunning.stdout}`
    : turnRunning.stderr || turnRunning.stdout,
  turnRunning.ok && /^true$/i.test(turnRunning.stdout)
    ? null
    : 'Start turn container before runtime verification.',
);

if (turnRunning.ok && /^true$/i.test(turnRunning.stdout)) {
  const ownerCheck = run('docker exec hub_dashboard-turn-1 ls -ln /run/webrtc-pki/turn-webrtc.key');
  const ownerText = `${ownerCheck.stdout}\n${ownerCheck.stderr}`;
  const ownerOk =
    ownerCheck.ok && /\b65534\b/.test(ownerText) && /turn-webrtc\.key/.test(ownerText);
  addCheck(
    'runtime.turn.key.ownership.readable',
    ownerOk,
    ownerCheck.stdout || ownerCheck.stderr,
    ownerOk ? null : 'Ensure turn-webrtc.key is readable by coturn runtime uid (65534).',
  );

  const logCheck = run('docker logs --tail 800 hub_dashboard-turn-1');
  const logs = `${logCheck.stdout}\n${logCheck.stderr}`;
  const recentLogCheck = run('docker logs --since 2m hub_dashboard-turn-1');
  const recentLogs = `${recentLogCheck.stdout}\n${recentLogCheck.stderr}`;
  const hasDtlsCipher = /DTLS cipher suite:/.test(logs);
  const hasTlsCipher = /TLS cipher suite:/.test(logs);
  const hasKeyErrorsRecent =
    /cannot start TLS and DTLS listeners|cannot find private key|cannot find certificate file/.test(
      recentLogs,
    );
  addCheck(
    'runtime.turn.dtls.cipher.loaded',
    logCheck.ok && recentLogCheck.ok && hasDtlsCipher && hasTlsCipher && !hasKeyErrorsRecent,
    logCheck.ok
      ? `DTLS cipher line present=${hasDtlsCipher}, TLS cipher line present=${hasTlsCipher}, recent-key-load-errors=${hasKeyErrorsRecent}`
      : logCheck.stderr || logCheck.stdout,
    logCheck.ok && recentLogCheck.ok && hasDtlsCipher && hasTlsCipher && !hasKeyErrorsRecent
      ? null
      : 'Generate/mount readable DTLS key material and restart TURN.',
  );

  const tlsAllowed = run(
    'docker exec hub_dashboard-turn-1 openssl s_client -connect host.docker.internal:5349 -tls1_2 -cipher ECDHE-RSA-AES128-GCM-SHA256 < NUL 2>&1',
  );
  const tlsAllowedText = `${tlsAllowed.stdout}\n${tlsAllowed.stderr}`;
  const tlsAllowedOk =
    /Cipher\s*: ECDHE-RSA-AES128-GCM-SHA256/.test(tlsAllowedText) &&
    /Protocol\s*: TLSv1\.2/.test(tlsAllowedText);
  addCheck(
    'runtime.turn.allowed.cipher.accepted',
    tlsAllowedOk,
    tlsAllowedText.split('\n').slice(0, 30).join('\n'),
    tlsAllowedOk ? null : 'TURN secure listener is not accepting approved TLS1.2 cipher handshake.',
  );

  const tlsDisallowed = run(
    'docker exec hub_dashboard-turn-1 openssl s_client -connect host.docker.internal:5349 -tls1_2 -cipher AES128-SHA < NUL 2>&1',
  );
  const tlsDisallowedText = `${tlsDisallowed.stdout}\n${tlsDisallowed.stderr}`;
  const tlsDisallowedOk =
    /handshake failure|alert handshake failure/.test(tlsDisallowedText) &&
    /Cipher\s*: 0000/.test(tlsDisallowedText);
  addCheck(
    'runtime.turn.disallowed.cipher.rejected',
    tlsDisallowedOk,
    tlsDisallowedText.split('\n').slice(0, 30).join('\n'),
    tlsDisallowedOk ? null : 'Disallowed cipher was not rejected by TURN secure listener.',
  );
}

let liveProof = null;
try {
  liveProof = await runLiveWebrtcProof();
  addCheck(
    'runtime.webrtc.negotiated.srtp.profile.asserted',
    Boolean(liveProof?.checks?.negotiatedCipherOk),
    liveProof
      ? JSON.stringify({
          pre: liveProof.pre,
          postMalformed: liveProof.postMalformed,
        })
      : 'no live proof output',
    liveProof?.checks?.negotiatedCipherOk
      ? null
      : liveProof?.blocker || 'Live WHEP DTLS-SRTP proof did not complete successfully.',
  );
  addCheck(
    'runtime.webrtc.forged.srtp.like.traffic.rejected',
    Boolean(liveProof?.checks?.forgedRejectedOk),
    liveProof
      ? JSON.stringify({
          pre: liveProof.pre,
          postForged: liveProof.postForged,
        })
      : 'no live proof output',
    liveProof?.checks?.forgedRejectedOk
      ? null
      : liveProof?.blocker ||
          'Forged SRTP-like UDP injection affected live transport or lacked proof.',
  );
  addCheck(
    'runtime.webrtc.malformed.udp.resilient',
    Boolean(liveProof?.checks?.malformedResilientOk),
    liveProof
      ? JSON.stringify({
          postForged: liveProof.postForged,
          postMalformed: liveProof.postMalformed,
          logFailures: liveProof.logFailures,
        })
      : 'no live proof output',
    liveProof?.checks?.malformedResilientOk
      ? null
      : liveProof?.blocker ||
          'Malformed packet resilience proof failed or logs showed transport/parser faults.',
  );
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  addCheck(
    'runtime.webrtc.negotiated.srtp.profile.asserted',
    false,
    message,
    'Live WHEP DTLS-SRTP proof did not complete successfully.',
  );
  addCheck(
    'runtime.webrtc.forged.srtp.like.traffic.rejected',
    false,
    message,
    'Forged SRTP-like UDP injection proof did not complete successfully.',
  );
  addCheck(
    'runtime.webrtc.malformed.udp.resilient',
    false,
    message,
    'Malformed packet resilience proof did not complete successfully.',
  );
}

const unresolved = [];
if (!checks.find((item) => item.id === 'runtime.webrtc.negotiated.srtp.profile.asserted')?.ok) {
  unresolved.push({
    control_id: 'V17.2.2',
    blocker:
      'Negotiated DTLS-SRTP protection profile was not asserted from a live MediaMTX WebRTC session.',
  });
}
if (!checks.find((item) => item.id === 'runtime.webrtc.forged.srtp.like.traffic.rejected')?.ok) {
  unresolved.push({
    control_id: 'V17.2.3',
    blocker:
      'Forged/unauthenticated SRTP-like packet rejection was not proven under live runtime conditions.',
  });
}
if (!checks.find((item) => item.id === 'runtime.webrtc.malformed.udp.resilient')?.ok) {
  unresolved.push({
    control_id: 'V17.2.4',
    blocker: 'Malformed packet resilience was not proven under live runtime conditions.',
  });
}

const report = {
  generated_at_utc: new Date().toISOString(),
  scope: ['V17.2.2', 'V17.2.3', 'V17.2.4'],
  checks,
  liveProof,
  unresolved,
  summary: {
    total_checks: checks.length,
    passed_checks: checks.filter((c) => c.ok).length,
    failed_checks: checks.filter((c) => !c.ok).length,
    failed_target_checks: unresolved.length,
  },
};

if (outPath) {
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

if (args.has('--json') || !outPath) {
  console.log(JSON.stringify(report, null, 2));
}

if (unresolved.length > 0) {
  process.exit(1);
}
