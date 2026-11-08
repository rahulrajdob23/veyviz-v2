import type { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import { PassThrough } from 'node:stream';
import { S3RecordingObjectStorage } from './s3-object-storage';
import type { RecordingStorageBinding } from './object-storage';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn().mockResolvedValue('https://signed.example/private') }));

const aws: Extract<RecordingStorageBinding, { provider: 's3' | 'b2' }> = { id: 'aws', revision: 'r1', tenantId: 'tenant-a', provider: 's3', region: 'ap-south-1', bucketName: 'recordings' };
const object = { bucketName: 'recordings', objectKey: 'tenants/tenant-a/recordings/camera-a/rec-1/clip.mp4', version: 'stored-version' };
const make = (send: jest.Mock, binding = aws) => {
  const destroy = jest.fn(), factory = jest.fn((_config: S3ClientConfig) => ({ send, destroy } as unknown as S3Client));
  return { store: new S3RecordingObjectStorage(binding, factory), factory, destroy };
};

it.each(['s3', 'b2'] as const)('uses an exact %s bucket/version and its separately configured endpoint', async provider => {
  const binding = provider === 's3' ? aws : { ...aws, id: 'b2', provider, region: 'us-west-004', endpoint: 'https://s3.us-west-004.backblazeb2.com', accessKeyIdEnv: 'TEST_B2_KEY_ID', secretAccessKeyEnv: 'TEST_B2_KEY' };
  const send = jest.fn().mockResolvedValue({ ContentLength: 10, ContentType: 'video/mp4', VersionId: 'stored-version', ETag: 'etag' });
  const { store, factory } = make(send, binding);
  expect(await store.metadata(object)).toMatchObject({ sizeBytes: 10, contentType: 'video/mp4', version: 'stored-version', immutableVersion: true });
  expect(send.mock.calls[0][0].input).toEqual({ Bucket: 'recordings', Key: object.objectKey, VersionId: 'stored-version', ChecksumMode: 'ENABLED' });
  expect(factory).toHaveBeenCalledWith(expect.objectContaining({ region: binding.region, endpoint: binding.endpoint, maxAttempts: 2 }));
  await expect(store.metadata({ ...object, bucketName: 'request-chosen-bucket' })).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  expect(send).toHaveBeenCalledTimes(1);
});

it('loads B2 credentials only from named inherited environment values, with no secret in the binding', async () => {
  const binding = { ...aws, provider: 'b2' as const, region: 'us-west-004', endpoint: 'https://s3.us-west-004.backblazeb2.com', accessKeyIdEnv: 'TEST_B2_KEY_ID', secretAccessKeyEnv: 'TEST_B2_KEY' };
  const { store, factory } = make(jest.fn().mockResolvedValue({ ContentLength: 1, VersionId: 'v1' }), binding);
  await store.metadata(object);
  const credentials = factory.mock.calls[0][0].credentials as () => Promise<{ accessKeyId: string; secretAccessKey: string }>;
  delete process.env.TEST_B2_KEY_ID; delete process.env.TEST_B2_KEY;
  await expect(credentials()).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  process.env.TEST_B2_KEY_ID = 'fixture-id'; process.env.TEST_B2_KEY = 'fixture-key';
  try { await expect(credentials()).resolves.toEqual({ accessKeyId: 'fixture-id', secretAccessKey: 'fixture-key' }); }
  finally { delete process.env.TEST_B2_KEY_ID; delete process.env.TEST_B2_KEY; }
  expect(JSON.stringify(binding)).not.toContain('fixture-key');
});

it('opens only the requested version/range and checks returned range/version/length', async () => {
  const stream = new PassThrough();
  const send = jest.fn().mockResolvedValue({ Body: stream, ContentLength: 3, ContentRange: 'bytes 2-4/10', VersionId: 'stored-version' });
  const { store } = make(send);
  expect(await store.read(object, { start: 2, end: 4, sizeBytes: 10, version: object.version })).toBe(stream);
  expect(send.mock.calls[0][0].input).toEqual({ Bucket: 'recordings', Key: object.objectKey, VersionId: object.version, Range: 'bytes=2-4' });
});

it.each([
  { VersionId: 'changed' }, { ContentLength: 10 }, { ContentRange: undefined }, { ContentRange: 'bytes 2-4/100' }, { ContentRange: 'bytes 0-9/10' },
])('rejects a provider response that does not match the exact source/range: %p', async patch => {
  const stream = new PassThrough();
  const { store } = make(jest.fn().mockResolvedValue({ Body: stream, ContentLength: 3, ContentRange: 'bytes 2-4/10', VersionId: object.version, ...patch }));
  await expect(store.read(object, { start: 2, end: 4, sizeBytes: 10, version: object.version })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  expect(stream.destroyed).toBe(true);
});

it('preserves ambiguous HEAD 404 and access failure as unavailable, not object absence', async () => {
  const { store } = make(jest.fn().mockRejectedValueOnce({ name: 'NotFound', $metadata: { httpStatusCode: 404 } }).mockRejectedValueOnce({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } }));
  await expect(store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  await expect(make(jest.fn().mockRejectedValue({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })).store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  await expect(make(jest.fn().mockRejectedValue({ name: 'NoSuchKey' })).store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
});

it('classifies actual object HEAD404 as missing only after the exact configured bucket proves available', async () => {
  const send = jest.fn().mockRejectedValueOnce({ name: 'NotFound', $metadata: { httpStatusCode: 404 } }).mockResolvedValueOnce({ $metadata: { httpStatusCode: 200 } });
  await expect(make(send).store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
  expect(send.mock.calls[1][0].input).toEqual({ Bucket: object.bucketName });
});

it('reports unversioned object metadata honestly and never opens or deletes an unspecified version', async () => {
  const send = jest.fn().mockResolvedValue({ ContentLength: 10, ContentType: 'video/mp4', VersionId: 'null' });
  const { store } = make(send);
  expect(await store.metadata({ ...object, version: undefined })).toMatchObject({ version: undefined, immutableVersion: false });
  await expect(store.read(object, { start: 0, end: 9 })).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  await expect(store.delete(object, '')).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  await expect(store.delete(object, 'null')).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  expect(send).toHaveBeenCalledTimes(1);
});

it('deletes only an explicit immutable version without requesting retention bypass', async () => {
  const send = jest.fn().mockResolvedValueOnce({}).mockRejectedValueOnce({ name: 'NoSuchVersion' }).mockRejectedValueOnce({ name: 'AccessDenied' });
  const { store } = make(send);
  await expect(store.delete(object, object.version)).resolves.toBeUndefined();
  expect(send.mock.calls[0][0].input).toEqual({ Bucket: 'recordings', Key: object.objectKey, VersionId: object.version });
  expect(send.mock.calls[0][0].input).not.toHaveProperty('BypassGovernanceRetention');
  await expect(store.delete(object, object.version)).resolves.toBeUndefined();
  await expect(store.delete(object, object.version)).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
});

it('aborts the live response body and closes its bounded SDK client on shutdown', async () => {
  const controller = new AbortController(), stream = new PassThrough(); stream.on('error', () => undefined);
  const { store, destroy } = make(jest.fn().mockResolvedValue({ Body: stream, ContentLength: 10, ContentRange: 'bytes 0-9/10', VersionId: object.version }));
  await store.read(object, { start: 0, end: 9, sizeBytes: 10, version: object.version, signal: controller.signal });
  const closed = new Promise<void>(resolve => stream.once('close', resolve)); controller.abort(); await closed;
  expect(stream.destroyed).toBe(true); store.close(); expect(destroy).toHaveBeenCalledTimes(1);
});

it('cancels an unfinished provider open when its caller is revoked or closes', async () => {
  const controller = new AbortController();
  const send = jest.fn((_command: unknown, options: { abortSignal: AbortSignal }) => new Promise((_resolve, reject) => {
    options.abortSignal.addEventListener('abort', () => reject({ name: 'AbortError' }), { once: true });
  }));
  const { store } = make(send);
  const pending = expect(store.read(object, { start: 0, end: 9, sizeBytes: 10, version: object.version, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort(); await pending;
});

it('checks exact-version native retention and legal hold without a bypass flag', async () => {
  const send = jest.fn().mockResolvedValueOnce({ ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled' } }).mockResolvedValueOnce({ Retention: { RetainUntilDate: new Date(Date.now() + 60000) } }).mockResolvedValueOnce({ LegalHold: { Status: 'OFF' } });
  const { store } = make(send);
  await expect(store.retention(object)).resolves.toMatchObject({ state: 'held', reasonCode: 'provider_retention' });
  expect(send.mock.calls[1][0].input).toEqual({ Bucket: object.bucketName, Key: object.objectKey, VersionId: object.version });
  expect(send.mock.calls[2][0].input).toEqual({ Bucket: object.bucketName, Key: object.objectKey, VersionId: object.version });
  expect(JSON.stringify(send.mock.calls)).not.toContain('BypassGovernanceRetention');
});

it('keeps provider permission errors unknown and B2 native holds unsupported', async () => {
  const { store } = make(jest.fn().mockRejectedValue({ name: 'AccessDenied' }));
  await expect(store.retention(object)).resolves.toMatchObject({ state: 'unknown' });
  const b2 = make(jest.fn(), { ...aws, provider: 'b2', endpoint: 'https://s3.us-west-004.backblazeb2.com' });
  await expect(b2.store.retention(object)).resolves.toMatchObject({ state: 'unknown' });
  expect(b2.store.capabilities.verifiedUpload).toBe(false);
  await expect(b2.store.signedCreateOnlyUpload({ ...object, version: undefined }, { contentType: 'video/mp4', byteLength: 10, md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', expiresAt: Date.now() + 10000 })).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
});

it('rejects an evidence retention policy with only current-object expiration', async () => {
  const send = jest.fn().mockResolvedValueOnce({ Rules: [{ Status: 'Enabled', Filter: { Prefix: 'tenants/tenant-a/forensics/uploads/' }, Expiration: { Days: 30 } }] }).mockResolvedValueOnce({ ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', Rule: { DefaultRetention: { Mode: 'COMPLIANCE', Days: 30 } } } });
  const { store } = make(send);
  await expect(store.assertEvidenceRetention(object, 30, 'tenant-a')).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
});

it('signs create-only uploads with exact required headers only on a versioned AWS bucket', async () => {
  const send = jest.fn().mockResolvedValueOnce({ Status: 'Enabled' }).mockResolvedValueOnce({ Status: 'Suspended' });
  const { store } = make(send);
  const input = { contentType: 'video/mp4', byteLength: 42, md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', expiresAt: Date.now() + 60000 };
  const signed = await store.signedCreateOnlyUpload({ ...object, version: undefined }, input);
  expect(signed.headers).toEqual({ 'content-type': 'video/mp4', 'content-length': '42', 'content-md5': input.md5Base64, 'if-none-match': '*' });
  const call = (getSignedUrl as jest.Mock).mock.calls.at(-1)!;
  expect(call[1].input).toMatchObject({ IfNoneMatch: '*', ContentMD5: input.md5Base64, ContentLength: 42 });
  expect(call[2].signableHeaders).toEqual(new Set(Object.keys(signed.headers)));
  await expect(store.signedCreateOnlyUpload({ ...object, version: undefined }, input)).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
});

it('writes a bounded verified output create-only and verifies its returned native version', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'veyviz-export-write-'));
  const bytes = Buffer.from('private mp4 fixture'), filePath = join(directory, 'output.mp4');
  const checksumSha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(filePath, bytes);
  const send = jest.fn(async (command: { input: Record<string, unknown> }) => {
    if (!command.input.Key) return { Status: 'Enabled' };
    if (command.input.Body) { for await (const _ of command.input.Body as AsyncIterable<Buffer>) { /* Consume the actual bounded upload body. */ } return { VersionId: 'new-output-version' }; }
    return { ContentLength: bytes.length, ContentType: 'video/mp4', VersionId: 'new-output-version', ChecksumSHA256: Buffer.from(checksumSha256, 'hex').toString('base64'), Metadata: { veyvizsha256: checksumSha256 } };
  });
  try {
    const { store } = make(send);
    await expect(store.writeCreateOnly({ ...object, version: undefined }, { filePath, contentType: 'video/mp4', expectedSizeBytes: bytes.length, checksumSha256 })).resolves.toEqual({ sizeBytes: bytes.length, version: 'new-output-version', checksumSha256 });
    expect(send.mock.calls[1][0].input).toMatchObject({ IfNoneMatch: '*', ContentLength: bytes.length, ChecksumSHA256: Buffer.from(checksumSha256, 'hex').toString('base64') });
    expect(send.mock.calls[2][0].input).toMatchObject({ VersionId: 'new-output-version' });
    await expect(store.writeCreateOnly({ ...object, version: undefined }, { filePath, contentType: 'video/mp4', expectedSizeBytes: bytes.length, checksumSha256: '0'.repeat(64) })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
