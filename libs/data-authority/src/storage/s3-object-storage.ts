import type { GetObjectCommandOutput, S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import type { ObjectRead, RecordingObjectStorage, RecordingStorageBinding, StorageObject } from './object-storage';
import { RecordingStorageError } from './object-storage';
import type { ObjectFileWrite, ObjectRetention, ObjectUploadReservation } from './object-storage';
import { verifiedOutputFile } from './verified-output-file';

type Binding = Extract<RecordingStorageBinding, { provider: 's3' | 'b2' }>;

/** AWS and B2 keep separate binding identities/configuration and require separate provider proof. */
export class S3RecordingObjectStorage implements RecordingObjectStorage {
  get capabilities() { return { read: true as const, immutableVersions: true, manualDelete: true, verifiedUpload: this.binding.provider === 's3', retentionHolds: this.binding.provider === 's3' }; }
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
      const result = await this.storage().send(new (this.sdk().HeadObjectCommand)({ ...identity, ChecksumMode: 'ENABLED' }), { abortSignal: AbortSignal.timeout(5000) });
      const version = result.VersionId && result.VersionId !== 'null' ? result.VersionId : undefined;
      const checksumSha256 = result.ChecksumSHA256 && /^[A-Za-z0-9+/]{43}=$/.test(result.ChecksumSHA256) ? Buffer.from(result.ChecksumSHA256, 'base64').toString('hex') : undefined;
      return { sizeBytes: Number(result.ContentLength), contentType: result.ContentType, version, immutableVersion: Boolean(version), ...(result.ETag ? { etag: result.ETag } : {}), checksumSha256 };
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

  async retention(object: StorageObject): Promise<ObjectRetention> {
    if (this.binding.provider !== 's3' || !object.version) return { state: 'unknown', reasonCode: 'provider_hold_inspection_unsupported' };
    const identity = this.identity(object, object.version);
    try {
      const configuration = await this.storage().send(new (this.sdk().GetObjectLockConfigurationCommand)({ Bucket: identity.Bucket }), { abortSignal: AbortSignal.timeout(5000) });
      if (configuration.ObjectLockConfiguration?.ObjectLockEnabled !== 'Enabled') return { state: 'clear' };
      const retention = await this.storage().send(new (this.sdk().GetObjectRetentionCommand)(identity), { abortSignal: AbortSignal.timeout(5000) });
      const hold = await this.storage().send(new (this.sdk().GetObjectLegalHoldCommand)(identity), { abortSignal: AbortSignal.timeout(5000) });
      if (hold.LegalHold?.Status === 'ON') return { state: 'held', reasonCode: 'provider_legal_hold' };
      const until = retention.Retention?.RetainUntilDate;
      return until && until.getTime() > Date.now() ? { state: 'held', until: until.toISOString(), reasonCode: 'provider_retention' } : { state: 'clear' };
    } catch (error) {
      if (['NoSuchKey', 'NoSuchVersion'].includes(String((error as { name?: string })?.name))) return { state: 'clear', reasonCode: 'object_missing' };
      if ((error as { name?: string })?.name === 'ObjectLockConfigurationNotFoundError') return { state: 'clear' };
      return { state: 'unknown', reasonCode: 'provider_retention_unavailable' };
    }
  }

  async writeCreateOnly(object: StorageObject, input: ObjectFileWrite) {
    if (this.binding.provider !== 's3') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    if (object.version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const identity = this.identity(object);
    const versioning = await this.storage().send(new (this.sdk().GetBucketVersioningCommand)({ Bucket: identity.Bucket }), { abortSignal: AbortSignal.timeout(5000) });
    if (versioning.Status !== 'Enabled') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const source = await verifiedOutputFile(input);
    try {
      let writtenVersion: string | undefined;
      try {
        const written = await this.storage().send(new (this.sdk().PutObjectCommand)({ ...identity, IfNoneMatch: '*', ContentType: input.contentType, ContentLength: source.sizeBytes, ContentMD5: source.md5, ChecksumSHA256: Buffer.from(source.checksumSha256, 'hex').toString('base64'), CacheControl: 'private, no-store', Metadata: { veyvizsha256: source.checksumSha256 }, Body: source.stream() }), { abortSignal: input.signal });
        writtenVersion = written.VersionId;
        if (!writtenVersion || writtenVersion === 'null') throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
      } catch (error) {
        if ((error as { name?: string })?.name !== 'PreconditionFailed') this.failure(error);
      }
      const result = await this.storage().send(new (this.sdk().HeadObjectCommand)({ ...identity, ...(writtenVersion ? { VersionId: writtenVersion } : {}), ChecksumMode: 'ENABLED' }), { abortSignal: AbortSignal.timeout(5000) });
      if (!result.VersionId || result.VersionId === 'null' || (writtenVersion && writtenVersion !== result.VersionId) || result.ContentLength !== source.sizeBytes || result.ContentType !== input.contentType || result.Metadata?.veyvizsha256 !== source.checksumSha256 || result.ChecksumSHA256 !== Buffer.from(source.checksumSha256, 'hex').toString('base64')) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
      return { sizeBytes: source.sizeBytes, version: result.VersionId, checksumSha256: source.checksumSha256 };
    } finally { await source.file.close(); }
  }

  async signedCreateOnlyUpload(object: StorageObject, input: { contentType: string; byteLength: number; md5Base64: string; expiresAt: number }) {
    if (this.binding.provider !== 's3' || object.version) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const expiresIn = Math.floor((input.expiresAt - Date.now()) / 1000);
    if (expiresIn < 1 || expiresIn > 900 || !Number.isSafeInteger(input.byteLength) || input.byteLength <= 0 || !/^[A-Za-z0-9+/]{22}==$/.test(input.md5Base64)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const versioning = await this.storage().send(new (this.sdk().GetBucketVersioningCommand)({ Bucket: this.binding.bucketName }), { abortSignal: AbortSignal.timeout(5000) });
    if (versioning.Status !== 'Enabled') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const { getSignedUrl } = require('@aws-sdk/s3-request-presigner') as typeof import('@aws-sdk/s3-request-presigner');
    const headers: Record<string, string> = { 'content-type': input.contentType, 'content-length': String(input.byteLength), 'content-md5': input.md5Base64, 'if-none-match': '*' };
    const url = await getSignedUrl(this.storage(), new (this.sdk().PutObjectCommand)({ ...this.identity(object), ContentType: input.contentType, ContentLength: input.byteLength, ContentMD5: input.md5Base64, IfNoneMatch: '*' }), { expiresIn, signableHeaders: new Set(Object.keys(headers)), unhoistableHeaders: new Set(Object.keys(headers)) });
    return { url, method: 'PUT' as const, headers };
  }

  async createUpload(object: StorageObject, input: ObjectUploadReservation) {
    const signed = await this.signedCreateOnlyUpload(object, { contentType: input.expectedContentType, byteLength: input.expectedSizeBytes, md5Base64: input.md5Base64, expiresAt: input.expiresAt });
    return { ...signed, exp: input.expiresAt };
  }

  async inspectUploadedObject(object: StorageObject) {
    if (this.binding.provider !== 's3') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    let result: import('@aws-sdk/client-s3').HeadObjectCommandOutput;
    try { result = await this.storage().send(new (this.sdk().HeadObjectCommand)(this.identity(object, object.version)), { abortSignal: AbortSignal.timeout(5000) }); }
    catch (error) { return this.failure(error); }
    const md5Hex = /^"?([a-f0-9]{32})"?$/i.exec(result.ETag ?? '')?.[1];
    if (!result.VersionId || result.VersionId === 'null' || !result.LastModified || !md5Hex || (result.ServerSideEncryption !== undefined && result.ServerSideEncryption !== 'AES256') || !Number.isSafeInteger(result.ContentLength) || !result.ContentLength || !result.ContentType) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return { sizeBytes: result.ContentLength, contentType: result.ContentType, md5Base64: Buffer.from(md5Hex, 'hex').toString('base64'), version: result.VersionId, timeCreated: result.LastModified.toISOString() };
  }

  async assertEvidenceRetention(object: StorageObject, retentionDays: number, tenantId: string) {
    if (this.binding.provider !== 's3' || !Number.isSafeInteger(retentionDays) || retentionDays <= 0) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const { Bucket } = this.identity(object);
    const lifecycle = await this.storage().send(new (this.sdk().GetBucketLifecycleConfigurationCommand)({ Bucket }), { abortSignal: AbortSignal.timeout(5000) });
    const prefix = `tenants/${tenantId}/forensics/uploads/`;
    const rule = lifecycle.Rules?.some(rule => rule.Status === 'Enabled' && rule.Filter?.Prefix === prefix && Object.keys(rule.Filter).every(key => key === 'Prefix') && rule.Expiration?.Days === retentionDays && !rule.Expiration.Date && rule.NoncurrentVersionExpiration?.NoncurrentDays === 1 && rule.NoncurrentVersionExpiration.NewerNoncurrentVersions === undefined);
    const lock = await this.storage().send(new (this.sdk().GetObjectLockConfigurationCommand)({ Bucket }), { abortSignal: AbortSignal.timeout(5000) });
    const defaultRetention = lock.ObjectLockConfiguration?.Rule?.DefaultRetention;
    if (!rule || lock.ObjectLockConfiguration?.ObjectLockEnabled !== 'Enabled' || defaultRetention?.Mode !== 'COMPLIANCE' || defaultRetention.Days !== retentionDays || defaultRetention.Years !== undefined) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
  }

  async inspectEvidence(object: StorageObject) {
    if (this.binding.provider !== 's3') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const result = await this.storage().send(new (this.sdk().HeadObjectCommand)(this.identity(object, object.version)), { abortSignal: AbortSignal.timeout(5000) });
    const md5Hex = /^"?([a-f0-9]{32})"?$/i.exec(result.ETag ?? '')?.[1];
    if (!result.VersionId || result.VersionId === 'null' || !result.LastModified || !md5Hex || result.ServerSideEncryption === 'aws:kms' || result.ServerSideEncryption === 'aws:kms:dsse' || !Number.isSafeInteger(result.ContentLength) || !result.ContentLength || !result.ContentType || result.ObjectLockMode !== 'COMPLIANCE' || !result.ObjectLockRetainUntilDate) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return { byteLength: result.ContentLength, contentType: result.ContentType, md5: Buffer.from(md5Hex, 'hex').toString('base64'), objectVersion: result.VersionId, timeCreated: result.LastModified.toISOString(), temporaryHold: result.ObjectLockLegalHoldStatus === 'ON', retainUntil: result.ObjectLockRetainUntilDate.toISOString() };
  }
}
