import type { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import { PassThrough } from 'node:stream';
import { S3RecordingObjectStorage } from './s3-object-storage';
import type { RecordingStorageBinding } from './object-storage';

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
  expect(send.mock.calls[0][0].input).toEqual({ Bucket: 'recordings', Key: object.objectKey, VersionId: 'stored-version' });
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
  const send = jest.fn().mockRejectedValueOnce({ name: 'NotFound', $metadata: { httpStatusCode: 404 } }).mockRejectedValueOnce({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } }).mockRejectedValueOnce({ name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
  const { store } = make(send);
  await expect(store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  await expect(store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  await expect(store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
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
