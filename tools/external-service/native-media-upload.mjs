import { createHash } from 'node:crypto';
import https from 'node:https';

export const STAGING_INGEST_BASE = 'https://ingest-staging.veyviz.com/ingest-api';
const bodies = new WeakMap();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu;
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/u.test(value);

export function stagingIngestBase(value = STAGING_INGEST_BASE) {
  const parsed = new URL(value);
  if (parsed.origin !== 'https://ingest-staging.veyviz.com' || !['/ingest-api', '/ingest-api/'].includes(parsed.pathname) || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error('Only the approved staging ingest target is allowed');
  }
  return STAGING_INGEST_BASE;
}

export function canonicalCameraFromTopology(snapshot, requested) {
  const cameras = snapshot?.data?.cameras;
  if (!Array.isArray(cameras)) throw new Error('Authoritative topology cameras are required');
  const candidates = cameras.filter(camera => camera?.permitted !== false && id(camera?.id));
  const selected = requested ? candidates.filter(camera => camera.id === requested) : candidates.slice(0, 1);
  if (selected.length !== 1 || !id(selected[0].siteId) || !id(selected[0].agentId) || !id(selected[0].zoneId)) {
    throw new Error('A permitted canonical camera with site, agent and zone is required');
  }
  return selected[0];
}

export function prepareNativeMedia(value, contentType) {
  if (!Buffer.isBuffer(value) || value.length < 1 || value.length > 536870912 || !['image/png', 'image/jpeg', 'image/webp', 'video/mp4'].includes(contentType)) {
    throw new Error('Bounded native media bytes and a supported MIME type are required');
  }
  const bytes = Buffer.from(value);
  const facts = Object.freeze({ contentType, sizeBytes: bytes.length, md5Base64: createHash('md5').update(bytes).digest('base64'), sha256: createHash('sha256').update(bytes).digest('hex') });
  bodies.set(facts, bytes);
  return facts;
}

function uploadHostAllowed(hostname, allowedHosts) {
  if (allowedHosts) return allowedHosts.includes(hostname);
  const configured = (process.env.VEYVIZ_NATIVE_UPLOAD_ALLOWED_HOSTS ?? '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  return hostname === 'storage.googleapis.com' || hostname.endsWith('.storage.googleapis.com') ||
    /^(?:[a-z0-9][a-z0-9.-]*\.)?s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/u.test(hostname) || configured.includes(hostname);
}

export function validateNativeUploadDecision(response, facts, { mediaKind, allowedHosts, now = Date.now() } = {}) {
  if (!bodies.has(facts) || !['recording', 'alert'].includes(mediaKind)) throw new Error('Prepared native media and capture purpose are required');
  const decision = response?.data ?? response;
  if (!decision || decision.method !== 'PUT' || !uuid.test(decision.uploadGrantId ?? '') || !Number.isSafeInteger(decision.expiresAt) || decision.expiresAt <= now) {
    throw new Error('An unexpired owner-issued PUT upload grant is required');
  }
  const url = new URL(decision.uploadUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443') || !uploadHostAllowed(url.hostname, allowedHosts)) {
    throw new Error('The owner returned an unapproved native upload target');
  }
  const pointer = decision[mediaKind === 'recording' ? 'recordingMedia' : 'alertMedia'];
  if (pointer && pointer.uploadGrantId !== decision.uploadGrantId) throw new Error('The owner upload media identity differs from its grant');
  if (!decision.headers || typeof decision.headers !== 'object' || Array.isArray(decision.headers)) throw new Error('Native upload headers are required');
  const headers = Object.create(null), names = new Set();
  for (const [name, value] of Object.entries(decision.headers)) {
    const normalized = name.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(name) || names.has(normalized) || typeof value !== 'string' || /[\u0000-\u001f\u007f]/u.test(value) || value !== value.trim() ||
      ['authorization', 'proxy-authorization', 'cookie', 'cookie2', 'host', 'connection', 'transfer-encoding', 'trailer', 'upgrade', 'expect', 'x-tenant-id', 'x-veyviz-internal-token', 'x-client-cert'].includes(normalized)) {
      throw new Error('Unsafe or duplicate native upload header');
    }
    if ((normalized === 'content-type' && value !== facts.contentType) || (normalized === 'content-length' && value !== String(facts.sizeBytes)) || (normalized === 'content-md5' && value !== facts.md5Base64)) {
      throw new Error('Native upload headers differ from the exact prepared bytes');
    }
    names.add(normalized); headers[name] = value;
  }
  if (!names.has('content-type')) throw new Error('The owner must bind the upload MIME header');
  if (!names.has('content-length')) headers['Content-Length'] = String(facts.sizeBytes);
  return { decision, url, headers, media: { uploadGrantId: decision.uploadGrantId, sizeBytes: facts.sizeBytes } };
}

export async function putNativeMedia(response, facts, { request = https.request, mediaKind, allowedHosts } = {}) {
  const bound = validateNativeUploadDecision(response, facts, { mediaKind, allowedHosts });
  const bytes = bodies.get(facts);
  const receipt = await new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Native media upload transport failed'));
    const req = request(bound.url, { method: bound.decision.method, headers: bound.headers, agent: false, rejectUnauthorized: true,
      timeout: Math.min(60000, bound.decision.expiresAt - Date.now()) }, res => {
      const digest = createHash('sha256'); let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 65536) req.destroy(new Error('Native upload response exceeded its bound')); else digest.update(chunk); });
      res.on('error', fail);
      res.on('end', () => resolve({ status: res.statusCode ?? 0, bodyDigest: digest.digest('hex'), bodyBytes: size }));
    });
    req.on('timeout', () => req.destroy(new Error('Native media upload timed out')));
    req.on('error', fail);
    req.end(bytes);
  });
  if (receipt.status < 200 || receipt.status > 299) throw new Error(`Native media PUT failed HTTP ${receipt.status}`);
  return { ...receipt, media: bound.media };
}
