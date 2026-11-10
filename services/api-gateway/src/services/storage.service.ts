import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Storage, StorageOptions, File } from '@google-cloud/storage';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { sanitizeObjectKey } from '../utils/storage';
import { ForensicsNativeUploadCompletionSchema, type ForensicsEvidenceUploadGrant, type ForensicsEvidenceObjectMetadata } from '@veyviz/contracts';
import { StoredObjectClient, mergeStorageBindingConfiguration } from '@veyviz/data-authority/dist/storage/stored-object-client';
import { S3RecordingObjectStorage } from '@veyviz/data-authority/dist/storage/s3-object-storage';
import { GcsRecordingObjectStorage } from '@veyviz/data-authority/dist/storage/gcs-object-storage';
import type { StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import { RecordingStorageError, type NativeUploadSession, type NativeUploadCompletion, type NativeUploadAbort } from '@veyviz/data-authority/dist/storage/object-storage';
import { assertNativeUploadSession, nativeUploadDeadline, withinNativeUploadDeadline } from '@veyviz/data-authority/dist/storage/native-upload-session';

type UploadResult = { url: string; key: string };
type ForensicsPhotoNativeGrant = {
  request: { tenantId: string; cameraId: string; subjectRef: string; content: { contentType: 'image/jpeg' | 'image/png' | 'image/webp'; byteLength: number; md5: string } };
  authority: { bucket: string; objectKey: string; storageBindingId: string; storageBindingRevision: string; retentionDays: number; uploadExpiresAt: number };
  bindingHash: string; state: string; session?: NativeUploadSession; receipt?: NativeUploadCompletion;
  abortReceipt?: NativeUploadAbort; reconciliationKind?: 'initialization' | 'abort' | 'completion' | 'delete';
};
export class ForensicsNativeUploadVerificationError extends Error {
  readonly code = 'FORENSICS_NATIVE_MEDIA_UNAPPROVED';
  readonly nativeCompletion!: NativeUploadCompletion;
  constructor(completion: NativeUploadCompletion) {
    super('Forensics evidence verification failed');
    this.name = 'ForensicsNativeUploadVerificationError';
    Object.defineProperty(this, 'nativeCompletion', { value: completion, enumerable: false });
  }
}
function matchesEvidenceType(sample: Buffer, contentType: string) {
  const header = sample.toString('hex');
  return contentType === 'image/jpeg' ? header.startsWith('ffd8ff') :
    contentType === 'image/png' ? header.startsWith('89504e470d0a1a0a') :
    contentType === 'image/webp' ? sample.toString('ascii', 0, 4) === 'RIFF' && sample.toString('ascii', 8, 12) === 'WEBP' :
    contentType === 'video/mp4' && sample.toString('ascii', 4, 8) === 'ftyp';
}
export class MediaRangeNotSatisfiableException extends HttpException {
  readonly contentRange?: string;

  constructor(size: number) {
    super('media byte range is not satisfiable', HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE);
    if (Number.isSafeInteger(size) && size >= 0) this.contentRange = `bytes */${size}`;
  }
}
type SignedUploadOptions = {
  contentType: string;
  ttlSeconds: number;
};
export type StorageReadStreamResult = {
  stream: Readable;
  contentType?: string;
  contentLength?: number;
  statusCode: 200 | 206;
  headers: Record<string, string>;
};

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  // Null means storage is switched off for this deployment; otherwise these are
  // the options the client is built from, the first time something actually
  // reads or writes an object.
  private readonly storageOptions: StorageOptions | null;
  private storageClient: Storage | null = null;
  private readonly publicBaseUrl?: string;
  private readonly publicRead: boolean;
  private readonly defaultSignedTtlSeconds: number;
  private readonly objects = new StoredObjectClient(() => this.storage, mergeStorageBindingConfiguration(process.env.RECORDINGS_STORAGE_BINDINGS_JSON, process.env.ALERTS_STORAGE_BINDINGS_JSON, process.env.FORENSICS_STORAGE_BINDINGS_JSON), false);

  onModuleDestroy() { this.objects.close(); }

  async openStoredObjectRead(reference: StoredRecordingObject, options: { expectedContentType?: string; expectedSizeBytes?: number; rangeHeader?: string; signal?: AbortSignal }): Promise<StorageReadStreamResult> {
    try { return await this.objects.openRead(reference, options); }
    catch (error) {
      if ((error as { statusCode?: number })?.statusCode === 416) {
        const size = Number((error as { contentRange?: string }).contentRange?.split('/')[1]);
        throw new MediaRangeNotSatisfiableException(size);
      }
      throw error;
    }
  }

  // Only a trusted Forensics owner binding may call this private-object verifier.
  async verifyForensicsPhotoSubjectDigest(reference: StoredRecordingObject, raw: unknown, binding: {
    tenantId: string; cameraId: string; objectKey: string; storageBindingId: string;
    storageBindingRevision: string; bindingHash: string; uploadExpiresAt: number;
  }) {
    const receipt = ForensicsNativeUploadCompletionSchema.parse(raw);
    if (reference.owner !== 'forensics' || reference.tenantId !== binding.tenantId || reference.cameraId !== binding.cameraId ||
        reference.objectKey !== binding.objectKey || reference.bindingId !== binding.storageBindingId ||
        reference.bindingRevision !== binding.storageBindingRevision || reference.version !== receipt.version ||
        receipt.bindingHash !== binding.bindingHash || !['image/jpeg', 'image/png', 'image/webp'].includes(receipt.contentType) ||
        receipt.sizeBytes > 25 * 1024 * 1024 || binding.uploadExpiresAt <= Date.now())
      throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const signal = nativeUploadDeadline({ expectedContentType: receipt.contentType, expectedSizeBytes: receipt.sizeBytes,
      md5Base64: receipt.md5Base64, expiresAt: binding.uploadExpiresAt, bindingHash: binding.bindingHash });
    const options = { expectedContentType: receipt.contentType, expectedSizeBytes: receipt.sizeBytes, signal };
    const opened = await withinNativeUploadDeadline(signal, () => this.openStoredObjectRead(reference, options));
    const digest = createHash('sha256'); let bytes = 0; let sample = Buffer.alloc(0);
    try {
      await withinNativeUploadDeadline(signal, async () => {
        for await (const chunk of opened.stream) {
          const data = Buffer.from(chunk); bytes += data.length;
          if (bytes > receipt.sizeBytes) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
          if (sample.length < 16) sample = Buffer.concat([sample, data.subarray(0, 16 - sample.length)]);
          digest.update(data);
        }
      });
    } finally { opened.stream.destroy(); }
    if (bytes !== receipt.sizeBytes || !matchesEvidenceType(sample, receipt.contentType))
      throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    const rechecked = await withinNativeUploadDeadline(signal, () => this.openStoredObjectRead(reference, options));
    rechecked.stream.destroy();
    return { version: receipt.version, sha256: 'sha256:' + digest.digest('hex') };
  }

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
      this.logger.warn(
        'GCS_PROJECT_ID not set; falling back to default credentials',
      );
    }

    if (!hasADC && !projectId) {
      this.storageOptions = null;
      this.logger.warn(
        'Google Cloud Storage credentials/ADC not configured; storage disabled.',
      );
    } else {
      this.storageOptions = opts;
    }

    this.publicBaseUrl = process.env.GCS_PUBLIC_BASE_URL;
    this.publicRead = /^true$/i.test(process.env.GCS_PUBLIC_READ ?? '');
    const ttlSource =
      process.env.GCS_SIGNED_URL_TTL_SEC ??
      process.env.SIGNED_URL_TTL_SECONDS ??
      '3600';
    this.defaultSignedTtlSeconds = Number(ttlSource);
  }

  // The Google Cloud Storage client costs about half a second and 18 MB of
  // memory just to load, which every gateway pod was paying at boot even though
  // most requests never touch an object. It is loaded here, on the first media
  // read or upload, so the pod starts faster and a deployment with storage
  // switched off never pays it at all.
  private get storage(): Storage | null {
    if (!this.storageOptions) return null;
    if (!this.storageClient) {
      type Gcs = typeof import('@google-cloud/storage');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const gcs = require('@google-cloud/storage') as Gcs;
      this.storageClient = new gcs.Storage(this.storageOptions);
      this.logger.log('Google Cloud Storage client initialized');
    }
    return this.storageClient;
  }

  isEnabled() {
    return Boolean(this.storageOptions);
  }

  async uploadDataUrl(
    bucketName: string,
    prefix: string,
    dataUrl: string,
    originalName?: string,
    fallbackName?: string,
  ): Promise<UploadResult> {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const match = dataUrl.match(/^data:(.+);base64,(.*)$/);
    if (!match) {
      throw new Error('Invalid data URL');
    }
    const contentType = match[1];
    const base64 = match[2];
    const buffer = Buffer.from(base64, 'base64');
    const ext = this.inferExt(contentType);
    const baseName = originalName
      ? sanitizeObjectKey(undefined, originalName.replace(/\.[^.]+$/, ''))
      : fallbackName
        ? sanitizeObjectKey(undefined, fallbackName)
        : randomUUID();
    const key = `${prefix}/${baseName}.${ext}`;
    const bucket = this.storage.bucket(bucketName);
    const file = bucket.file(key);
    // For uniform bucket-level access buckets, setting ACLs/public will fail.
    // Always write privately and rely on signed URLs or bucket IAM.
    await file.save(buffer, {
      contentType,
      gzip: false,
      public: false,
      predefinedAcl: undefined,
    });
    const url = await this.buildUrl(bucketName, key, file);
    return { url, key };
  }

  async signObject(bucketName: string, key: string, ttlSeconds?: number) {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const bucket = this.storage.bucket(bucketName);
    const file = bucket.file(key);
    const expires =
      Date.now() + 1000 * (ttlSeconds ?? this.defaultSignedTtlSeconds);
    const [signedUrl] = await file.getSignedUrl({
      action: 'read',
      expires,
    });
    return { url: signedUrl, exp: expires };
  }

  async createSignedUploadUrl(
    bucketName: string,
    key: string,
    options: SignedUploadOptions,
  ) {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const expires = Date.now() + 1000 * options.ttlSeconds;
    const [signedUrl] = await this.storage
      .bucket(bucketName)
      .file(key)
      .getSignedUrl({
        action: 'write',
        contentType: options.contentType,
        expires,
      });
    return { url: signedUrl, exp: expires };
  }

  async createReadStream(
    bucketName: string,
    key: string,
    options: { rangeHeader?: string } = {},
  ): Promise<StorageReadStreamResult> {
    if (!this.storage) {
      throw new ServiceUnavailableException('Storage not configured');
    }
    const cleanedKey = sanitizeObjectKey(bucketName, key) ?? key;
    if (!cleanedKey?.trim()) {
      throw new BadRequestException('storage object key is required');
    }

    const file = this.storage.bucket(bucketName).file(cleanedKey);
    const [metadata] = await file.getMetadata();
    const size =
      typeof metadata.size === 'number'
        ? metadata.size
        : typeof metadata.size === 'string' && /^\d+$/.test(metadata.size)
          ? Number(metadata.size)
          : Number.NaN;
    const totalSize = Number.isSafeInteger(size) && size >= 0 ? size : undefined;
    const range = this.parseRangeHeader(options.rangeHeader, totalSize);
    const generation = metadata.generation === undefined ? undefined : String(metadata.generation);
    const pinnedFile = generation ? this.storage.bucket(bucketName).file(cleanedKey, { generation }) : file;
    const stream = range
      ? pinnedFile.createReadStream({ start: range.start, end: range.end })
      : pinnedFile.createReadStream();
    const contentLength = range ? range.end - range.start + 1 : totalSize;
    const headers: Record<string, string> = {
      'accept-ranges': 'bytes',
    };
    if (range && totalSize !== undefined) {
      headers['content-range'] =
        `bytes ${range.start}-${range.end}/${totalSize}`;
    }

    return {
      stream,
      contentType:
        typeof metadata.contentType === 'string'
          ? metadata.contentType
          : undefined,
      contentLength,
      statusCode: range ? 206 : 200,
      headers,
    };
  }

  async createForensicsEvidenceUploadUrl(grant: ForensicsEvidenceUploadGrant) {
    if (grant.expiresAt <= Date.now()) throw new ConflictException('Forensics upload grant expired');
    if (grant.storedObject) {
      const { adapter, object } = this.forensicsStoredObject(grant);
      if (adapter instanceof S3RecordingObjectStorage) {
        await adapter.assertEvidenceRetention(object, grant.retentionDays, grant.tenantId);
        const signed = await adapter.signedCreateOnlyUpload(object, { contentType: grant.request.contentType, byteLength: grant.request.byteLength, md5Base64: grant.request.md5, expiresAt: grant.expiresAt });
        return { uploadUrl: signed.url, method: signed.method, headers: signed.headers, expiresAt: grant.expiresAt };
      }
      if (grant.storedObject.provider !== 'gcs' || object.bucketName !== grant.bucket) throw new ServiceUnavailableException('Forensics provider direct upload unsupported');
    }
    if (!this.storage) throw new ServiceUnavailableException('Storage not configured');
    await this.assertForensicsEvidenceRetention(grant);
    const headers = { 'Content-Type': grant.request.contentType, 'Content-MD5': grant.request.md5,
      'Content-Length': String(grant.request.byteLength), 'x-goog-if-generation-match': '0' };
    const [url] = await this.storage.bucket(grant.bucket).file(grant.objectKey).getSignedUrl({
      version: 'v4', action: 'write', expires: grant.expiresAt,
      contentType: grant.request.contentType, contentMd5: grant.request.md5,
      extensionHeaders: { 'Content-Length': headers['Content-Length'], 'x-goog-if-generation-match': '0' },
    });
    return { uploadUrl: url, method: 'PUT' as const, headers, expiresAt: grant.expiresAt };
  }

  private forensicsNativeObject(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, bindingHash: string) {
    if (reference.owner !== 'forensics' || reference.tenantId !== grant.tenantId || reference.cameraId !== grant.cameraId || !reference.cameraId || reference.objectKey !== grant.objectKey ||
        !grant.objectKey.startsWith(`tenants/${grant.tenantId}/forensics/uploads/${grant.request.searchId}/${grant.request.taskId}/${grant.request.resultId}/`) || !/^sha256:[a-f0-9]{64}$/.test(bindingHash) || grant.nativeInit?.bindingHash !== bindingHash) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (grant.storedObject) {
      const keys = ['provider', 'bindingId', 'bindingRevision', 'tenantId', 'cameraId', 'objectKey', 'owner'] as const;
      if (keys.some(key => grant.storedObject![key] !== reference[key]) || grant.storedObject.version && grant.storedObject.version !== reference.version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    } else if ((reference.provider ?? 'gcs') !== 'gcs' || reference.bindingId || reference.bindingRevision || reference.bucketName !== grant.bucket) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const resolved = this.objects.resolve(reference);
    if (resolved.object.bucketName !== grant.bucket) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    return resolved;
  }

  private forensicsNativeInput(grant: ForensicsEvidenceUploadGrant, bindingHash: string, signal?: AbortSignal) {
    return { expectedContentType: grant.request.contentType, expectedSizeBytes: grant.request.byteLength, md5Base64: grant.request.md5, expiresAt: grant.expiresAt, bindingHash, signal };
  }

  private photoNativeObject(grant: ForensicsPhotoNativeGrant, reference: StoredRecordingObject) {
    const { request, authority, bindingHash } = grant;
    if (reference.owner !== 'forensics' || reference.tenantId !== request.tenantId || reference.cameraId !== request.cameraId ||
        reference.objectKey !== authority.objectKey || reference.bindingId !== authority.storageBindingId ||
        reference.bindingRevision !== authority.storageBindingRevision || reference.version ||
        !authority.objectKey.startsWith(`tenants/${request.tenantId}/forensics/uploads/subjects/${request.subjectRef}/`) ||
        !/^sha256:[a-f0-9]{64}$/.test(bindingHash)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const resolved = this.objects.resolve(reference);
    if (resolved.object.bucketName !== authority.bucket) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    return resolved;
  }

  private photoNativeInput(grant: ForensicsPhotoNativeGrant, signal?: AbortSignal) {
    return { expectedContentType: grant.request.content.contentType, expectedSizeBytes: grant.request.content.byteLength,
      md5Base64: grant.request.content.md5, expiresAt: grant.authority.uploadExpiresAt, bindingHash: grant.bindingHash, signal };
  }

  private async photoNativePolicy(grant: ForensicsPhotoNativeGrant, reference: StoredRecordingObject, signal: AbortSignal) {
    const { adapter, object } = this.photoNativeObject(grant, reference);
    await withinNativeUploadDeadline(signal, async () => {
      if (adapter instanceof S3RecordingObjectStorage) await adapter.assertEvidenceRetention(object, grant.authority.retentionDays, grant.request.tenantId);
      else if (adapter instanceof GcsRecordingObjectStorage) await this.assertForensicsRetention(grant.authority.bucket,
        `tenants/${grant.request.tenantId}/forensics/uploads/`, grant.authority.retentionDays);
      else throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    });
    return { adapter, object };
  }

  async createForensicsPhotoNativeSession(grant: ForensicsPhotoNativeGrant, reference: StoredRecordingObject) {
    if (grant.state !== 'initializing') throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
    const signal = nativeUploadDeadline(this.photoNativeInput(grant));
    const { adapter, object } = await this.photoNativePolicy(grant, reference, signal);
    if (!adapter.createNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.createNativeUploadSession(object, this.photoNativeInput(grant, signal));
  }

  async finishForensicsPhotoNativeSession(grant: ForensicsPhotoNativeGrant, reference: StoredRecordingObject, reconcile: boolean) {
    if (!(grant.state === 'completing' || (grant.state === 'reconciling' && grant.reconciliationKind === 'completion' && reconcile)) || !grant.session)
      throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
    const signal = nativeUploadDeadline(this.photoNativeInput(grant));
    const { adapter, object } = await this.photoNativePolicy(grant, reference, signal);
    const finish = reconcile ? adapter.reconcileNativeUploadSession : adapter.completeNativeUploadSession;
    if (!finish) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const completion = await finish.call(adapter, object, grant.session, this.photoNativeInput(grant, signal));
    try {
      if (adapter instanceof S3RecordingObjectStorage) await withinNativeUploadDeadline(signal, () => adapter.inspectNativeEvidenceRetention({ ...object, version: completion.version }, grant.authority.retentionDays, completion.timeCreated, signal));
      const opened = await withinNativeUploadDeadline(signal, () => this.openStoredObjectRead({ ...reference, version: completion.version },
        { expectedContentType: completion.contentType, expectedSizeBytes: completion.sizeBytes, rangeHeader: `bytes=0-${Math.min(15, completion.sizeBytes - 1)}`, signal }));
      const chunks: Buffer[] = []; let bytes = 0;
      try { await withinNativeUploadDeadline(signal, async () => { for await (const chunk of opened.stream) {
        bytes += chunk.length; if (bytes > 16) throw new Error('sample limit'); chunks.push(Buffer.from(chunk));
      } }); } finally { opened.stream.destroy(); }
      if (!matchesEvidenceType(Buffer.concat(chunks), completion.contentType)) throw new Error('format mismatch');
      return completion;
    } catch { throw new ForensicsNativeUploadVerificationError(completion); }
  }

  async abortForensicsPhotoNativeSession(grant: ForensicsPhotoNativeGrant, reference: StoredRecordingObject) {
    if (grant.state !== 'reconciling' || grant.reconciliationKind !== 'abort' || !grant.session)
      throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
    const { adapter, object } = this.photoNativeObject(grant, reference);
    if (!adapter.abortNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const signal = nativeUploadDeadline(this.photoNativeInput(grant));
    return adapter.abortNativeUploadSession(object, grant.session, this.photoNativeInput(grant, signal));
  }

  async removeForensicsPhotoObject(grant: ForensicsPhotoNativeGrant, reference: StoredRecordingObject, authorizeBeforeDelete: () => Promise<void>) {
    if (grant.state !== 'reconciling' || !grant.session) throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
    const { adapter, object } = this.photoNativeObject(grant, reference);
    const provider = grant.session.protocol === 'gcs-resumable-v1' ? 'gcs' : 's3';
    assertNativeUploadSession(provider, object, grant.session, this.photoNativeInput(grant));
    if (!adapter.capabilities.manualDelete || !adapter.retention) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const receipt = grant.receipt;
    if (!receipt) {
      if (grant.abortReceipt?.outcome !== 'aborted' || grant.abortReceipt.nativeWriteSettled !== true ||
          grant.abortReceipt.bindingHash !== grant.bindingHash || grant.abortReceipt.sessionHash !== grant.session.sessionHash)
        throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
      try { await adapter.metadata(object); }
      catch (error) { if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') return 'missing' as const; throw error; }
      throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    }
    if (receipt.bindingHash !== grant.bindingHash || receipt.sessionHash !== grant.session.sessionHash ||
        receipt.protocol !== grant.session.protocol || receipt.sizeBytes !== grant.request.content.byteLength ||
        receipt.contentType !== grant.request.content.contentType || receipt.md5Base64 !== grant.request.content.md5)
      throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const pinned = { ...object, version: receipt.version };
    const head = async (allowOwned: boolean) => {
      try {
        const metadata = await adapter.metadata(object);
        if (allowOwned && metadata.version === receipt.version && metadata.sizeBytes === receipt.sizeBytes && metadata.contentType === receipt.contentType) return;
      } catch (error) { if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') return; throw error; }
      throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    };
    try {
      try {
        const metadata = await adapter.metadata(pinned);
        if (metadata.version !== receipt.version || metadata.sizeBytes !== receipt.sizeBytes || metadata.contentType !== receipt.contentType)
          throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
      } catch (error) {
        if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') { await head(false); return 'missing' as const; }
        throw error;
      }
      await head(true);
      const retention = await adapter.retention(pinned);
      if (retention.state !== 'clear') throw new RecordingStorageError('STORAGE_RETENTION_UNKNOWN');
      await authorizeBeforeDelete();
      await adapter.delete(pinned, receipt.version);
      try { await adapter.metadata(pinned); }
      catch (error) { if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') { await head(false); return 'removed' as const; } throw error; }
      throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
    } catch (error) { if (error instanceof RecordingStorageError) throw error; throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
  }

  private async forensicsNativePolicy(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, bindingHash: string, signal: AbortSignal) {
    const { adapter, object } = this.forensicsNativeObject(grant, reference, bindingHash);
    await withinNativeUploadDeadline(signal, async () => {
      if (adapter instanceof S3RecordingObjectStorage) await adapter.assertEvidenceRetention(object, grant.retentionDays, grant.tenantId);
      else if ((reference.provider ?? 'gcs') === 'gcs') await this.assertForensicsEvidenceRetention(grant);
      else throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    });
    return { adapter, object };
  }

  async createForensicsNativeUploadSession(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, bindingHash: string) {
    if (grant.nativeInit?.state !== 'reserved') throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
    const signal = nativeUploadDeadline(this.forensicsNativeInput(grant, bindingHash));
    const { adapter, object } = await this.forensicsNativePolicy(grant, reference, bindingHash, signal);
    if (!adapter.createNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.createNativeUploadSession(object, this.forensicsNativeInput(grant, bindingHash, signal));
  }

  private async verifyForensicsNativeCompletion(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, bindingHash: string, completion: NativeUploadCompletion, signal: AbortSignal) {
    try {
      const { adapter, object } = await this.forensicsNativePolicy(grant, reference, bindingHash, signal);
      if (adapter instanceof S3RecordingObjectStorage) await withinNativeUploadDeadline(signal, () => adapter.inspectNativeEvidenceRetention({ ...object, version: completion.version }, grant.retentionDays, completion.timeCreated, signal));
      const opened = await withinNativeUploadDeadline(signal, () => this.objects.openRead({ ...reference, version: completion.version }, { expectedContentType: completion.contentType, expectedSizeBytes: completion.sizeBytes, rangeHeader: `bytes=0-${Math.min(15, completion.sizeBytes - 1)}`, signal }));
      const chunks: Buffer[] = []; let bytes = 0;
      try {
        await withinNativeUploadDeadline(signal, async () => {
          for await (const chunk of opened.stream) { bytes += chunk.length; if (bytes > 16) throw new Error('sample limit'); chunks.push(Buffer.from(chunk)); }
        });
      } finally { opened.stream.destroy(); }
      if (!matchesEvidenceType(Buffer.concat(chunks), completion.contentType)) throw new Error('format mismatch');
      return completion;
    } catch { throw new ForensicsNativeUploadVerificationError(completion); }
  }

  async completeForensicsNativeUploadSession(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, session: NativeUploadSession, bindingHash: string) {
    if (grant.nativeInit?.state !== 'completing') throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
    const { adapter, object } = this.forensicsNativeObject(grant, reference, bindingHash);
    if (!adapter.completeNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const signal = nativeUploadDeadline(this.forensicsNativeInput(grant, bindingHash));
    const completion = await adapter.completeNativeUploadSession(object, session, this.forensicsNativeInput(grant, bindingHash, signal));
    return this.verifyForensicsNativeCompletion(grant, reference, bindingHash, completion, signal);
  }

  async reconcileForensicsNativeUploadSession(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, session: NativeUploadSession, bindingHash: string) {
    const { adapter, object } = this.forensicsNativeObject(grant, reference, bindingHash);
    if (!adapter.reconcileNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const signal = nativeUploadDeadline(this.forensicsNativeInput(grant, bindingHash));
    const completion = await adapter.reconcileNativeUploadSession(object, session, this.forensicsNativeInput(grant, bindingHash, signal));
    return this.verifyForensicsNativeCompletion(grant, reference, bindingHash, completion, signal);
  }

  async abortForensicsNativeUploadSession(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, session: NativeUploadSession, bindingHash: string) {
    if (grant.nativeInit?.state !== 'aborting') throw new RecordingStorageError('STORAGE_NATIVE_UPLOAD_PENDING');
    const { adapter, object } = this.forensicsNativeObject(grant, reference, bindingHash);
    if (!adapter.abortNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    // Cleanup receives exact native facts even if retention/format approval failed.
    // This method never approves callback display and never equates abort with absence.
    return adapter.abortNativeUploadSession(object, session, this.forensicsNativeInput(grant, bindingHash));
  }

  async removeForensicsEvidence(grant: ForensicsEvidenceUploadGrant, reference: StoredRecordingObject, authorizeBeforeDelete?: () => Promise<void>): Promise<'removed' | 'missing'> {
    const receipt = grant.nativeCompletion, session = grant.nativeSession, bindingHash = grant.nativeInit?.bindingHash;
    const aborted = grant.nativeAbort;
    if (!receipt && session && bindingHash && !reference.version && grant.nativeInit?.state === 'aborted' && aborted?.nativeWriteSettled === true && aborted.outcome === 'aborted' && aborted.protocol === 's3-multipart-single-v1' && aborted.bindingHash === bindingHash && aborted.sessionHash === session.sessionHash) {
      const { adapter, object } = this.forensicsNativeObject(grant, reference, bindingHash);
      if (reference.provider !== 's3') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
      assertNativeUploadSession('s3', object, session, this.forensicsNativeInput(grant, bindingHash));
      try { await adapter.metadata(object); }
      catch (error) { if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') return 'missing'; throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
      throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    }
    if (!receipt || !session || !bindingHash || receipt.nativeWriteSettled !== true || !reference.version || receipt.version !== reference.version || receipt.bindingHash !== bindingHash || receipt.sessionHash !== session.sessionHash || receipt.protocol !== session.protocol ||
        receipt.sizeBytes !== grant.request.byteLength || receipt.contentType !== grant.request.contentType || receipt.md5Base64 !== grant.request.md5) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const { adapter, object } = this.forensicsNativeObject(grant, reference, bindingHash);
    const provider = reference.provider ?? 'gcs';
    if (provider !== 'gcs' && provider !== 's3') throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    assertNativeUploadSession(provider, object, session, this.forensicsNativeInput(grant, bindingHash));
    if (!adapter.capabilities.manualDelete || !adapter.retention) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const currentObject = { ...object }; delete currentObject.version;
    // A historical version's absence says nothing about a replacement at this key.
    // Never delete that replacement or acknowledge terminal cleanup while it exists.
    const assertCurrentHead = async (allowOwnedVersion: boolean) => {
      let metadata;
      try { metadata = await adapter.metadata(currentObject); }
      catch (error) {
        if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') return;
        throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
      }
      if (allowOwnedVersion && metadata.version === reference.version && metadata.sizeBytes === receipt.sizeBytes && metadata.contentType === receipt.contentType) return;
      throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    };
    try {
      try {
        const metadata = await adapter.metadata(object);
        if (metadata.version !== reference.version || metadata.sizeBytes !== receipt.sizeBytes || metadata.contentType !== receipt.contentType) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
      } catch (error) {
        if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') { await assertCurrentHead(false); return 'missing'; }
        throw error;
      }
      await assertCurrentHead(true);
      const retention = await adapter.retention(object);
      if (retention.state === 'held') throw new RecordingStorageError('STORAGE_OBJECT_HELD');
      if (retention.state !== 'clear') throw new RecordingStorageError('STORAGE_RETENTION_UNKNOWN');
      // Read-only provider checks can outlive the caller's lifecycle proof.
      // Refresh that owner authorization at the irreversible native boundary.
      await authorizeBeforeDelete?.();
      await adapter.delete(object, reference.version);
      try { await adapter.metadata(object); }
      catch (error) {
        if ((error as { code?: string })?.code === 'STORAGE_OBJECT_MISSING') { await assertCurrentHead(false); return 'removed'; }
        throw error;
      }
      throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
    } catch (error) { if (error instanceof RecordingStorageError) throw error; throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
  }

  async inspectForensicsEvidenceObject(grant: ForensicsEvidenceUploadGrant): Promise<ForensicsEvidenceObjectMetadata> {
    if (grant.storedObject) {
      const { adapter, object } = this.forensicsStoredObject(grant);
      if (adapter instanceof S3RecordingObjectStorage) {
        await adapter.assertEvidenceRetention(object, grant.retentionDays, grant.tenantId);
        const metadata = await adapter.inspectEvidence(object);
        if (Date.parse(metadata.retainUntil) < Date.parse(metadata.timeCreated) + grant.retentionDays * 86400000 || metadata.byteLength !== grant.request.byteLength || metadata.md5 !== grant.request.md5 || metadata.contentType !== grant.request.contentType) throw new ConflictException('Forensics evidence object does not match its retention-bound reservation');
        const stream = await adapter.read({ ...object, version: metadata.objectVersion }, { start: 0, end: Math.min(15, metadata.byteLength - 1), sizeBytes: metadata.byteLength, version: metadata.objectVersion });
        const chunks: Buffer[] = []; let bytes = 0;
        try { for await (const chunk of stream) { bytes += chunk.length; if (bytes > 16) throw new Error('sample exceeded bound'); chunks.push(Buffer.from(chunk)); } } finally { stream.destroy(); }
        if (!matchesEvidenceType(Buffer.concat(chunks), metadata.contentType)) throw new ConflictException('Forensics evidence bytes do not match declared content type');
        const { retainUntil: _retainUntil, ...verified } = metadata;
        return verified;
      }
      if (grant.storedObject.provider !== 'gcs' || object.bucketName !== grant.bucket) throw new ServiceUnavailableException('Forensics provider verification unsupported');
    }
    if (!this.storage) throw new ServiceUnavailableException('Storage not configured');
    await this.assertForensicsEvidenceRetention(grant);
    let metadata;
    try {
      [metadata] = await this.storage.bucket(grant.bucket).file(grant.objectKey).getMetadata();
    } catch (error) {
      if (String((error as { code?: unknown })?.code) === '404') throw new NotFoundException('Forensics evidence upload is incomplete');
      throw new ServiceUnavailableException('Forensics evidence storage verification unavailable');
    }
    const byteLength = Number(metadata.size);
    if (!Number.isSafeInteger(byteLength) || byteLength <= 0 || !metadata.contentType || !metadata.md5Hash || !metadata.generation ||
        !metadata.timeCreated || !Number.isFinite(Date.parse(metadata.timeCreated)))
      throw new ConflictException('Forensics evidence object metadata is incomplete');
    let sample: Buffer;
    try {
      [sample] = await this.storage.bucket(grant.bucket).file(grant.objectKey, { generation: String(metadata.generation) }).download({ start: 0, end: 15, validation: false });
    } catch { throw new ServiceUnavailableException('Forensics evidence format verification unavailable'); }
    const header = sample.toString('hex');
    const validType = metadata.contentType === 'image/jpeg' ? header.startsWith('ffd8ff') :
      metadata.contentType === 'image/png' ? header.startsWith('89504e470d0a1a0a') :
      metadata.contentType === 'image/webp' ? sample.toString('ascii', 0, 4) === 'RIFF' && sample.toString('ascii', 8, 12) === 'WEBP' :
      metadata.contentType === 'video/mp4' && sample.toString('ascii', 4, 8) === 'ftyp';
    if (!validType) throw new ConflictException('Forensics evidence bytes do not match declared content type');
    return { byteLength, contentType: metadata.contentType, md5: metadata.md5Hash, generation: String(metadata.generation),
      timeCreated: metadata.timeCreated, temporaryHold: metadata.temporaryHold ?? undefined, eventBasedHold: metadata.eventBasedHold ?? undefined };
  }

  private async assertForensicsEvidenceRetention(grant: ForensicsEvidenceUploadGrant) {
    return this.assertForensicsRetention(grant.bucket, `tenants/${grant.tenantId}/forensics/uploads/`, grant.retentionDays);
  }

  private async assertForensicsRetention(bucket: string, prefix: string, retentionDays: number) {
    if (!this.storage) throw new ServiceUnavailableException('Storage not configured');
    let metadata;
    try { [metadata] = await this.storage.bucket(bucket).getMetadata(); }
    catch { throw new ServiceUnavailableException('Forensics evidence retention enforcement cannot be verified'); }
    const enforced = metadata.lifecycle?.rule?.some((rule) => {
      const condition = rule.condition;
      return rule.action?.type === 'Delete' && condition && condition.age === retentionDays &&
        condition.isLive === undefined && condition.matchesPrefix?.includes(prefix) &&
        Object.keys(condition).every((key) => ['age', 'matchesPrefix'].includes(key));
    });
    const minimum = Number(metadata.retentionPolicy?.retentionPeriod ?? 0);
    if (!enforced || minimum > retentionDays * 86400)
      throw new ServiceUnavailableException('Forensics evidence bucket does not enforce the bound tenant retention policy');
  }

  private forensicsStoredObject(grant: ForensicsEvidenceUploadGrant) {
    const reference = grant.storedObject;
    if (!reference || reference.owner !== 'forensics' || reference.tenantId !== grant.tenantId || reference.objectKey !== grant.objectKey || !reference.objectKey.startsWith(`tenants/${grant.tenantId}/forensics/uploads/${grant.request.searchId}/${grant.request.taskId}/${grant.request.resultId}/`)) throw new ConflictException('Forensics storage binding invalid');
    const resolved = this.objects.resolve(reference);
    if ((reference.provider === 'gcs' || reference.provider === 's3' || reference.provider === 'b2') && resolved.object.bucketName !== grant.bucket) throw new ConflictException('Forensics bucket policy binding changed');
    return resolved;
  }

  private inferExt(contentType: string) {
    if (contentType.includes('pdf')) return 'pdf';
    if (contentType.includes('jpeg')) return 'jpg';
    if (contentType.includes('png')) return 'png';
    if (contentType.includes('webp')) return 'webp';
    return 'bin';
  }

  private parseRangeHeader(rangeHeader?: string, totalSize?: number) {
    const trimmed = rangeHeader?.trim();
    if (!trimmed) {
      return undefined;
    }
    const match = trimmed.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      throw new BadRequestException('invalid media Range header');
    }

    const startText = match[1];
    const endText = match[2];
    if (!startText && !endText) {
      throw new BadRequestException('invalid media Range header');
    }

    if (!startText) {
      if (totalSize === undefined) {
        throw new BadRequestException(
          'suffix media Range requires known object size',
        );
      }
      const suffixLength = Number.parseInt(endText, 10);
      if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
        throw new BadRequestException('invalid media Range header');
      }
      if (totalSize === 0) throw new MediaRangeNotSatisfiableException(totalSize);
      return {
        start: Math.max(totalSize - suffixLength, 0),
        end: Math.max(totalSize - 1, 0),
      };
    }

    const start = Number.parseInt(startText, 10);
    const end = endText
      ? Number.parseInt(endText, 10)
        : totalSize !== undefined
        ? totalSize - 1
        : start;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      (Boolean(endText) && end < start)
    ) {
      throw new BadRequestException('invalid media Range header');
    }
    if (totalSize !== undefined && start >= totalSize) {
      throw new MediaRangeNotSatisfiableException(totalSize);
    }
    return {
      start,
      end: totalSize === undefined ? end : Math.min(end, totalSize - 1),
    };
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

  private async buildUrl(
    bucket: string,
    key: string,
    file: Pick<File, 'getSignedUrl'>,
  ) {
    const cleanedKey = key.replace(/^\/+/, '');
    const publicUrl = this.buildPublicUrl(bucket, cleanedKey);
    if (publicUrl) {
      return publicUrl;
    }

    const expires = Date.now() + this.defaultSignedTtlSeconds * 1000;
    const [signedUrl] = await file.getSignedUrl({
      action: 'read',
      expires,
    });
    return signedUrl;
  }
}
