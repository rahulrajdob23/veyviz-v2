const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const assert = require('node:assert/strict');
const forge = require('node-forge');
const { chromium } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const directory = __dirname;
const resume = process.env.STAGING_QA_RESUME_OWN_FIXTURE === '1';
const previous = resume ? JSON.parse(fs.readFileSync(path.join(directory, 'staging-machine-recording.json'), 'utf8')) : null;
const prefix = previous?.prefix ?? `workflow-owner-20261002-${crypto.randomUUID().slice(0, 8)}`;
assert.match(prefix, /^workflow-owner-20261002-[a-f0-9]{8}$/);
const tenantId = 'gated-community';
const proof = { prefix, tenantId, sourceRevision: 'Staging unchanged; local R2 changes are not deployed', steps: [] };
async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await context.addCookies(JSON.parse(process.env.STAGING_QA_COOKIES));
  const siteId = `${prefix}-site`, floorId = `${prefix}-floor`, zoneId = `${prefix}-zone`, cameraId = `${prefix}-camera`, clientId = `${prefix}-client`, roleId = `${prefix}-role`;
  proof.fixture = { siteId, floorId, zoneId, cameraId, clientId, roleId };
  const allowed = new Set(['/web-api/sites', '/web-api/agents/register', '/web-api/cameras/register', '/web-api/zones', '/web-api/service-clients', '/web-api/iam/roles', '/web-api/iam/bindings', '/web-api/service-clients/bootstrap-token', '/web-api/service-clients/bootstrap-cert']);
  allowed.add(`/web-api/service-clients/${clientId}/revoke-active-certificate`);
  async function admin(method, url, body, sensitive = false) {
    if (method !== 'GET' && !allowed.has(url)) throw new Error('Unscoped fixture write refused');
    const response = await context.request.fetch(`https://staging.veyviz.com${url}`, { method, data: body });
    const text = await response.text();
    let payload; try { payload = text ? JSON.parse(text) : {}; } catch { payload = { nonJsonResponse: text.slice(0, 500) }; }
    proof.steps.push({ actor: 'human-admin', method, url, status: response.status(), ...(sensitive ? { responseBodyBytes: Buffer.byteLength(text), responseKeys: Object.keys(payload) } : { request: body, result: payload }) });
    if (!response.ok()) throw new Error(`Admin ${method} ${url}: ${response.status()}`);
    return payload.data ?? payload;
  }
  try {
    if (!resume) {
    await admin('POST', '/web-api/sites', { id: siteId, name: `${prefix} synthetic media site` });
    await admin('POST', '/web-api/agents/register', { id: floorId, siteId, name: `${prefix} synthetic floor` });
    await admin('POST', '/web-api/cameras/register', { id: cameraId, agentId: floorId, siteId, cameraId, name: `${prefix} synthetic camera`, rtspUrl: 'rtsp://synthetic.invalid/owner-media', permitted: true, labels: ['workflow-recovery-synthetic'] });
    await admin('POST', '/web-api/zones', { id: zoneId, name: `${prefix} synthetic zone`, floorId, bounds: { x: 0, y: 0, width: 1, height: 1 } });
    await admin('POST', '/web-api/service-clients', { clientId, displayName: `${prefix} synthetic recording client`, requestedPurposes: ['recordings_ingest'], adminStatus: 'active', environment: 'isolated-workflow-fixture' });
    await admin('POST', '/web-api/iam/roles', { id: roleId, name: roleId, permissionIds: ['recordings.ingest.write'] });
    await admin('POST', '/web-api/iam/bindings', { id: `${prefix}-binding`, principalType: 'client', principalId: clientId, roleId, scope: 'camera', scopeId: cameraId });
    } else {
      const ownClient = await admin('GET', `/web-api/service-clients/${clientId}`);
      assert.equal(ownClient.clientId, clientId);
      assert.equal(ownClient.tenantId, tenantId);
      if (ownClient.certificateSummary?.status === 'active') {
        await admin('POST', `/web-api/service-clients/${clientId}/revoke-active-certificate`, {});
        proof.replacedOwnEphemeralCertificate = true;
      }
      proof.resumedOwnFixture = true;
    }
    const bootstrap = await admin('POST', '/web-api/service-clients/bootstrap-token', { clientId, ttlMinutes: 5 }, true);
    assert.equal(typeof bootstrap.bootstrapToken, 'string', 'Owner bootstrap token response must contain a token');
    const keyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privatePem = keyPair.privateKey.export({ type: 'pkcs1', format: 'pem' });
    const csr = forge.pki.createCertificationRequest();
    csr.publicKey = forge.pki.publicKeyFromPem(keyPair.publicKey.export({ type: 'pkcs1', format: 'pem' }));
    csr.setSubject([{ name: 'commonName', value: clientId }]);
    csr.sign(forge.pki.privateKeyFromPem(privatePem), forge.md.sha256.create());
    const bootstrapEndpoint = new URL(bootstrap.bootstrapEndpoint);
    proof.bootstrapRoute = { protocol: bootstrapEndpoint.protocol, host: bootstrapEndpoint.hostname, path: bootstrapEndpoint.pathname };
    assert.ok(['staging.veyviz.com', 'ingest-staging.veyviz.com'].includes(bootstrapEndpoint.hostname));
    assert.equal(bootstrapEndpoint.protocol, 'https:');
    assert.ok(['/ingest-bootstrap/api/service-clients/bootstrap-cert', '/api/service-clients/bootstrap-cert'].includes(bootstrapEndpoint.pathname));
    const certificateResponse = await fetch(bootstrapEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, tenantId, bootstrapToken: bootstrap.bootstrapToken, csr: forge.pki.certificationRequestToPem(csr) }) });
    const certificatePayload = await certificateResponse.json();
    proof.steps.push({ actor: 'own-one-time-bootstrap-token', method: 'POST', url: bootstrapEndpoint.pathname, status: certificateResponse.status, responseKeys: Object.keys(certificatePayload) });
    if (!certificateResponse.ok) throw new Error(`Owner bootstrap-cert endpoint: ${certificateResponse.status}`);
    const issued = certificatePayload.data ?? certificatePayload;
    assert.equal(typeof issued.certificatePem, 'string', 'Owner bootstrap certificate response must contain a certificate');
    proof.certificate = { fingerprint: issued.fingerprint, validTo: issued.validTo, secretMaterialStored: false };
    const recordingEndpoint = new URL(bootstrap.recordingsIngestEndpoint);
    assert.equal(recordingEndpoint.hostname, 'ingest-staging.veyviz.com');
    async function machine(url, body) {
      const data = Buffer.from(JSON.stringify(body));
      const result = await new Promise((resolve, reject) => {
        const req = https.request(`https://ingest-staging.veyviz.com${url}`, { method: 'POST', cert: [issued.certificatePem, ...(issued.certificateChainPem ?? [])].join('\n'), key: privatePem, headers: { 'Content-Type': 'application/json', 'Content-Length': data.length } }, (res) => {
          const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
        });
        req.on('error', reject); req.setTimeout(20_000, () => req.destroy(new Error('Machine request timed out'))); req.end(data);
      });
      let payload; try { payload = JSON.parse(result.body); } catch { payload = { message: result.body.slice(0, 500) }; }
      proof.steps.push({ actor: 'own-service-client-mtls', method: 'POST', url, status: result.status, result: result.status < 300 ? { resultOmitted: 'Owner media coordinates and ephemeral upload URL held only in memory' } : payload });
      if (result.status >= 300) throw new Error(`Machine POST ${url}: ${result.status}`);
      return payload.data ?? payload;
    }
    const recordingId = `${prefix}-recording`;
    const upload = await machine(`${recordingEndpoint.pathname}/upload-url`, { recordingId, camera: { id: cameraId }, floor: { id: floorId }, contentType: 'video/mp4', fileName: 'synthetic-people-vehicles.mp4' });
    const clip = fs.readFileSync(path.join(directory, '../fixtures/synthetic-people-vehicles.mp4'));
    const put = await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.headers ?? { 'Content-Type': 'video/mp4' }, body: clip });
    proof.upload = { status: put.status, bytes: clip.length, sha256: crypto.createHash('sha256').update(clip).digest('hex') };
    if (!put.ok) throw new Error(`Owner issued GCS upload: ${put.status}`);
    const now = Date.now();
    await machine(recordingEndpoint.pathname, { recordingId, camera: { id: cameraId }, site: { id: siteId }, floor: { id: floorId }, zone: { id: zoneId }, time: { start: now - 16467, end: now }, media: { ...upload.recordingMedia, sizeBytes: clip.length, durationSeconds: 16.466667 } });
    const response = await context.request.get(`https://staging.veyviz.com/web-api/media/recordings/${recordingId}/clip`);
    const downloaded = await response.body();
    proof.readback = { status: response.status(), bytes: downloaded.length, sha256: crypto.createHash('sha256').update(downloaded).digest('hex') };
    assert.ok(response.ok()); assert.equal(proof.readback.sha256, proof.upload.sha256);
    fs.writeFileSync(path.join(directory, `${prefix}-downloaded.mp4`), downloaded);
    const page = await context.newPage();
    await page.goto('https://staging.veyviz.com/en/dashboard', { waitUntil: 'domcontentloaded' });
    proof.decodedPlayback = await page.evaluate(async (src) => {
      const video = document.createElement('video'); document.body.append(video); video.muted = true; video.src = src;
      await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error('Product recording metadata load failed')); });
      await video.play(); await new Promise((resolve) => setTimeout(resolve, 1800));
      const before = { duration: video.duration, currentTime: video.currentTime, decodedFrames: video.getVideoPlaybackQuality().totalVideoFrames };
      video.currentTime = 8; await new Promise((resolve) => { video.onseeked = resolve; });
      await new Promise((resolve) => setTimeout(resolve, 300));
      video.pause(); const afterSeek = { currentTime: video.currentTime, decodedFrames: video.getVideoPlaybackQuality().totalVideoFrames };
      video.remove(); return { before, afterSeek };
    }, `/web-api/media/recordings/${recordingId}/clip`);
    assert.ok(proof.decodedPlayback.before.currentTime > 1 && proof.decodedPlayback.before.decodedFrames > 0);
    assert.ok(proof.decodedPlayback.afterSeek.currentTime >= 8);
    proof.completed = true;
  } catch (error) { proof.failure = error.message; process.exitCode = 1; }
  finally {
    fs.writeFileSync(path.join(directory, 'staging-machine-recording.json'), JSON.stringify(proof, null, 2) + '\n');
    fs.writeFileSync(path.join(directory, `${prefix}-journey.json`), JSON.stringify(proof, null, 2) + '\n');
    fs.writeFileSync(path.join(directory, `${prefix}-attempt-${Date.now()}.json`), JSON.stringify(proof, null, 2) + '\n');
    await browser.close();
    console.log(JSON.stringify({ prefix, completed: proof.completed ?? false, failure: proof.failure, certificateIssued: Boolean(proof.certificate), artifact: 'execution/owners/staging-machine-recording.json' }));
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
