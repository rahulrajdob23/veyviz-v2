import type { Storage, FileMetadata } from '@google-cloud/storage';
import type { ObjectRead, RecordingObjectStorage, StorageObject } from './object-storage';
import { RecordingStorageError } from './object-storage';
import type { ObjectFileWrite, ObjectRetention, ObjectUploadReservation } from './object-storage';
import { verifiedOutputFile } from './verified-output-file';
import { pipeline } from 'node:stream/promises';

export class GcsRecordingObjectStorage implements RecordingObjectStorage {
  readonly capabilities = { read: true as const, immutableVersions: true, manualDelete: true, verifiedUpload: true, retentionHolds: true };
  constructor(private readonly client: () => Storage | null) {}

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
}
