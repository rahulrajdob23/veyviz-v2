import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Storage, StorageOptions, File } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { sanitizeObjectKey } from '../utils/storage';

type UploadResult = { url: string; key: string };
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
        : Number.parseInt(String(metadata.size ?? ''), 10);
    const totalSize = Number.isFinite(size) && size >= 0 ? size : undefined;
    const range = this.parseRangeHeader(options.rangeHeader, totalSize);
    const stream = range
      ? file.createReadStream({ start: range.start, end: range.end })
      : file.createReadStream();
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
      return {
        start: Math.max(totalSize - suffixLength, 0),
        end: Math.max(totalSize - 1, 0),
      };
    }

    const start = Number.parseInt(startText, 10);
    const end = endText
      ? Number.parseInt(endText, 10)
      : totalSize
        ? totalSize - 1
        : start;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end < start
    ) {
      throw new BadRequestException('invalid media Range header');
    }
    if (totalSize !== undefined && start >= totalSize) {
      throw new BadRequestException('media Range starts beyond object size');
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

  async deleteObject(bucketName: string, objectKey: string) {
    if (!this.storage) {
      return;
    }
    try {
      await this.storage
        .bucket(bucketName)
        .file(objectKey)
        .delete({ ignoreNotFound: true });
    } catch (error) {
      this.logger.warn(
        `Failed to delete gs://${bucketName}/${objectKey}: ${
          (error as Error).message
        }`,
      );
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

  private async objectExists(bucketName: string, key: string) {
    if (!this.storage) {
      return false;
    }
    try {
      const [exists] = await this.storage.bucket(bucketName).file(key).exists();
      return exists;
    } catch (error) {
      this.logger.warn(
        `Failed to verify gs://${bucketName}/${key}: ${
          (error as Error).message
        }`,
      );
      return false;
    }
  }
}
