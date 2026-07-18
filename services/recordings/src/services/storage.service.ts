import { Injectable, Logger } from '@nestjs/common';
import { Storage, StorageOptions, type File, type FileMetadata } from '@google-cloud/storage';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { sanitizeObjectKey } from '../utils/storage';

type UploadResult = { url: string; key: string };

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
  private readonly storage: Storage | null;
  private readonly publicBaseUrl?: string;
  private readonly publicRead: boolean;
  private readonly defaultSignedTtlSeconds: number;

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
      this.storage = null;
      this.logger.warn('Google Cloud Storage credentials/ADC not configured; storage disabled.');
    } else {
      this.storage = new Storage(opts);
      this.logger.log('Google Cloud Storage client initialized');
    }

    this.publicBaseUrl = process.env.GCS_PUBLIC_BASE_URL;
    this.publicRead = /^true$/i.test(process.env.GCS_PUBLIC_READ ?? '');
    const ttlSource =
      process.env.GCS_SIGNED_URL_TTL_SEC ?? process.env.SIGNED_URL_TTL_SECONDS ?? '3600';
    this.defaultSignedTtlSeconds = Number(ttlSource);
  }

  isEnabled() {
    return Boolean(this.storage);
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
    file: { getSignedUrl: (options: { action: 'read'; expires: number }) => Promise<[string]> },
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
      return;
    }
    try {
      await this.storage.bucket(bucketName).file(objectKey).delete({ ignoreNotFound: true });
    } catch (error) {
      this.logger.warn(
        `Failed to delete gs://${bucketName}/${objectKey}: ${(error as Error).message}`,
      );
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

    const file = this.storage.bucket(input.bucketName).file(objectKey);
    let metadata: FileMetadata;
    try {
      [metadata] = await file.getMetadata();
    } catch (error) {
      if (this.errorCode(error) === '404') throw new PrivateObjectNotFoundError();
      throw error;
    }
    const sizeBytes = Number(metadata.size);
    if (
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      sizeBytes !== input.expectedSizeBytes ||
      metadata.contentType !== input.expectedContentType
    ) {
      throw new PrivateObjectNotFoundError();
    }

    const range = this.privateReadRange(input.rangeHeader, sizeBytes);
    const stream = file.createReadStream({ start: range.start, end: range.end });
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

  async hasObject(bucketName: string, objectKey: string) {
    return this.objectExists(bucketName, objectKey);
  }
  async resolveObjectKey(bucketName: string, rawKey?: string | null) {
    if (!rawKey) {
      return undefined;
    }
    const sanitized = sanitizeObjectKey(bucketName, rawKey) ?? rawKey;
    if (!this.storage || sanitized === rawKey) {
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
