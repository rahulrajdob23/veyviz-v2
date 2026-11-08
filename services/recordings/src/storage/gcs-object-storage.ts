import type { Storage } from '@google-cloud/storage';
import type { ObjectRead, RecordingObjectStorage, StorageObject } from './object-storage';
import { RecordingStorageError } from './object-storage';

export class GcsRecordingObjectStorage implements RecordingObjectStorage {
  readonly capabilities = { read: true as const, immutableVersions: true, manualDelete: true, verifiedUpload: false, retentionHolds: false };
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
      return { sizeBytes: Number(metadata.size), contentType: metadata.contentType, version, immutableVersion: Boolean(version), ...(metadata.etag ? { etag: metadata.etag } : {}) };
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
}
