import { Injectable, Logger } from '@nestjs/common';
import type { Storage, StorageOptions, File, FileMetadata } from '@google-cloud/storage';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { sanitizeObjectKey } from '../utils/storage';
import { GcsRecordingObjectStorage } from '../storage/gcs-object-storage';
import { FilesystemRecordingObjectStorage } from '../storage/filesystem-object-storage';
import { S3RecordingObjectStorage } from '../storage/s3-object-storage';
import { parseRecordingStorageBindings, RecordingStorageError, resolveRecordingStorageBinding, type RecordingObjectStorage, type RecordingStorageBinding, type StoredRecordingObject } from '../storage/object-storage';

export type PrivateObjectCopyInput = {
  sourceBucket: string;
  sourceObjectKey: string;
  destinationBucket: string;
  destinationObjectKey: string;
  contentType: string;
};

export type PrivateObjectCopyResult = {
  sizeBytes: number;
};

export type PrivateObjectReadInput = {
  bucketName: string;
  objectKey: string;
  expectedContentType: string;
  expectedSizeBytes: number;
  rangeHeader?: string;
};

export type PrivateObjectReadResult = {
  stream: Readable;
  statusCode: 200 | 206;
  contentLength: number;
  contentType: string;
  acceptRanges: 'bytes';
  contentRange?: string;
  etag?: string;
};

export class PrivateObjectNotFoundError extends Error {
  readonly code = 'PRIVATE_OBJECT_NOT_FOUND';

  constructor() {
    super('private object not found');
    this.name = 'PrivateObjectNotFoundError';
  }
}

export class PrivateObjectRangeError extends Error {
  readonly code = 'PRIVATE_OBJECT_RANGE_INVALID';
  readonly contentRange: string;

  constructor(sizeBytes: number) {
    super('private object byte range is not satisfiable');
    this.name = 'PrivateObjectRangeError';
    this.contentRange = `bytes */${sizeBytes}`;
  }
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  // Null means storage is switched off for this deployment; otherwise these are the
  // options the client is built from the first time something actually reads or
  // writes an object.
  private readonly storageOptions: StorageOptions | null;
  private storageClient: Storage | null = null;
  private readonly publicBaseUrl?: string;
  private readonly publicRead: boolean;
  private readonly defaultSignedTtlSeconds: number;
  private readonly bindings: RecordingStorageBinding[];
  private readonly gcsObjects = new GcsRecordingObjectStorage(() => this.storage);
  private readonly filesystemObjects = new Map<string, FilesystemRecordingObjectStorage>();
  private readonly s3Objects = new Map<string, S3RecordingObjectStorage>();

  constructor() {
    const configuredProjectId = process.env.GCS_PROJECT_ID;
    const projectId = configuredProjectId;
    const opts: StorageOptions = {};
    const hasLegacyCredentialConfig = Boolean(
      process.env.GCS_CREDENTIALS_JSON || process.env.GCS_CREDENTIALS_FILE,
    );
    const hasADC = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);

    if (hasLegacyCredentialConfig) {
      throw new Error(
        'CRITICAL: Legacy GCS_CREDENTIALS_JSON/GCS_CREDENTIALS_FILE are not allowed. Use Workload Identity Federation or Google Application Default Credentials.',
      );
    }

    if (projectId) {
      opts.projectId = projectId;
    } else {
      this.logger.warn('GCS_PROJECT_ID not set; falling back to default credentials');
    }

    if (!hasADC && !projectId) {
      this.storageOptions = null;
      this.logger.warn('Google Cloud Storage credentials/ADC not configured; storage disabled.');
    } else {
      this.storageOptions = opts;
    }

    this.publicBaseUrl = process.env.GCS_PUBLIC_BASE_URL;
    this.publicRead = /^true$/i.test(process.env.GCS_PUBLIC_READ ?? '');
    const ttlSource =
      process.env.GCS_SIGNED_URL_TTL_SEC ?? process.env.SIGNED_URL_TTL_SECONDS ?? '3600';
    this.defaultSignedTtlSeconds = Number(ttlSource);
    this.bindings = parseRecordingStorageBindings(process.env.RECORDINGS_STORAGE_BINDINGS_JSON);
  }

  // The Google Cloud Storage client costs about half a second and 18 MB of memory
  // just to load, and every recordings pod was paying that at boot even before it
  // had been asked for a single clip. It is loaded here, on first use, so the pod
  // starts faster and a deployment with storage switched off never pays it at all.
  private get storage(): Storage | null {
    if (!this.storageOptions) return null;
    if (!this.storageClient) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const gcs = require('@google-cloud/storage') as typeof import('@google-cloud/storage');
      this.storageClient = new gcs.Storage(this.storageOptions);
      this.logger.log('Google Cloud Storage client initialized');
    }
    return this.storageClient;
  }

  isEnabled() {
    return Boolean(this.storageOptions);
  }

  isExportEnabled() {
    return Boolean(this.isEnabled() && process.env.GCS_RECORDINGS_BUCKET) || this.bindings.some(binding => binding.provider === 's3' || (binding.provider === 'gcs' && this.isEnabled()));
  }

  async signObject(bucketName: string, key: string, ttlSeconds?: number) {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const bucket = this.storage.bucket(bucketName);
    const file = bucket.file(key);
    const expires = Date.now() + 1000 * (ttlSeconds ?? this.defaultSignedTtlSeconds);
    const [signedUrl] = await file.getSignedUrl({
      action: 'read',
      expires,
    });
    return { url: signedUrl, exp: expires };
  }

  async createSignedUploadUrl(
    bucketName: string,
    key: string,
    options: { contentType: string; expiresAt: number },
  ) {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const expires = options.expiresAt;
    if (!Number.isSafeInteger(expires) || expires <= Date.now()) throw new Error('Recording upload reservation has expired');
    const [url] = await this.storage.bucket(bucketName).file(key).getSignedUrl({
      action: 'write',
      expires,
      contentType: options.contentType,
      version: 'v4',
    });
    return { url, exp: expires };
  }

  private encodeKeyPath(key: string) {
    return key
      .split('/')
      .filter((segment) => segment.length > 0)
      .map((segment) => encodeURIComponent(segment))
      .join('/');
  }

  buildPublicUrl(bucket: string, key: string) {
    const cleanedKey = key.replace(/^\/+/, '');
    const encodedKey = this.encodeKeyPath(cleanedKey);

    if (this.publicBaseUrl) {
      const base = this.publicBaseUrl.replace(/\/$/, '');
      if (base.includes('{bucket}')) {
        return `${base.replace('{bucket}', bucket)}/${encodedKey}`;
      }
      if (base.includes('{{bucket}}')) {
        return `${base.replace('{{bucket}}', bucket)}/${encodedKey}`;
      }
      return `${base}/${bucket}/${encodedKey}`;
    }

    if (this.publicRead) {
      return `https://storage.googleapis.com/${bucket}/${encodedKey}`;
    }

    return undefined;
  }

  async deleteObject(bucketName: string, objectKey: string) {
    if (!this.storage) {
      throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
    }
    try {
      await this.storage.bucket(bucketName).file(objectKey).delete({ ignoreNotFound: true });
    } catch (error) {
      this.logger.warn(`Recording object deletion failed (${this.errorCode(error) || 'unavailable'})`);
      throw error;
    }
  }

  async createReadStream(bucketName: string, objectKey: string): Promise<Readable> {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const cleanedKey = sanitizeObjectKey(bucketName, objectKey) ?? objectKey;
    return this.storage.bucket(bucketName).file(cleanedKey).createReadStream();
  }

  async saveBuffer(bucketName: string, objectKey: string, buffer: Buffer, contentType: string) {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const cleanedKey = sanitizeObjectKey(bucketName, objectKey) ?? objectKey;
    await this.storage
      .bucket(bucketName)
      .file(cleanedKey)
      .save(buffer, {
        contentType,
        gzip: false,
        public: false,
        predefinedAcl: undefined,
        metadata: {
          cacheControl: 'private, max-age=86400',
        },
      });
  }

  async copyPrivateObject(input: PrivateObjectCopyInput): Promise<PrivateObjectCopyResult> {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const sourceObjectKey = sanitizeObjectKey(input.sourceBucket, input.sourceObjectKey);
    const destinationObjectKey = sanitizeObjectKey(
      input.destinationBucket,
      input.destinationObjectKey,
    );
    if (!sourceObjectKey || !destinationObjectKey) {
      throw this.copyError('EXPORT_OBJECT_BINDING_INVALID');
    }

    const source = this.storage.bucket(input.sourceBucket).file(sourceObjectKey);
    const destination = this.storage.bucket(input.destinationBucket).file(destinationObjectKey);
    const [sourceMetadata] = await source.getMetadata();
    const sourceBinding = this.privateCopySourceBinding(
      input.sourceBucket,
      sourceObjectKey,
      sourceMetadata.generation,
    );
    const existing = await this.tryGetMetadata(destination);
    if (existing) {
      return this.validatePrivateCopy(existing, sourceMetadata, sourceBinding, input.contentType);
    }

    try {
      const [copied] = await source.copy(destination, {
        cacheControl: 'private, no-store, max-age=0',
        contentType: input.contentType,
        metadata: { veyvizExportSourceBinding: sourceBinding },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
      const [copiedMetadata] = await copied.getMetadata();
      return this.validatePrivateCopy(
        copiedMetadata,
        sourceMetadata,
        sourceBinding,
        input.contentType,
      );
    } catch (error) {
      if (!this.isPreconditionFailure(error)) throw error;
      const raced = await this.tryGetMetadata(destination);
      if (!raced) throw error;
      return this.validatePrivateCopy(raced, sourceMetadata, sourceBinding, input.contentType);
    }
  }

  async openPrivateObjectRead(input: PrivateObjectReadInput): Promise<PrivateObjectReadResult> {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const objectKey = sanitizeObjectKey(input.bucketName, input.objectKey);
    if (!objectKey || objectKey !== input.objectKey) {
      throw new PrivateObjectNotFoundError();
    }
    if (
      !Number.isSafeInteger(input.expectedSizeBytes) ||
      input.expectedSizeBytes <= 0 ||
      !input.expectedContentType.trim()
    ) {
      throw new PrivateObjectNotFoundError();
    }

    const object = { bucketName: input.bucketName, objectKey };
    let metadata: Awaited<ReturnType<GcsRecordingObjectStorage['metadata']>>;
    try {
      metadata = await this.gcsObjects.metadata(object);
    } catch (error) {
      if (this.errorCode(error) === 'STORAGE_OBJECT_MISSING') throw new PrivateObjectNotFoundError();
      throw error;
    }
    const sizeBytes = metadata.sizeBytes;
    if (
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      sizeBytes !== input.expectedSizeBytes ||
      metadata.contentType !== input.expectedContentType
    ) {
      throw new PrivateObjectNotFoundError();
    }

    const range = this.privateReadRange(input.rangeHeader, sizeBytes);
    const stream = await this.gcsObjects.read(object, { start: range.start, end: range.end, version: metadata.version });
    return {
      stream,
      statusCode: range.partial ? 206 : 200,
      contentLength: range.end - range.start + 1,
      contentType: input.expectedContentType,
      acceptRanges: 'bytes',
      ...(range.partial ? { contentRange: `bytes ${range.start}-${range.end}/${sizeBytes}` } : {}),
      ...(metadata.etag ? { etag: metadata.etag } : {}),
    };
  }

  private storedObject(reference: StoredRecordingObject): { adapter: RecordingObjectStorage; object: { bucketName?: string; objectKey: string; version?: string } } {
    const binding = resolveRecordingStorageBinding(reference, this.bindings);
    if (binding.provider === 'gcs') return { adapter: this.gcsObjects, object: { bucketName: binding.bucketName, objectKey: reference.objectKey, version: reference.version } };
    const identity = `${binding.id}\0${binding.revision}`;
    if (binding.provider === 's3' || binding.provider === 'b2') {
      let adapter = this.s3Objects.get(identity);
      if (!adapter) { adapter = new S3RecordingObjectStorage(binding); this.s3Objects.set(identity, adapter); }
      return { adapter, object: { bucketName: binding.bucketName, objectKey: reference.objectKey, version: reference.version } };
    }
    if (binding.provider !== 'nas' && binding.provider !== 'ssd') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    let adapter = this.filesystemObjects.get(identity);
    if (!adapter) {
      adapter = new FilesystemRecordingObjectStorage(binding.rootPath, binding.volumeId);
      this.filesystemObjects.set(identity, adapter);
    }
    return { adapter, object: { objectKey: reference.objectKey, version: reference.version } };
  }

  storedObjectCapabilities(reference: StoredRecordingObject) {
    return this.storedObject(reference).adapter.capabilities;
  }

  onModuleDestroy() {
    for (const adapter of this.s3Objects.values()) adapter.close();
    this.s3Objects.clear();
  }

  async readStoredObjectMetadata(reference: StoredRecordingObject) {
    const { adapter, object } = this.storedObject(reference);
    const metadata = await adapter.metadata(object);
    if (reference.version && metadata.version !== reference.version) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    return metadata;
  }

  async inspectStoredObjectAvailability(reference: StoredRecordingObject): Promise<'available' | 'missing' | 'unknown'> {
    const { adapter, object } = this.storedObject(reference);
    try {
      const metadata = await adapter.metadata(object);
      if (reference.version && metadata.version !== reference.version) return 'unknown';
      if (reference.bindingId && adapter.capabilities.immutableVersions && !metadata.immutableVersion) return 'unknown';
      return Number.isSafeInteger(metadata.sizeBytes) && metadata.sizeBytes > 0 ? 'available' : 'unknown';
    } catch (error) {
      return this.errorCode(error) === 'STORAGE_OBJECT_MISSING' ? 'missing' : 'unknown';
    }
  }

  async openStoredObjectRead(reference: StoredRecordingObject, input: Omit<PrivateObjectReadInput, 'bucketName' | 'objectKey'> & { signal?: AbortSignal }): Promise<PrivateObjectReadResult & { version?: string; immutableVersion: boolean }> {
    const { adapter, object } = this.storedObject(reference);
    if (!Number.isSafeInteger(input.expectedSizeBytes) || input.expectedSizeBytes <= 0 || !input.expectedContentType.trim()) throw new PrivateObjectNotFoundError();
    if (reference.bindingId && !reference.version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const metadata = await adapter.metadata(object);
    if (reference.version && metadata.version !== reference.version) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    if (reference.bindingId && adapter.capabilities.immutableVersions && !metadata.immutableVersion) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    if (metadata.sizeBytes !== input.expectedSizeBytes || (metadata.contentType !== undefined && metadata.contentType !== input.expectedContentType)) throw new PrivateObjectNotFoundError();
    const range = this.privateReadRange(input.rangeHeader, metadata.sizeBytes);
    const stream = await adapter.read(object, { start: range.start, end: range.end, sizeBytes: metadata.sizeBytes, version: metadata.version, signal: input.signal });
    return { stream, statusCode: range.partial ? 206 : 200, contentLength: range.end - range.start + 1, contentType: input.expectedContentType, acceptRanges: 'bytes', ...(range.partial ? { contentRange: `bytes ${range.start}-${range.end}/${metadata.sizeBytes}` } : {}), ...(metadata.etag ? { etag: metadata.etag } : {}), version: metadata.version, immutableVersion: metadata.immutableVersion };
  }

  async deleteStoredObject(reference: StoredRecordingObject) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.capabilities.manualDelete) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    if (!reference.version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    await adapter.delete(object, reference.version);
  }

  async inspectStoredObjectRetention(reference: StoredRecordingObject) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.retention) return { state: 'unknown' as const, reasonCode: 'provider_hold_inspection_unsupported' };
    return adapter.retention(object);
  }

  async writeExportObjectCreateOnly(reference: StoredRecordingObject, input: import('../storage/object-storage').ObjectFileWrite) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.writeCreateOnly) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.writeCreateOnly(object, input);
  }

  resolveUploadObjectReference(input: { tenantId: string; cameraId: string; objectKey: string; bindingId?: string; bindingRevision?: string }): StoredRecordingObject {
    if (input.bindingId !== undefined || input.bindingRevision !== undefined) {
      const binding = this.bindings.find(binding => binding.id === input.bindingId && binding.revision === input.bindingRevision && (binding.owner ?? 'recordings') === 'recordings');
      if (!binding) throw new RecordingStorageError('STORAGE_BINDING_UNAVAILABLE');
      const reference = { tenantId: input.tenantId, cameraId: input.cameraId, objectKey: input.objectKey, provider: binding.provider, bindingId: binding.id, bindingRevision: binding.revision };
      const { adapter } = this.storedObject(reference);
      if (!adapter.createUpload || !adapter.capabilities.verifiedUpload) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
      return reference;
    }
    const reference = { tenantId: input.tenantId, cameraId: input.cameraId, objectKey: input.objectKey, bucketName: process.env.GCS_RECORDINGS_BUCKET?.trim() };
    this.storedObject(reference);
    return reference;
  }

  async createStoredObjectUpload(reference: StoredRecordingObject, input: import('../storage/object-storage').ObjectUploadReservation) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.createUpload) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.createUpload(object, input);
  }

  async inspectStoredObjectUpload(reference: StoredRecordingObject) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.inspectUploadedObject) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const metadata = await adapter.inspectUploadedObject(object);
    if (reference.version && metadata.version !== reference.version) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    return metadata;
  }

  async createNativeUploadSession(reference: StoredRecordingObject, input: import('../storage/object-storage').NativeUploadSessionInput) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.createNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.createNativeUploadSession(object, input);
  }

  async completeNativeUploadSession(reference: StoredRecordingObject, session: import('../storage/object-storage').NativeUploadSession, input: import('../storage/object-storage').NativeUploadSessionInput) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.completeNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.completeNativeUploadSession(object, session, input);
  }

  async reconcileNativeUploadSession(reference: StoredRecordingObject, session: import('../storage/object-storage').NativeUploadSession, input: import('../storage/object-storage').NativeUploadSessionInput) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.reconcileNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.reconcileNativeUploadSession(object, session, input);
  }

  async abortNativeUploadSession(reference: StoredRecordingObject, session: import('../storage/object-storage').NativeUploadSession, input: import('../storage/object-storage').NativeUploadSessionInput) {
    const { adapter, object } = this.storedObject(reference);
    if (!adapter.abortNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.abortNativeUploadSession(object, session, input);
  }

  /** Compatibility for existing GCS upload clients; native facts are pinned after PUT. */
  async createLegacyStoredObjectUpload(reference: StoredRecordingObject, input: { expectedContentType: string; expiresAt: number }) {
    const { adapter, object } = this.storedObject(reference);
    if (adapter !== this.gcsObjects || !this.storage || !adapter.capabilities.verifiedUpload || reference.version ||
      !object.bucketName || input.expectedContentType !== 'video/mp4' || !Number.isSafeInteger(input.expiresAt) ||
      input.expiresAt <= Date.now() || input.expiresAt > Date.now() + 900000) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const [url] = await this.storage.bucket(object.bucketName).file(object.objectKey).getSignedUrl({ version: 'v4', action: 'write',
      expires: input.expiresAt, contentType: input.expectedContentType, queryParams: { ifGenerationMatch: '0' } });
    return { url, method: 'PUT' as const, headers: { 'Content-Type': input.expectedContentType }, exp: input.expiresAt };
  }

  async hasObject(bucketName: string, objectKey: string) {
    return this.objectExists(bucketName, objectKey);
  }
  async inspectObjectAvailability(bucketName: string, objectKey: string): Promise<'available' | 'missing' | 'unknown'> {
    if (!this.storage) return 'unknown';
    const sanitized = sanitizeObjectKey(bucketName, objectKey);
    if (!sanitized) return 'unknown';
    try {
      const [metadata] = await this.storage.bucket(bucketName).file(sanitized).getMetadata();
      return Number.isSafeInteger(Number(metadata.size)) && Number(metadata.size) > 0 ? 'available' : 'missing';
    } catch (error) {
      return this.errorCode(error) === '404' ? 'missing' : 'unknown';
    }
  }
  async resolveObjectKey(bucketName: string, rawKey?: string | null) {
    if (!rawKey) {
      return undefined;
    }
    const sanitized = sanitizeObjectKey(bucketName, rawKey) ?? rawKey;
    if (!this.isEnabled() || sanitized === rawKey) {
      return sanitized;
    }

    if (await this.objectExists(bucketName, sanitized)) {
      return sanitized;
    }
    if (sanitized !== rawKey && (await this.objectExists(bucketName, rawKey))) {
      return rawKey;
    }
    return sanitized;
  }

  private async objectExists(bucketName: string, key: string) {
    if (!this.storage) {
      return false;
    }
    try {
      const [exists] = await this.storage.bucket(bucketName).file(key).exists();
      return exists;
    } catch (error) {
      this.logger.warn(`Failed to verify gs://${bucketName}/${key}: ${(error as Error).message}`);
      return false;
    }
  }

  private async tryGetMetadata(file: File) {
    try {
      const [metadata] = await file.getMetadata();
      return metadata;
    } catch (error) {
      if (this.errorCode(error) === '404') return undefined;
      throw error;
    }
  }

  private privateReadRange(rangeHeader: string | undefined, sizeBytes: number) {
    if (rangeHeader === undefined) {
      return { start: 0, end: sizeBytes - 1, partial: false };
    }
    const normalized = rangeHeader.trim();
    if (!normalized || normalized.length > 128 || normalized.includes(',')) {
      throw new PrivateObjectRangeError(sizeBytes);
    }
    const match = /^bytes=(\d*)-(\d*)$/i.exec(normalized);
    if (!match || (!match[1] && !match[2])) {
      throw new PrivateObjectRangeError(sizeBytes);
    }

    let start: number;
    let end: number;
    if (!match[1]) {
      const suffixLength = Number(match[2]);
      if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
        throw new PrivateObjectRangeError(sizeBytes);
      }
      start = Math.max(0, sizeBytes - suffixLength);
      end = sizeBytes - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Number(match[2]) : sizeBytes - 1;
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        start >= sizeBytes ||
        end < start
      ) {
        throw new PrivateObjectRangeError(sizeBytes);
      }
      end = Math.min(end, sizeBytes - 1);
    }
    return { start, end, partial: true };
  }

  private validatePrivateCopy(
    destination: FileMetadata,
    source: FileMetadata,
    sourceBinding: string,
    contentType: string,
  ) {
    const destinationMetadata = destination.metadata;
    const persistedBinding =
      destinationMetadata && typeof destinationMetadata === 'object'
        ? String((destinationMetadata as Record<string, unknown>).veyvizExportSourceBinding ?? '')
        : '';
    const sizeBytes = Number(destination.size);
    const sameSize = source.size === undefined || Number(source.size) === Number(destination.size);
    const sameCrc = source.crc32c === undefined || destination.crc32c === source.crc32c;
    if (
      persistedBinding !== sourceBinding ||
      destination.contentType !== contentType ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      !sameSize ||
      !sameCrc
    ) {
      throw this.copyError('EXPORT_OUTPUT_CONFLICT');
    }
    return { sizeBytes };
  }

  private privateCopySourceBinding(bucket: string, objectKey: string, generation: unknown) {
    return `sha256:${createHash('sha256')
      .update([bucket, objectKey, String(generation ?? '')].join('\u0000'))
      .digest('hex')}`;
  }

  private isPreconditionFailure(error: unknown) {
    return this.errorCode(error) === '412';
  }

  private errorCode(error: unknown) {
    if (!error || typeof error !== 'object') return '';
    const code = (error as { code?: unknown }).code;
    return String(code ?? '');
  }

  private copyError(code: string) {
    return Object.assign(new Error(code), { code });
  }
}
