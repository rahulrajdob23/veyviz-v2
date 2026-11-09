import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { prepareNativeMedia, validateNativeUploadDecision, putNativeMedia, canonicalCameraFromTopology, stagingIngestBase } from './native-media-upload.mjs';

const grant = '00000000-0000-4000-8000-000000000001';
const decision = facts => ({ uploadGrantId: grant, uploadUrl: 'https://storage.googleapis.com/upload/opaque?upload_id=secret-capability', method: 'PUT', expiresAt: Date.now() + 60000,
  headers: { 'Content-Type': facts.contentType, 'Content-MD5': facts.md5Base64, 'X-Goog-Meta-Nonce': 'server-bound-nonce' }, recordingMedia: { uploadGrantId: grant } });

test('canonical selection never accepts local camera IDs, concatenation, denied cameras or missing site authority', () => {
  const camera = { id: 'canonical', cameraId: 'local', siteId: 'site', agentId: 'agent', zoneId: 'zone', permitted: true };
  const topology = { data: { cameras: [camera] } };
  assert.equal(canonicalCameraFromTopology(topology, 'canonical').id, 'canonical');
  for (const target of ['local', 'agent-local', 'unknown']) assert.throws(() => canonicalCameraFromTopology(topology, target));
  assert.throws(() => canonicalCameraFromTopology({ data: { cameras: [{ ...camera, permitted: false }] } }, 'canonical'));
  assert.throws(() => canonicalCameraFromTopology({ data: { cameras: [{ ...camera, siteId: undefined }] } }, 'canonical'));
  assert.equal(stagingIngestBase(), 'https://ingest-staging.veyviz.com/ingest-api');
  assert.throws(() => stagingIngestBase('https://unapproved.invalid/ingest-api'));
});

test('native upload validation rejects expired, unbound, mismatched and credential-bearing capabilities', () => {
  const facts = prepareNativeMedia(Buffer.from('exact bytes'), 'video/mp4');
  for (const patch of [{ method: 'POST' }, { expiresAt: Date.now() - 1 }, { uploadGrantId: 'raw-object' }, { uploadUrl: 'http://storage.googleapis.com/unsafe' },
    { uploadUrl: 'https://attacker.invalid/steal' }, { recordingMedia: { uploadGrantId: 'another-grant' } }, { headers: { 'Content-Type': 'video/mp4', Authorization: 'machine-bearer' } },
    { headers: { 'Content-Type': 'video/mp4', 'Content-MD5': 'mismatch' } }, { headers: { 'Content-Type': 'video/mp4', 'Content-Length': '1' } },
    { headers: { 'Content-Type': 'video/mp4', 'content-type': 'video/mp4' } }]) {
    assert.throws(() => validateNativeUploadDecision({ ...decision(facts), ...patch }, facts, { mediaKind: 'recording' }));
  }
});

test('the actual provider PUT uses the byte snapshot and every native header without machine credentials or artifact capability URLs', async () => {
  const source = Buffer.from('exact bytes'), facts = prepareNativeMedia(source, 'video/mp4'); source.fill(0);
  let sent;
  const request = (url, options, callback) => {
    const req = new EventEmitter(); req.destroy = error => req.emit('error', error);
    req.end = bytes => { sent = { url, options, bytes }; const res = new EventEmitter(); res.statusCode = 200; callback(res); queueMicrotask(() => { res.emit('data', Buffer.from('ok')); res.emit('end'); }); };
    return req;
  };
  const receipt = await putNativeMedia(decision(facts), facts, { request, mediaKind: 'recording' });
  assert.equal(sent.bytes.toString(), 'exact bytes'); assert.equal(sent.options.method, 'PUT');
  assert.equal(sent.options.headers['X-Goog-Meta-Nonce'], 'server-bound-nonce');
  assert.equal(sent.options.headers['Content-MD5'], facts.md5Base64); assert.equal(sent.options.headers['Content-Length'], String(facts.sizeBytes));
  for (const key of ['cert', 'key', 'ca', 'auth']) assert.equal(Object.hasOwn(sent.options, key), false);
  assert.equal(sent.options.agent, false); assert.equal(sent.options.rejectUnauthorized, true);
  assert.deepEqual(receipt.media, { uploadGrantId: grant, sizeBytes: facts.sizeBytes });
  assert.doesNotMatch(JSON.stringify(receipt), /upload_id|secret-capability|storage.googleapis.com/u);
});

test('V01 exact-host restriction remains narrower than general native provider support', () => {
  const facts = prepareNativeMedia(Buffer.from('part'), 'video/mp4');
  const s3 = { ...decision(facts), uploadUrl: 'https://bucket.s3.ap-south-1.amazonaws.com/part?uploadId=opaque' };
  assert.equal(validateNativeUploadDecision(s3, facts, { mediaKind: 'recording' }).url.protocol, 'https:');
  assert.throws(() => validateNativeUploadDecision(s3, facts, { mediaKind: 'recording', allowedHosts: ['storage.googleapis.com'] }));
});

test('provider redirects are never followed and transport diagnostics suppress capability strings', async () => {
  const facts = prepareNativeMedia(Buffer.from('part'), 'video/mp4'); let calls = 0;
  const redirect = (_url, _options, callback) => {
    calls += 1; const req = new EventEmitter();
    req.end = () => { const res = new EventEmitter(); res.statusCode = 307; callback(res); queueMicrotask(() => res.emit('end')); };
    return req;
  };
  await assert.rejects(putNativeMedia(decision(facts), facts, { mediaKind: 'recording', request: redirect }), /PUT failed HTTP 307/u);
  assert.equal(calls, 1);
  const broken = () => {
    const req = new EventEmitter(); req.end = () => queueMicrotask(() => req.emit('error', new Error('secret-capability upload_id=private'))); return req;
  };
  await assert.rejects(putNativeMedia(decision(facts), facts, { mediaKind: 'recording', request: broken }), error => error.message === 'Native media upload transport failed');
});
