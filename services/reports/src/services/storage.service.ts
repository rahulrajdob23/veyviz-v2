import { Injectable, Logger } from '@nestjs/common';
import { Storage, StorageOptions } from '@google-cloud/storage';
import type { File } from '@google-cloud/storage';
import { randomUUID, createHash } from 'node:crypto';
import { reportArtifactSchema, type ReportArtifact } from './report-artifact';
import { sanitizeObjectKey } from '../utils/storage';
import { clamAvConfigFromEnv, scanBufferWithClamAv, validateUploadDataUrl } from './upload-security';

type UploadResult = { url: string; key: string };
type TenantScopedObjectKeyInput = {
  prefix: string;
  tenantId: string;
  ext: string;
  originalName?: string;
  fallbackName?: string;
  objectId?: string;
};

const sanitizeSegment = (value: string | undefined, fallback: string) => {
  const normalized = sanitizeObjectKey(undefined, value ?? '')
    ?.replace(/[\\/]+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .toLowerCase();
  return normalized || fallback;
};

const sanitizePrefix = (prefix: string) => {
  const normalized = (sanitizeObjectKey(undefined, prefix) ?? prefix)
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => sanitizeSegment(segment, ''))
    .filter(Boolean)
    .join('/');
  return normalized || 'objects';
};

const sanitizeExt = (ext: string) => {
  const normalized = ext.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return normalized || 'bin';
};

export const buildTenantScopedObjectKey = ({
  prefix,
  tenantId,
  ext,
  originalName,
  fallbackName,
  objectId,
}: TenantScopedObjectKeyInput) => {
  const cleanedPrefix = sanitizePrefix(prefix);
  const baseName = sanitizeSegment(
    originalName ? originalName.replace(/\.[^.]+$/, '') : fallbackName,
    'object',
  );
  const idSegment = sanitizeSegment(objectId ?? randomUUID(), 'id');
  return `${cleanedPrefix}/${sanitizeSegment(tenantId, 'tenant')}/${baseName}-${idSegment}.${sanitizeExt(ext)}`;
};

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
      this.logger.warn(
        'GCS_PROJECT_ID not set; falling back to default credentials',
      );
    }

    if (!hasADC && !projectId) {
      this.storage = null;
      this.logger.warn(
        'Google Cloud Storage credentials/ADC not configured; storage disabled.',
      );
    } else {
      this.storage = new Storage(opts);
      this.logger.log('Google Cloud Storage client initialized');
    }

    this.publicBaseUrl = process.env.GCS_PUBLIC_BASE_URL;
    this.publicRead = /^true$/i.test(process.env.GCS_PUBLIC_READ ?? '');
    const ttlSource =
      process.env.GCS_SIGNED_URL_TTL_SEC ??
      process.env.SIGNED_URL_TTL_SECONDS ??
      '3600';
    this.defaultSignedTtlSeconds = Number(ttlSource);
  }

  isEnabled() {
    return Boolean(this.storage);
  }

  async inspectReportArtifact(bucket: string, objectKey: string, binding: (version:string)=>string,
    committed?: ReportArtifact): Promise<{artifact:ReportArtifact;buffer:Buffer}|null> {
    if (!this.storage) throw new Error('Storage not configured');
    const file = this.storage.bucket(bucket).file(objectKey,committed ? {generation:committed.generation} : undefined);
    let metadata;
    try { [metadata] = await file.getMetadata(); }
    catch (error) {
      if ((error as {code?:number}).code === 404 && !committed) return null;
      throw error;
    }
    const custom = metadata.metadata ?? {};
    const artifact = reportArtifactSchema.parse({bucket,objectKey,generation:metadata.generation,
      sha256:custom.reportSha256,sizeBytes:Number(metadata.size),contentType:metadata.contentType,
      filename:custom.reportFilename,createdAt:metadata.timeCreated,reportBinding:custom.reportBinding,
      rendererVersion:custom.reportRendererVersion});
    if (artifact.reportBinding !== binding(artifact.rendererVersion) ||
      (committed && JSON.stringify(artifact) !== JSON.stringify(reportArtifactSchema.parse(committed))))
      throw new Error('Stored report artifact identity mismatch');
    // Bind every read to the verified generation; metadata digest alone is not byte proof.
    const versioned = this.storage.bucket(bucket).file(objectKey,{generation:artifact.generation});
    const [buffer] = await versioned.download();
    if (buffer.length !== artifact.sizeBytes || createHash('sha256').update(buffer).digest('hex') !== artifact.sha256)
      throw new Error('Stored report artifact bytes do not match its receipt');
    return {artifact,buffer};
  }

  async createReportArtifact(input: {bucket:string;objectKey:string;buffer:Buffer;filename:string;
    rendererVersion:string;binding:(version:string)=>string}) {
    if (!this.storage) throw new Error('Storage not configured');
    validateUploadDataUrl(`data:application/pdf;base64,${input.buffer.toString('base64')}`,input.filename,{allowedTypes:['application/pdf']});
    await scanBufferWithClamAv(input.buffer,input.filename,clamAvConfigFromEnv(process.env));
    const sha256 = createHash('sha256').update(input.buffer).digest('hex');
    try {
      await this.storage.bucket(input.bucket).file(input.objectKey).save(input.buffer,{
        contentType:'application/pdf',gzip:false,public:false,predefinedAcl:undefined,
        preconditionOpts:{ifGenerationMatch:0},metadata:{metadata:{
          reportBinding:input.binding(input.rendererVersion),reportRendererVersion:input.rendererVersion,
          reportSha256:sha256,reportFilename:input.filename,
        }},
      });
    } catch (error) {
      if ((error as {code?:number}).code !== 412) throw error;
    }
    const stored = await this.inspectReportArtifact(input.bucket,input.objectKey,input.binding);
    if (!stored) throw new Error('Report artifact was not readable after conditional creation');
    return stored;
  }

  async signReportArtifact(artifact: ReportArtifact) {
    if (!this.storage) throw new Error('Storage not configured');
    const file = this.storage.bucket(artifact.bucket).file(artifact.objectKey,{generation:artifact.generation});
    const [url] = await file.getSignedUrl({action:'read',expires:Date.now()+1000*this.defaultSignedTtlSeconds,
      queryParams:{generation:artifact.generation}});
    return url;
  }

  async uploadDataUrl(
    bucketName: string,
    prefix: string,
    tenantId: string,
    dataUrl: string,
    originalName?: string,
    fallbackName?: string,
    objectId?: string,
  ): Promise<UploadResult> {
    if (!this.storage) {
      throw new Error('Storage not configured');
    }
    const validated = validateUploadDataUrl(dataUrl, originalName, {
      allowedTypes: ['application/pdf'],
    });
    await scanBufferWithClamAv(
      validated.buffer,
      originalName ?? fallbackName ?? 'report-upload',
      clamAvConfigFromEnv(process.env),
    );
    const key = buildTenantScopedObjectKey({
      prefix,
      tenantId,
      ext: validated.extension,
      originalName,
      fallbackName,
      objectId,
    });
    const bucket = this.storage.bucket(bucketName);
    const file = bucket.file(key);
    await file.save(validated.buffer, {
      contentType: validated.contentType,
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
        `Failed to delete gs://${bucketName}/${objectKey}: ${(error as Error).message}`,
      );
    }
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
      this.logger.warn(
        `Failed to verify gs://${bucketName}/${key}: ${(error as Error).message}`,
      );
      return false;
    }
  }
}
