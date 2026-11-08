import type { Readable } from 'node:stream';

export type RecordingStorageProvider = 'gcs' | 's3' | 'b2' | 'nas' | 'ssd';
export type RecordingStorageBinding = {
  id: string;
  revision: string;
  tenantId: string;
  cameraIds?: readonly string[];
} & (
  | { provider: 'gcs'; bucketName: string }
  | { provider: 's3' | 'b2'; bucketName: string; region: string; endpoint?: string; forcePathStyle?: boolean; accessKeyIdEnv?: string; secretAccessKeyEnv?: string; sessionTokenEnv?: string }
  | { provider: 'nas' | 'ssd'; rootPath: string; volumeId: string }
);

/** Only an authenticated owner may construct this from its persisted recording binding. */
export type StoredRecordingObject = {
  provider?: RecordingStorageProvider;
  bindingId?: string;
  bindingRevision?: string;
  tenantId: string;
  cameraId: string;
  objectKey: string;
  bucketName?: string;
  version?: string;
};

export type ObjectMetadata = {
  sizeBytes: number;
  contentType?: string;
  version?: string;
  immutableVersion: boolean;
  etag?: string;
};
export type ObjectRead = { start: number; end: number; sizeBytes?: number; version?: string; signal?: AbortSignal };
export type StorageObject = { bucketName?: string; objectKey: string; version?: string };

export interface RecordingObjectStorage {
  readonly capabilities: {
    read: true;
    immutableVersions: boolean;
    manualDelete: boolean;
    verifiedUpload: boolean;
    retentionHolds: boolean;
  };
  metadata(object: StorageObject): Promise<ObjectMetadata>;
  read(object: StorageObject, input: ObjectRead): Promise<Readable>;
  delete(object: StorageObject, version: string): Promise<void>;
}

export class RecordingStorageError extends Error {
  constructor(readonly code: 'STORAGE_BINDING_INVALID' | 'STORAGE_BINDING_UNAVAILABLE' | 'STORAGE_OBJECT_MISSING' | 'STORAGE_OBJECT_CHANGED' | 'STORAGE_CAPABILITY_UNSUPPORTED' | 'STORAGE_SOURCE_UNAVAILABLE') {
    super(code);
    this.name = 'RecordingStorageError';
  }
}

const segment = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value) && value !== '..';

/** Server configuration contains bindings, never credentials or request-selected filesystem paths. */
export function parseRecordingStorageBindings(raw?: string): RecordingStorageBinding[] {
  if (!raw) return [];
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new RecordingStorageError('STORAGE_BINDING_INVALID'); }
  if (!Array.isArray(input) || input.length > 1000) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  const seen = new Set<string>();
  return input.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const allowed = new Set(['id', 'revision', 'tenantId', 'cameraIds', 'provider', 'bucketName', 'rootPath', 'volumeId', 'region', 'endpoint', 'forcePathStyle', 'accessKeyIdEnv', 'secretAccessKeyEnv', 'sessionTokenEnv']);
    if (Object.keys(value).some(key => !allowed.has(key)) || !segment(value.id) || !segment(value.revision) || !segment(value.tenantId)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (value.cameraIds !== undefined && (!Array.isArray(value.cameraIds) || !value.cameraIds.length || value.cameraIds.some(camera => !segment(camera)) || new Set(value.cameraIds).size !== value.cameraIds.length)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const identity = `${value.id}\0${value.revision}`;
    if (seen.has(identity)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    seen.add(identity);
    if (value.provider === 'gcs') {
      if (typeof value.bucketName !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(value.bucketName) || ['rootPath', 'volumeId', 'region', 'endpoint', 'forcePathStyle', 'accessKeyIdEnv', 'secretAccessKeyEnv', 'sessionTokenEnv'].some(key => value[key] !== undefined)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    } else if (value.provider === 's3' || value.provider === 'b2') {
      if (typeof value.bucketName !== 'string' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value.bucketName) || typeof value.region !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value.region) || value.rootPath !== undefined || value.volumeId !== undefined || (value.forcePathStyle !== undefined && typeof value.forcePathStyle !== 'boolean')) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
      if (value.endpoint !== undefined) {
        let endpoint: URL;
        try { endpoint = new URL(value.endpoint); } catch { throw new RecordingStorageError('STORAGE_BINDING_INVALID'); }
        if (typeof value.endpoint !== 'string' || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !['', '/'].includes(endpoint.pathname) || (value.provider === 'b2' && (!endpoint.hostname.startsWith('s3.') || !endpoint.hostname.endsWith('.backblazeb2.com')))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
      } else if (value.provider === 'b2') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
      for (const key of ['accessKeyIdEnv', 'secretAccessKeyEnv', 'sessionTokenEnv']) if (value[key] !== undefined && (typeof value[key] !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(value[key]))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
      if (Boolean(value.accessKeyIdEnv) !== Boolean(value.secretAccessKeyEnv) || (value.sessionTokenEnv && !value.accessKeyIdEnv) || (value.provider === 'b2' && !value.accessKeyIdEnv)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    } else if (value.provider === 'nas' || value.provider === 'ssd') {
      if (typeof value.rootPath !== 'string' || !value.rootPath || !segment(value.volumeId) || ['bucketName', 'region', 'endpoint', 'forcePathStyle', 'accessKeyIdEnv', 'secretAccessKeyEnv', 'sessionTokenEnv'].some(key => value[key] !== undefined)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    } else throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    return value as RecordingStorageBinding;
  });
}

export function assertRecordingObjectScope(reference: StoredRecordingObject) {
  if (reference.version !== undefined && (typeof reference.version !== 'string' || !reference.version || reference.version.length > 2048 || /[\x00-\x1f\x7f]/.test(reference.version))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  if (!segment(reference.tenantId) || !segment(reference.cameraId) || typeof reference.objectKey !== 'string' || !reference.objectKey.startsWith(`tenants/${reference.tenantId}/`) || reference.objectKey.split('/').some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f\x7f]/.test(part))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
}

export function resolveRecordingStorageBinding(reference: StoredRecordingObject, bindings: readonly RecordingStorageBinding[]) {
  assertRecordingObjectScope(reference);
  if (reference.bindingId === undefined && reference.bindingRevision === undefined && (reference.provider === undefined || reference.provider === 'gcs')) {
    if (!reference.bucketName || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(reference.bucketName)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    // Missing provider means this object's historical GCS bucket, never a newly selected default.
    return { provider: 'gcs' as const, bucketName: reference.bucketName };
  }
  const binding = bindings.find(item => item.id === reference.bindingId && item.revision === reference.bindingRevision);
  if (!binding || binding.provider !== reference.provider || binding.tenantId !== reference.tenantId || (binding.cameraIds && !binding.cameraIds.includes(reference.cameraId)) || reference.bucketName !== undefined) throw new RecordingStorageError('STORAGE_BINDING_UNAVAILABLE');
  if (!reference.objectKey.startsWith(`tenants/${reference.tenantId}/recordings/${reference.cameraId}/`)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  return binding;
}
