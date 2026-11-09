import type { Storage, StorageOptions } from '@google-cloud/storage';
import type { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import { GcsRecordingObjectStorage } from './gcs-object-storage';
import { S3RecordingObjectStorage } from './s3-object-storage';
import { nativeUploadMetadata, nativeUploadSessionHash, nativeUploadTargetHash, singlePartMultipartEtag } from '@veyviz/data-authority/dist/storage/native-upload-session';
import type { NativeUploadSession, NativeUploadSessionInput } from './object-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn().mockResolvedValue('https://signed.example/synthetic-part') }));
const object = { bucketName: 'private-recordings', objectKey: 'tenants/tenant-a/recordings/cam-a/grant-a/clip.mp4' };
const input = (): NativeUploadSessionInput => ({ expectedContentType: 'video/mp4', expectedSizeBytes: 42, md5Base64: 'AAAAAAAAAAAAAAAAAAAAAA==', expiresAt: Date.now() + 60000, bindingHash: 'sha256:' + 'a'.repeat(64) });
const s3session = (): NativeUploadSession => ({ version: 1, protocol: 's3-multipart-single-v1', bindingHash: input().bindingHash, sessionHash: nativeUploadSessionHash('s3-multipart-single-v1', 'private-upload-id'), targetHash: nativeUploadTargetHash('s3', object), nonce: '11111111-1111-4111-8111-111111111111', uploadId: 'private-upload-id' });
const aws = { provider: 's3' as const, id: 'aws', revision: 'r1', tenantId: 'tenant-a', bucketName: object.bucketName, region: 'ap-south-1' };
const makeS3 = (send: jest.Mock) => {
  const factory = jest.fn((_options: S3ClientConfig) => ({ send, destroy: jest.fn() } as unknown as S3Client));
  return { store: new S3RecordingObjectStorage(aws, factory), factory };
};
const head = (session: NativeUploadSession, patch: Record<string, unknown> = {}) => ({ ContentLength: 42, ContentType: 'video/mp4', VersionId: 'native-version-a', LastModified: new Date('2026-11-08T00:00:00Z'), ServerSideEncryption: 'AES256', ETag: '"' + singlePartMultipartEtag(input().md5Base64) + '"', Metadata: nativeUploadMetadata(session), ...patch });

it('creates exactly one no-retry GCS session and retains only its hash and server binding metadata', async () => {
  const uri = 'https://storage.googleapis.com/upload/storage/v1/b/private-recordings/o?upload_id=synthetic-capability';
  const createResumableUpload = jest.fn().mockResolvedValue([uri]);
  let metadata: Record<string, unknown> = {};
  const getMetadata = jest.fn().mockImplementation(async () => [metadata]);
  const credential = { syntheticCredentialIdentity: 'original-owner-key' };
  const getClient = jest.fn().mockResolvedValue(credential);
  const client = { projectId: 'fixture-project', authClient: { getClient }, apiEndpoint: 'https://storage.googleapis.com', bucket: () => ({ file: () => ({ createResumableUpload, getMetadata }) }) } as unknown as Storage;
  const factory = jest.fn((_options: StorageOptions) => client);
  const store = new GcsRecordingObjectStorage(() => client, factory), expected = input();
  const started = await store.createNativeUploadSession(object, expected);
  expect(started.url).toBe(uri);
  expect(JSON.stringify(started.session)).not.toContain('upload_id');
  expect(JSON.stringify(started.session)).not.toContain(uri);
  expect(started.session.sessionHash).toBe(nativeUploadSessionHash('gcs-resumable-v1', uri));
  expect(factory.mock.calls[0][0].retryOptions).toMatchObject({ autoRetry: false, maxRetries: 0 });
  expect(factory.mock.calls[0][0]).toMatchObject({ projectId: 'fixture-project', apiEndpoint: 'https://storage.googleapis.com', timeout: 5000 });
  expect(factory.mock.calls[0][0].authClient).toBe(credential);
  expect(getClient).toHaveBeenCalledTimes(1);
  const interceptor = factory.mock.calls[0][0].interceptors_![0];
  const normalizedUrl = interceptor.request({ url: 'https://storage.googleapis.com/synthetic-url' });
  const normalizedUri = interceptor.request({ uri: 'https://storage.googleapis.com/synthetic-uri' });
  expect(normalizedUrl).toMatchObject({ uri: 'https://storage.googleapis.com/synthetic-url', timeout: 5000, signal: expect.any(AbortSignal) });
  expect(normalizedUri).toMatchObject({ uri: 'https://storage.googleapis.com/synthetic-uri', timeout: 5000, signal: expect.any(AbortSignal) });
  expect(createResumableUpload).toHaveBeenCalledTimes(1);
  expect(createResumableUpload.mock.calls[0][0]).toMatchObject({ preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentLength: 42, md5Hash: expected.md5Base64, metadata: nativeUploadMetadata(started.session) } });
  metadata = { generation: '17', size: '42', contentType: expected.expectedContentType, md5Hash: expected.md5Base64, timeCreated: '2026-11-08T00:00:00Z', metadata: nativeUploadMetadata(started.session) };
  await expect(store.completeNativeUploadSession(object, started.session, expected)).resolves.toMatchObject({ nativeWriteSettled: true, version: '17', bindingHash: expected.bindingHash, sessionHash: started.session.sessionHash, md5Base64: expected.md5Base64 });
  metadata = { ...metadata, metadata: { ...nativeUploadMetadata(started.session), veyvizuploadnonce: 'foreign' } };
  await expect(store.completeNativeUploadSession(object, started.session, expected)).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
});

it('never infers GCS cancellation or settlement from expiry/404 without its bearer URI', async () => {
  const getMetadata = jest.fn().mockRejectedValue({ code: 404 });
  const client = { authClient: { getClient: jest.fn().mockResolvedValue({}) }, bucket: () => ({ file: () => ({ getMetadata }) }) } as unknown as Storage;
  const store = new GcsRecordingObjectStorage(() => client, () => client);
  const session: NativeUploadSession = { ...s3session(), protocol: 'gcs-resumable-v1', targetHash: nativeUploadTargetHash('gcs', object), uploadId: undefined };
  const expired = { ...input(), expiresAt: Date.now() - 1000 };
  await expect(store.completeNativeUploadSession(object, session, expired)).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
  await expect(store.abortNativeUploadSession(object, session, expired)).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
});

it('never starts native GCS I/O after the aggregate deadline aborts a pending credential resolution', async () => {
  let resolveCredential!: (value: object) => void;
  const credential = new Promise<object>(resolve => { resolveCredential = resolve; });
  const getClient = jest.fn().mockReturnValue(credential);
  const client = { authClient: { getClient } } as unknown as Storage;
  const factory = jest.fn((_options: StorageOptions) => client);
  const store = new GcsRecordingObjectStorage(() => client, factory);
  const controller = new AbortController();
  const pending = store.createNativeUploadSession(object, { ...input(), signal: controller.signal });
  await Promise.resolve();
  expect(getClient).toHaveBeenCalledTimes(1);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  resolveCredential({ originalOwnerCredential: true });
  await Promise.resolve(); await Promise.resolve();
  expect(factory).not.toHaveBeenCalled();
});

it('issues only part one of a private no-retry AWS multipart session with bounded signed headers', async () => {
  const send = jest.fn().mockResolvedValueOnce({ Status: 'Enabled' }).mockResolvedValueOnce({ UploadId: 'private-upload-id', ServerSideEncryption: 'AES256' });
  const { store, factory } = makeS3(send), expected = input();
  const started = await store.createNativeUploadSession(object, expected);
  expect(started.session).toMatchObject({ protocol: 's3-multipart-single-v1', uploadId: 'private-upload-id', bindingHash: expected.bindingHash });
  expect(factory.mock.calls[0][0]).toMatchObject({ maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const call = (getSignedUrl as jest.Mock).mock.calls.at(-1)!;
  expect(call[1].input).toMatchObject({ UploadId: 'private-upload-id', PartNumber: 1, ContentLength: 42, ContentMD5: expected.md5Base64 });
  expect(call[1].input.IfNoneMatch).toBeUndefined();
  expect(call[2].signableHeaders).toEqual(new Set(['content-type', 'content-length', 'content-md5']));
  expect(send.mock.calls[1][0].input.Metadata).toEqual(nativeUploadMetadata(started.session));
});

it('completes only one verified native part with create-only completion and a terminal exact-version receipt', async () => {
  const session = s3session(), md5 = Buffer.from(input().md5Base64, 'base64').toString('hex');
  const send = jest.fn().mockResolvedValueOnce({ Parts: [{ PartNumber: 1, Size: 42, ETag: '"' + md5 + '"' }] }).mockResolvedValueOnce({ VersionId: 'native-version-a' }).mockRejectedValueOnce({ name: 'NoSuchUpload' }).mockResolvedValueOnce(head(session));
  const { store } = makeS3(send);
  await expect(store.completeNativeUploadSession(object, session, input())).resolves.toMatchObject({ nativeWriteSettled: true, version: 'native-version-a', md5Base64: input().md5Base64 });
  expect(send.mock.calls[1][0].input).toMatchObject({ IfNoneMatch: '*', UploadId: session.uploadId, MultipartUpload: { Parts: [{ PartNumber: 1, ETag: '"' + md5 + '"' }] } });
  expect(send.mock.calls[3][0].input).toMatchObject({ VersionId: 'native-version-a' });
});

it.each([{ Parts: [] }, { Parts: [{ PartNumber: 2, Size: 42, ETag: '"' + '0'.repeat(32) + '"' }] }, { Parts: [{ PartNumber: 1, Size: 41, ETag: '"' + '0'.repeat(32) + '"' }] }, { Parts: [{ PartNumber: 1, Size: 42, ETag: '"' + 'f'.repeat(32) + '"' }] }, { IsTruncated: true, Parts: [{ PartNumber: 1, Size: 42, ETag: '"' + '0'.repeat(32) + '"' }] }])('does not complete malformed/incomplete source parts: %p', async parts => {
  const send = jest.fn().mockResolvedValue(parts), { store } = makeS3(send);
  await expect(store.completeNativeUploadSession(object, s3session(), input())).rejects.toBeDefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it('reconciles a lost AWS completion only with NoSuchUpload plus exact grant metadata/native composite checksum', async () => {
  const session = s3session();
  const send = jest.fn().mockRejectedValueOnce({ name: 'NoSuchUpload' }).mockResolvedValueOnce(head(session));
  const { store } = makeS3(send);
  await expect(store.completeNativeUploadSession(object, session, input())).resolves.toMatchObject({ nativeWriteSettled: true, version: 'native-version-a' });
  for (const patch of [{ Metadata: { ...nativeUploadMetadata(session), veyvizuploadnonce: 'other' } }, { ETag: '"' + '0'.repeat(32) + '"' }, { ServerSideEncryption: 'aws:kms' }, { VersionId: 'null' }]) {
    const bad = makeS3(jest.fn().mockRejectedValueOnce({ name: 'NoSuchUpload' }).mockResolvedValueOnce(head(session, patch)));
    await expect(bad.store.completeNativeUploadSession(object, session, input())).rejects.toBeDefined();
  }
});

it('keeps a lost completion plus HEAD404 unknown and never treats it as native settlement', async () => {
  const { store } = makeS3(jest.fn().mockRejectedValueOnce({ name: 'NoSuchUpload' }).mockRejectedValueOnce({ name: 'NotFound', $metadata: { httpStatusCode: 404 } }));
  await expect(store.completeNativeUploadSession(object, s3session(), input())).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
});

it('never allocates another session or trusts HEAD when a lost completion still has an active native writer', async () => {
  const part = { Parts: [{ PartNumber: 1, Size: 42, ETag: '"' + '0'.repeat(32) + '"' }] };
  const send = jest.fn().mockResolvedValueOnce(part).mockRejectedValueOnce({ name: 'TimeoutError', message: 'private-provider-details' }).mockResolvedValueOnce(part), { store } = makeS3(send);
  await expect(store.completeNativeUploadSession(object, s3session(), input())).rejects.toMatchObject({ code: 'STORAGE_NATIVE_UPLOAD_PENDING' });
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls.every(call => !call[0].input.Metadata && !call[0].input.PartNumber)).toBe(true);
});

it('read-only recovery never completes or aborts an active UploadId and settles only exact committed metadata', async () => {
  const active = makeS3(jest.fn().mockResolvedValue({ Parts: [{ PartNumber: 1, Size: 42, ETag: '"' + '0'.repeat(32) + '"' }] }));
  await expect(active.store.reconcileNativeUploadSession(object, s3session(), input())).rejects.toMatchObject({ code: 'STORAGE_NATIVE_UPLOAD_PENDING' });
  const send = active.factory.mock.results[0].value.send as jest.Mock;
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].input).toMatchObject({ UploadId: 'private-upload-id', MaxParts: 2 });
  const terminal = makeS3(jest.fn().mockRejectedValueOnce({ name: 'NoSuchUpload' }).mockResolvedValueOnce(head(s3session())));
  await expect(terminal.store.reconcileNativeUploadSession(object, s3session(), input())).resolves.toMatchObject({ nativeWriteSettled: true, version: 'native-version-a' });
});

it('caller cancellation is an unknown native operation and does not start a replacement or cleanup mutation', async () => {
  const controller = new AbortController(), send = jest.fn(() => new Promise(() => undefined)), { store } = makeS3(send);
  const pending = store.completeNativeUploadSession(object, s3session(), { ...input(), signal: controller.signal });
  await Promise.resolve(); controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  expect(send).toHaveBeenCalledTimes(1);
});

it('confirms abort only after native abort success and terminal ID, without claiming object absence', async () => {
  const send = jest.fn().mockResolvedValueOnce({}).mockRejectedValueOnce({ name: 'NoSuchUpload' }), { store } = makeS3(send);
  const result = await store.abortNativeUploadSession(object, s3session(), input());
  expect(result).toMatchObject({ nativeWriteSettled: true, outcome: 'aborted' });
  expect(result.completion).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(2);
  const unknown = makeS3(jest.fn().mockRejectedValueOnce({ name: 'NoSuchUpload' }).mockRejectedValueOnce({ name: 'NotFound' }));
  await expect(unknown.store.abortNativeUploadSession(object, s3session(), input())).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
});

it('does not accept an empty but still-active upload after abort, and retries never create a replacement writer', async () => {
  const send = jest.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ Parts: [] }), { store } = makeS3(send);
  await expect(store.abortNativeUploadSession(object, s3session(), input())).rejects.toMatchObject({ code: 'STORAGE_NATIVE_UPLOAD_PENDING' });
  const removed = makeS3(jest.fn().mockRejectedValueOnce({ name: 'NoSuchUpload' }).mockRejectedValueOnce({ name: 'NotFound' }));
  await expect(removed.store.completeNativeUploadSession(object, s3session(), input())).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  expect(removed.factory).toHaveBeenCalledTimes(1);
});

it('denies descriptor target/binding substitution and B2 fallback before native I/O', async () => {
  const send = jest.fn(), { store } = makeS3(send);
  await expect(store.completeNativeUploadSession({ ...object, objectKey: object.objectKey + '.other' }, s3session(), input())).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  await expect(store.completeNativeUploadSession(object, { ...s3session(), bindingHash: 'sha256:' + 'b'.repeat(64) }, input())).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  expect(send).not.toHaveBeenCalled();
  const b2 = new S3RecordingObjectStorage({ ...aws, provider: 'b2', endpoint: 'https://s3.us-west-004.backblazeb2.com' }, () => ({ send }) as unknown as S3Client);
  await expect(b2.createNativeUploadSession(object, input())).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
  expect(send).not.toHaveBeenCalled();
});
