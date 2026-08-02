import { Injectable, Logger } from '@nestjs/common';
import type { Storage, StorageOptions, File } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';
import { errorMessage } from '../observability/alerts-log-safety';
import { sanitizeObjectKey } from '../utils/storage';

type UploadResult = { url: string; key: string };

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
      return;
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
