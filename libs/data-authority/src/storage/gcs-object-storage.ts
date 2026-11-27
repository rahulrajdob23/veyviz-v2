import type { Storage, FileMetadata, StorageOptions } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';
import type { ObjectRead, RecordingObjectStorage, StorageObject } from './object-storage';
import { RecordingStorageError } from './object-storage';
import type { ObjectFileWrite, ObjectRetention, ObjectUploadReservation } from './object-storage';
import { verifiedOutputFile } from './verified-output-file';
import { pipeline } from 'node:stream/promises';
import type { NativeUploadSessionInput, NativeUploadSession, NativeUploadCompletion, NativeUploadAbort } from './object-storage';
import { assertNativeUploadInput, assertNativeUploadSession, assertNativeUploadMetadata, nativeUploadMetadata, nativeUploadSessionHash, nativeUploadTargetHash, nativeUploadSettlement, nativeUploadDeadline, withinNativeUploadDeadline } from './native-upload-session';

export class GcsRecordingObjectStorage implements RecordingObjectStorage {
  readonly capabilities = { read: true as const, immutableVersions: true, manualDelete: true, verifiedUpload: true, retentionHolds: true };
  constructor(private readonly client: () => Storage | null, private readonly nativeClientFactory?: (options: StorageOptions) => Storage) {}

  private async nativeStorage(signal: AbortSignal) {
    const base = this.client();
    if (!base) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
    // Reuse the original GoogleAuth's concrete client, including explicit keys
    // and impersonation. Its wrapper's wider generic is not a StorageOptions type.
    const authClient = await base.authClient.getClient();
    if (signal.aborted) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
    const sdk = require('@google-cloud/storage') as typeof import('@google-cloud/storage');
    const options: StorageOptions = { projectId: base.projectId, authClient, apiEndpoint: base.apiEndpoint, timeout: 5000,
      interceptors_: [{ request: request => {
        const uri = 'uri' in request ? request.uri : request.url;
        if (uri !== undefined && (typeof uri !== 'string' || !uri)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
        // The SDK collects resumable options before it assigns the destination.
        const bounded = { ...request, ...(uri === undefined ? {} : { uri }), timeout: 5000, signal };
        return bounded as typeof bounded & { uri: string };
      } }], retryOptions: { autoRetry: false, maxRetries: 0, totalTimeout: 5, idempotencyStrategy: sdk.IdempotencyStrategy.RetryNever } };
    return this.nativeClientFactory ? this.nativeClientFactory(options) : new sdk.Storage(options);
  }

  private file(object: StorageObject, generation?: string) {
    const storage = this.client();
    if (!storage) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
    if (!object.bucketName) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (generation !== undefined && !/^[1-9][0-9]*$/.test(generation)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    return storage.bucket(object.bucketName).file(object.objectKey, generation ? { generation } : undefined);
  }

  async metadata(object: StorageObject) {
    try {
      const [metadata] = await this.file(object, object.version).getMetadata();
      const generation = typeof metadata.generation === 'string' || typeof metadata.generation === 'number' ? String(metadata.generation) : undefined;
      const version = generation && /^[1-9][0-9]*$/.test(generation) ? generation : undefined;
      return { sizeBytes: Number(metadata.size), contentType: metadata.contentType, version, immutableVersion: Boolean(version), ...(metadata.etag ? { etag: metadata.etag } : {}), checksumSha256: metadata.metadata?.veyvizSha256 === undefined ? undefined : String(metadata.metadata.veyvizSha256) };
    } catch (error) {
      if (String((error as { code?: unknown })?.code) === '404') throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
      throw error;
    }
  }

  async read(object: StorageObject, input: ObjectRead) {
    if (!Number.isSafeInteger(input.start) || !Number.isSafeInteger(input.end) || input.start < 0 || input.end < input.start) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (input.signal?.aborted) throw Object.assign(new Error('Object read aborted'), { name: 'AbortError' });
    const stream = this.file(object, input.version).createReadStream({ start: input.start, end: input.end });
    const abort = () => stream.destroy(Object.assign(new Error('Object read aborted'), { name: 'AbortError' }));
    input.signal?.addEventListener('abort', abort, { once: true });
    stream.once('close', () => input.signal?.removeEventListener('abort', abort));
    if (input.signal?.aborted) abort();
    return stream;
  }

  async delete(object: StorageObject, version: string) {
    if (!/^[1-9][0-9]*$/.test(version)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    try {
      await this.file(object, version).delete({ ignoreNotFound: true, ifGenerationMatch: version });
    } catch (error) {
      if (String((error as { code?: unknown })?.code) === '412') throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
      throw error;
    }
  }

  async retention(object: StorageObject): Promise<ObjectRetention> {
    if (!object.version) return { state: 'unknown', reasonCode: 'version_required' };
    let metadata: FileMetadata;
    try { [metadata] = await this.file(object, object.version).getMetadata(); }
    catch (error) { if (String((error as { code?: unknown })?.code) === '404') return { state: 'clear', reasonCode: 'object_missing' }; throw error; }
    if (metadata.temporaryHold === null || metadata.eventBasedHold === null) return { state: 'unknown', reasonCode: 'provider_hold_unknown' };
    if (metadata.temporaryHold || metadata.eventBasedHold) return { state: 'held', reasonCode: 'provider_hold' };
    const objectRetention = (metadata as unknown as { retention?: { retainUntilTime?: string } }).retention?.retainUntilTime;
    const values = [metadata.retentionExpirationTime, objectRetention].filter(value => value !== undefined);
    if (values.some(value => !Number.isFinite(Date.parse(String(value))))) return { state: 'unknown', reasonCode: 'retention_unreadable' };
    const until = Math.max(0, ...values.map(value => Date.parse(String(value))));
    return until > Date.now() ? { state: 'held', until: new Date(until).toISOString(), reasonCode: 'provider_retention' } : { state: 'clear' };
  }

  async writeCreateOnly(object: StorageObject, input: ObjectFileWrite) {
    if (object.version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const source = await verifiedOutputFile(input);
    try {
      const target = this.file(object);
      try {
        await pipeline(source.stream(), target.createWriteStream({ resumable: false, validation: 'md5', preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType: input.contentType, cacheControl: 'private, no-store', md5Hash: source.md5, metadata: { veyvizSha256: source.checksumSha256 } } }), { signal: input.signal });
      } catch (error) {
        if (String((error as { code?: unknown })?.code) !== '412') throw error;
        // A retry may reuse only the identical verified output, never overwrite it.
      }
      const [metadata] = await target.getMetadata();
      const version = String(metadata.generation ?? '');
      if (!/^[1-9][0-9]*$/.test(version) || Number(metadata.size) !== source.sizeBytes || metadata.contentType !== input.contentType || metadata.md5Hash !== source.md5 || metadata.metadata?.veyvizSha256 !== source.checksumSha256) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
      return { sizeBytes: source.sizeBytes, version, checksumSha256: source.checksumSha256 };
    } finally { await source.file.close(); }
  }

  async createUpload(object: StorageObject, input: ObjectUploadReservation) {
    if (object.version || !Number.isSafeInteger(input.expectedSizeBytes) || input.expectedSizeBytes <= 0 || !/^[A-Za-z0-9+/]{22}==$/.test(input.md5Base64) || input.expiresAt <= Date.now() || input.expiresAt > Date.now() + 900000) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const headers = { 'Content-Type': input.expectedContentType, 'Content-MD5': input.md5Base64, 'Content-Length': String(input.expectedSizeBytes), 'x-goog-if-generation-match': '0' };
    const [url] = await this.file(object).getSignedUrl({ version: 'v4', action: 'write', expires: input.expiresAt, contentType: input.expectedContentType, contentMd5: input.md5Base64, extensionHeaders: { 'Content-Length': headers['Content-Length'], 'x-goog-if-generation-match': '0' } });
    return { url, method: 'PUT' as const, headers, exp: input.expiresAt };
  }

  async inspectUploadedObject(object: StorageObject) {
    let metadata: FileMetadata;
    try { [metadata] = await this.file(object, object.version).getMetadata(); }
    catch (error) { if (String((error as { code?: unknown })?.code) === '404') throw new RecordingStorageError('STORAGE_OBJECT_MISSING'); throw error; }
    const version = String(metadata.generation ?? ''), sizeBytes = Number(metadata.size);
    if (!/^[1-9][0-9]*$/.test(version) || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || !metadata.contentType || !metadata.md5Hash || !metadata.timeCreated || !Number.isFinite(Date.parse(metadata.timeCreated))) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    return { sizeBytes, contentType: metadata.contentType, md5Base64: metadata.md5Hash, version, timeCreated: metadata.timeCreated };
  }

  async createNativeUploadSession(object: StorageObject, input: NativeUploadSessionInput) {
    assertNativeUploadInput(input, true);
    if (object.version || !object.bucketName) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const session: NativeUploadSession = { version: 1, protocol: 'gcs-resumable-v1', bindingHash: input.bindingHash, targetHash: nativeUploadTargetHash('gcs', object), nonce: randomUUID(), sessionHash: '' };
    const signal = nativeUploadDeadline(input);
    try {
      const [url] = await withinNativeUploadDeadline(signal, async () => (await this.nativeStorage(signal)).bucket(object.bucketName!).file(object.objectKey).createResumableUpload({ preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType: input.expectedContentType, contentLength: input.expectedSizeBytes, md5Hash: input.md5Base64, cacheControl: 'private, no-store', metadata: nativeUploadMetadata(session) } }));
      const uri = new URL(url);
      if (url.length > 8192 || uri.protocol !== 'https:' || uri.hostname !== 'storage.googleapis.com' || uri.port || uri.username || uri.password || uri.hash || !uri.searchParams.get('upload_id')) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
      session.sessionHash = nativeUploadSessionHash(session.protocol, url);
      if (Date.now() >= input.expiresAt) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
      return { url, method: 'PUT' as const, headers: { 'Content-Type': input.expectedContentType, 'Content-Length': String(input.expectedSizeBytes), 'Content-MD5': input.md5Base64, 'Content-Range': `bytes 0-${input.expectedSizeBytes - 1}/${input.expectedSizeBytes}` }, exp: input.expiresAt, session };
    } catch { throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
  }

  async completeNativeUploadSession(object: StorageObject, session: NativeUploadSession, input: NativeUploadSessionInput): Promise<NativeUploadCompletion> {
    assertNativeUploadSession('gcs', object, session, input);
    let metadata: FileMetadata;
    const signal = nativeUploadDeadline(input);
    if (object.version && !/^[1-9][0-9]*$/.test(object.version)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    try { [metadata] = await withinNativeUploadDeadline(signal, async () => (await this.nativeStorage(signal)).bucket(object.bucketName!).file(object.objectKey, object.version ? { generation: object.version } : undefined).getMetadata()); }
    catch (error) { if (String((error as { code?: unknown })?.code) === '404') throw new RecordingStorageError('STORAGE_OBJECT_MISSING'); throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
    assertNativeUploadMetadata(metadata.metadata, session);
    const version = String(metadata.generation ?? ''), sizeBytes = Number(metadata.size);
    if (!/^[1-9][0-9]*$/.test(version) || (object.version && version !== object.version) || sizeBytes !== input.expectedSizeBytes || metadata.contentType !== input.expectedContentType || metadata.md5Hash !== input.md5Base64 || !metadata.timeCreated || !Number.isFinite(Date.parse(metadata.timeCreated))) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    // Final object metadata exists only after this exclusive native resumable
    // upload commits. The owner must have persisted ONE descriptor before exposure.
    return { sizeBytes, contentType: metadata.contentType, md5Base64: metadata.md5Hash, version, timeCreated: metadata.timeCreated, ...nativeUploadSettlement(session) };
  }

  reconcileNativeUploadSession(object: StorageObject, session: NativeUploadSession, input: NativeUploadSessionInput) {
    return this.completeNativeUploadSession(object, session, input); // GCS finalization is entirely native; HEAD is read-only.
  }

  async abortNativeUploadSession(object: StorageObject, session: NativeUploadSession, input: NativeUploadSessionInput): Promise<NativeUploadAbort> {
    assertNativeUploadSession('gcs', object, session, input);
    // The raw resumable URI is a bearer capability and is never persisted. A
    // restart cannot safely invent its cancellation URL or infer it from expiry.
    try { const completion = await this.completeNativeUploadSession(object, session, input); return { ...nativeUploadSettlement(session), outcome: 'completed', completion }; }
    catch (error) { if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED'); throw error; }
  }
}
