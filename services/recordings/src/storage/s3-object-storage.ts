import type { GetObjectCommandOutput, S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import type { ObjectRead, RecordingObjectStorage, RecordingStorageBinding, StorageObject } from './object-storage';
import { RecordingStorageError } from './object-storage';

type Binding = Extract<RecordingStorageBinding, { provider: 's3' | 'b2' }>;

/** AWS and B2 keep separate binding identities/configuration and require separate provider proof. */
export class S3RecordingObjectStorage implements RecordingObjectStorage {
  readonly capabilities = { read: true as const, immutableVersions: true, manualDelete: true, verifiedUpload: false, retentionHolds: false };
  private client?: S3Client;
  constructor(private readonly binding: Binding, private readonly createClient?: (config: S3ClientConfig) => S3Client) {}

  private sdk() {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@aws-sdk/client-s3') as typeof import('@aws-sdk/client-s3');
  }

  private storage() {
    if (!this.client) {
      const { accessKeyIdEnv, secretAccessKeyEnv, sessionTokenEnv } = this.binding;
      const config: S3ClientConfig = {
        region: this.binding.region, endpoint: this.binding.endpoint, forcePathStyle: this.binding.forcePathStyle, maxAttempts: 2,
        ...(accessKeyIdEnv && secretAccessKeyEnv ? { credentials: async () => {
          const accessKeyId = process.env[accessKeyIdEnv], secretAccessKey = process.env[secretAccessKeyEnv];
          const sessionToken = sessionTokenEnv ? process.env[sessionTokenEnv] : undefined;
          if (!accessKeyId || !secretAccessKey || (sessionTokenEnv && !sessionToken)) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
          return { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
        } } : {}),
      };
      this.client = this.createClient ? this.createClient(config) : new (this.sdk().S3Client)(config);
    }
    return this.client;
  }

  private identity(object: StorageObject, version?: string) {
    if (object.bucketName !== this.binding.bucketName || !object.objectKey || (version !== undefined && (!version || version === 'null' || version.length > 2048 || /[\x00-\x1f\x7f]/.test(version)))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    return { Bucket: this.binding.bucketName, Key: object.objectKey, ...(version ? { VersionId: version } : {}) };
  }

  private failure(error: unknown): never {
    if (error instanceof RecordingStorageError) throw error;
    const code = (error as { name?: unknown })?.name;
    if (code === 'NoSuchKey' || code === 'NoSuchVersion') throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
    // A generic HEAD 404 cannot distinguish a missing bucket from a missing object.
    throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
  }

  async metadata(object: StorageObject) {
    const identity = this.identity(object, object.version);
    try {
      const result = await this.storage().send(new (this.sdk().HeadObjectCommand)(identity), { abortSignal: AbortSignal.timeout(5000) });
      const version = result.VersionId && result.VersionId !== 'null' ? result.VersionId : undefined;
      return { sizeBytes: Number(result.ContentLength), contentType: result.ContentType, version, immutableVersion: Boolean(version), ...(result.ETag ? { etag: result.ETag } : {}) };
    } catch (error) { return this.failure(error); }
  }

  async read(object: StorageObject, input: ObjectRead) {
    if (!Number.isSafeInteger(input.start) || !Number.isSafeInteger(input.end) || input.start < 0 || input.end < input.start || !input.version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (input.signal?.aborted) throw Object.assign(new Error('Object read aborted'), { name: 'AbortError' });
    const identity = this.identity(object, input.version);
    const opening = new AbortController();
    const cancelOpen = () => opening.abort();
    input.signal?.addEventListener('abort', cancelOpen, { once: true });
    const deadline = setTimeout(cancelOpen, 5000);
    deadline.unref();
    let result: GetObjectCommandOutput;
    try {
      if (input.signal?.aborted) opening.abort();
      result = await this.storage().send(new (this.sdk().GetObjectCommand)({ ...identity, Range: `bytes=${input.start}-${input.end}` }), { abortSignal: opening.signal });
    } catch (error) {
      if (input.signal?.aborted) throw Object.assign(new Error('Object read aborted'), { name: 'AbortError' });
      return this.failure(error);
    } finally {
      clearTimeout(deadline);
      input.signal?.removeEventListener('abort', cancelOpen);
    }
    const stream = result.Body;
    const range = /^bytes ([0-9]+)-([0-9]+)\/([0-9]+)$/.exec(result.ContentRange ?? '');
    if (!(stream instanceof Readable) || result.VersionId !== input.version || result.ContentLength !== input.end - input.start + 1 || !range || Number(range[1]) !== input.start || Number(range[2]) !== input.end || !Number.isSafeInteger(Number(range[3])) || Number(range[3]) <= input.end || (input.sizeBytes !== undefined && Number(range[3]) !== input.sizeBytes)) {
      if (stream instanceof Readable) stream.destroy();
      throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    }
    const abort = () => stream.destroy(Object.assign(new Error('Object read aborted'), { name: 'AbortError' }));
    input.signal?.addEventListener('abort', abort, { once: true });
    stream.once('close', () => input.signal?.removeEventListener('abort', abort));
    if (input.signal?.aborted) abort();
    return stream;
  }

  async delete(object: StorageObject, version: string) {
    if (!version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const identity = this.identity(object, version);
    try {
      // Never request governance-retention bypass; native holds still govern the exact version.
      await this.storage().send(new (this.sdk().DeleteObjectCommand)(identity), { abortSignal: AbortSignal.timeout(5000) });
    } catch (error) {
      if ((error as { name?: unknown })?.name === 'NoSuchKey' || (error as { name?: unknown })?.name === 'NoSuchVersion') return;
      this.failure(error);
    }
  }

  close() {
    this.client?.destroy();
    this.client = undefined;
  }
}
