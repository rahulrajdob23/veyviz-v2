import { Injectable, Logger } from '@nestjs/common';
import type { Storage, StorageOptions, File } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';
import { errorMessage } from '../observability/alerts-log-safety';
import { sanitizeObjectKey } from '../utils/storage';
import { StoredObjectClient } from '@veyviz/data-authority/dist/storage/stored-object-client';
import { RecordingStorageError, type StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import {
  encodeAlertThumbnail,
  MAX_THUMBNAIL_SOURCE_BYTES,
  thumbnailInputFormat,
} from './alert-thumbnail';

type UploadResult = { url: string; key: string };
type Thumbnail = { tenantId: string; jpeg: Buffer; expiry: NodeJS.Timeout };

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
  private readonly objects = new StoredObjectClient(() => this.storage, process.env.ALERTS_STORAGE_BINDINGS_JSON, true);
  private readonly snapshotThumbnails = new Map<string, Thumbnail>();
  private readonly thumbnailJobs = new Map<string, { tenantId: string; controller: AbortController }>();
  private pendingThumbnailLookups = 0;

  onModuleDestroy() {
    for (const key of this.snapshotThumbnails.keys()) this.evictSnapshotThumbnail(key);
    for (const job of this.thumbnailJobs.values()) job.controller.abort();
    this.objects.close();
  }

  prewarmAlertSnapshotThumbnail(reference: StoredRecordingObject, contentType: string, sizeBytes: number) {
    const format = thumbnailInputFormat(contentType);
    if (
      reference.owner !== 'alerts' || !reference.version || !format ||
      !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_THUMBNAIL_SOURCE_BYTES
    ) return;
    const key = this.snapshotThumbnailKey(reference);
    if (this.snapshotThumbnails.has(key) || this.thumbnailJobs.has(key) || this.thumbnailJobs.size >= 2) return;
    const controller = new AbortController();
    this.thumbnailJobs.set(key, { tenantId: reference.tenantId, controller });
    const deadline = setTimeout(() => controller.abort(), 6000);
    deadline.unref();
    void (async () => {
      const { stream, contentLength, statusCode } = await this.openStoredObjectRead(reference, {
        expectedContentType: contentType, expectedSizeBytes: sizeBytes, signal: controller.signal,
      });
      try {
        if (controller.signal.aborted || contentLength !== sizeBytes || statusCode !== 200) return;
        const jpeg = await encodeAlertThumbnail(stream, format);
        if (controller.signal.aborted || jpeg.length >= sizeBytes) return;
        if (this.snapshotThumbnails.size >= 64) {
          const oldest = this.snapshotThumbnails.keys().next().value;
          if (oldest !== undefined) this.evictSnapshotThumbnail(oldest);
        }
        const expiry = setTimeout(() => this.evictSnapshotThumbnail(key), 60000);
        expiry.unref();
        this.snapshotThumbnails.set(key, { tenantId: reference.tenantId, jpeg, expiry });
      } finally {
        stream.destroy();
      }
    })().catch(() => undefined).finally(() => {
      clearTimeout(deadline);
      this.thumbnailJobs.delete(key);
    });
  }

  async getAlertSnapshotThumbnail(reference: StoredRecordingObject, contentType: string, sizeBytes: number) {
    if (reference.owner !== 'alerts' || !reference.version) return;
    const key = this.snapshotThumbnailKey(reference);
    const cached = this.snapshotThumbnails.get(key);
    if (!cached) {
      this.prewarmAlertSnapshotThumbnail(reference, contentType, sizeBytes);
      return;
    }
    if (this.pendingThumbnailLookups >= 24) return;
    this.pendingThumbnailLookups += 1;
    const currentSource = (async () => {
      // The preview must follow the currently present source even if an older
      // immutable generation still exists in the storage provider.
      const current = await this.readStoredObjectMetadata({ ...reference, version: undefined });
      if (current.version !== reference.version || current.sizeBytes !== sizeBytes ||
          (current.contentType && current.contentType !== contentType)) {
        this.evictSnapshotThumbnail(key);
        return;
      }
      if (this.snapshotThumbnails.get(key) === cached) return cached.jpeg.toString('base64');
    })().catch(() => undefined).finally(() => { this.pendingThumbnailLookups -= 1; });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([currentSource, new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 750);
        timer.unref();
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  evictTenantSnapshotThumbnails(tenantId: string) {
    for (const [key, cached] of this.snapshotThumbnails) {
      if (cached.tenantId === tenantId) this.evictSnapshotThumbnail(key);
    }
    for (const job of this.thumbnailJobs.values()) {
      if (job.tenantId === tenantId) job.controller.abort();
    }
  }

  private evictSnapshotThumbnail(key: string) {
    clearTimeout(this.snapshotThumbnails.get(key)?.expiry);
    this.snapshotThumbnails.delete(key);
  }

  private snapshotThumbnailKey(reference: StoredRecordingObject) {
    return JSON.stringify([
      reference.tenantId, reference.cameraId, reference.provider,
      reference.bindingId, reference.bindingRevision, reference.bucketName,
      reference.objectKey, reference.version,
    ]);
  }

  openStoredObjectRead(reference: StoredRecordingObject, options: { expectedContentType?: string; expectedSizeBytes?: number; rangeHeader?: string; signal?: AbortSignal }) {
    if (reference.owner !== 'alerts') throw new Error('Alert storage owner binding required');
    return this.objects.openRead(reference, options);
  }

  async readStoredObjectMetadata(reference: StoredRecordingObject) {
    if (reference.owner !== 'alerts') throw new Error('Alert storage owner binding required');
    const { adapter, object } = this.objects.resolve(reference);
    return adapter.metadata(object);
  }

  async deleteStoredObject(reference: StoredRecordingObject) {
    if (reference.owner !== 'alerts' || !reference.version) throw new Error('Exact alert storage version required');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.capabilities.manualDelete) throw new Error('Alert provider manual deletion unsupported');
    await adapter.delete(object, reference.version);
  }

  resolveUploadObjectReference(input: { tenantId: string; cameraId: string; objectKey: string; bindingId?: string; bindingRevision?: string }) {
    return this.objects.resolveUploadReference({ ...input, owner: 'alerts' }, process.env.GCS_ALERTS_BUCKET?.trim());
  }

  async createStoredObjectUpload(reference: StoredRecordingObject, input: import('@veyviz/data-authority/dist/storage/object-storage').ObjectUploadReservation) {
    if (reference.owner !== 'alerts') throw new Error('Alert storage owner binding required');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.createUpload) throw new Error('Alert provider upload unsupported');
    return adapter.createUpload(object, input);
  }

  async inspectStoredObjectUpload(reference: StoredRecordingObject) {
    if (reference.owner !== 'alerts') throw new Error('Alert storage owner binding required');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.inspectUploadedObject) throw new Error('Alert provider upload verification unsupported');
    const metadata = await adapter.inspectUploadedObject(object);
    if (reference.version && metadata.version !== reference.version) throw new Error('Alert object version changed');
    return metadata;
  }

  async createNativeUploadSession(reference: StoredRecordingObject, input: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSessionInput) {
    if (reference.owner !== 'alerts') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.createNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.createNativeUploadSession(object, input);
  }

  async completeNativeUploadSession(reference: StoredRecordingObject, session: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSession, input: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSessionInput) {
    if (reference.owner !== 'alerts') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.completeNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.completeNativeUploadSession(object, session, input);
  }

  async reconcileNativeUploadSession(reference: StoredRecordingObject, session: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSession, input: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSessionInput) {
    if (reference.owner !== 'alerts') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.reconcileNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.reconcileNativeUploadSession(object, session, input);
  }

  async abortNativeUploadSession(reference: StoredRecordingObject, session: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSession, input: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSessionInput) {
    if (reference.owner !== 'alerts') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.abortNativeUploadSession) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return adapter.abortNativeUploadSession(object, session, input);
  }

  async createLegacyStoredObjectUpload(reference: StoredRecordingObject, input: { expectedContentType: string; expiresAt: number }) {
    if (reference.owner !== 'alerts' || reference.bindingId || reference.bindingRevision || reference.provider && reference.provider !== 'gcs' ||
        reference.version || !reference.bucketName || !this.storage || !['image/jpeg', 'image/png', 'image/webp', 'video/mp4'].includes(input.expectedContentType) ||
        !Number.isSafeInteger(input.expiresAt) || input.expiresAt <= Date.now() || input.expiresAt > Date.now() + 900000)
      throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const { adapter, object } = this.objects.resolve(reference);
    if (!adapter.capabilities.verifiedUpload || !object.bucketName) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    const [url] = await this.storage.bucket(object.bucketName).file(object.objectKey).getSignedUrl({ version: 'v4', action: 'write',
      expires: input.expiresAt, contentType: input.expectedContentType, queryParams: { ifGenerationMatch: '0' } });
    return { url, method: 'PUT' as const, headers: { 'Content-Type': input.expectedContentType }, exp: input.expiresAt };
  }

  async inspectStoredObjectRetention(reference: StoredRecordingObject) {
    if (reference.owner !== 'alerts') throw new Error('Alert storage owner binding required');
    const { adapter, object } = this.objects.resolve(reference);
    return adapter.retention ? adapter.retention(object) : { state: 'unknown' as const, reasonCode: 'provider_hold_inspection_unsupported' };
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
  // memory just to load, which the alerts pod was paying at boot even before it
  // was asked for a single still. It is loaded here, on first use, so the pod
  // starts faster and a deployment with storage switched off never pays it.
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
    const buffer = Buffer.from(match[2], 'base64');
    const ext = this.inferExt(contentType);
    const baseName = originalName
      ? sanitizeObjectKey(undefined, originalName.replace(/\.[^.]+$/, ''))
      : fallbackName
        ? sanitizeObjectKey(undefined, fallbackName)
        : randomUUID();
    const key = `${prefix}/${baseName}.${ext}`;
    const bucket = this.storage.bucket(bucketName);
    const file = bucket.file(key);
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
    options: { contentType: string; ttlSeconds: number },
  ) {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const expires = Date.now() + options.ttlSeconds * 1000;
    const [url] = await this.storage.bucket(bucketName).file(key).getSignedUrl({
      action: 'write',
      expires,
      contentType: options.contentType,
      version: 'v4',
    });
    return { url, exp: expires };
  }

  private inferExt(contentType: string) {
    if (contentType.includes('pdf')) return 'pdf';
    if (contentType.includes('jpeg')) return 'jpg';
    if (contentType.includes('png')) return 'png';
    if (contentType.includes('webp')) return 'webp';
    return 'bin';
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

  async deleteObject(bucketName: string, objectKey: string) {
    if (!this.storage) {
      throw new Error('Alert storage unavailable');
    }
    try {
      await this.storage
        .bucket(bucketName)
        .file(objectKey)
        .delete({ ignoreNotFound: true });
    } catch (error) {
      this.logger.warn(
        `Failed to delete gs://${bucketName}/${objectKey}: ${errorMessage(error)}`,
      );
      throw error;
    }
  }

  async resolveObjectKey(bucketName: string, rawKey?: string | null) {
    if (!rawKey) {
      return undefined;
    }
    const sanitized = sanitizeObjectKey(bucketName, rawKey) ?? rawKey;
    // isEnabled() rather than this.storage: this branch returns without touching
    // an object, so it must not be the thing that builds the client.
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

  async resolveReadableObjectKey(bucketName: string, rawKey?: string | null) {
    const resolved = await this.resolveObjectKey(bucketName, rawKey);
    if (!resolved) {
      return undefined;
    }
    if (await this.objectExists(bucketName, resolved)) {
      return resolved;
    }
    this.logger.warn(
      `Object is not readable or does not exist: gs://${bucketName}/${resolved}`,
    );
    return undefined;
  }

  private async objectExists(bucketName: string, key: string) {
    if (!this.storage) {
      return false;
    }
    try {
      const [exists] = await this.storage.bucket(bucketName).file(key).exists();
      return exists;
    } catch (error) {
      this.logger.warn(
        `Failed to verify gs://${bucketName}/${key}: ${errorMessage(error)}`,
      );
      return false;
    }
  }
}
