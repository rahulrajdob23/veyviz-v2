import type { Readable } from 'node:stream';

export type RecordingStorageProvider = 'gcs' | 's3' | 'b2' | 'nas' | 'ssd';
export type RecordingStorageBinding = {
  id: string;
  revision: string;
  tenantId: string;
  cameraIds?: readonly string[];
  owner?: 'recordings' | 'alerts' | 'forensics' | 'lpr';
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
  owner?: 'recordings' | 'alerts' | 'forensics' | 'lpr';
  purpose?: 'recording-export';
  exportJobId?: string;
};

export type ObjectMetadata = {
  sizeBytes: number;
  contentType?: string;
  version?: string;
  immutableVersion: boolean;
  etag?: string;
  checksumSha256?: string;
};
export type ObjectRead = { start: number; end: number; sizeBytes?: number; version?: string; signal?: AbortSignal };
export type StorageObject = { bucketName?: string; objectKey: string; version?: string };
export type ObjectRetention = { state: 'clear' | 'held' | 'unknown'; until?: string; reasonCode?: string };
export type ObjectFileWrite = { filePath: string; contentType: string; expectedSizeBytes: number; checksumSha256?: string; signal?: AbortSignal };
export type ObjectWriteResult = { sizeBytes: number; version: string; checksumSha256: string };
export type ObjectUploadReservation = { expectedContentType: string; expectedSizeBytes: number; md5Base64: string; expiresAt: number };
export type ObjectUploadMetadata = { sizeBytes: number; contentType: string; md5Base64: string; version: string; timeCreated: string };
export type NativeUploadSessionInput = ObjectUploadReservation & { bindingHash: string; signal?: AbortSignal };
export type NativeUploadProtocol = 'gcs-resumable-v1' | 's3-multipart-single-v1';
export type NativeUploadSession = {
  version: 1; protocol: NativeUploadProtocol; bindingHash: string; sessionHash: string; targetHash: string; nonce: string;
  /** Private resource identifier, never returned in human media metadata. GCS URI is never stored. */
  uploadId?: string;
};
export type NativeUploadSettlement = { nativeWriteSettled: true; protocol: NativeUploadProtocol; bindingHash: string; sessionHash: string };
export type NativeUploadCompletion = ObjectUploadMetadata & NativeUploadSettlement;
export type NativeUploadAbort = NativeUploadSettlement & { outcome: 'aborted' | 'completed'; completion?: NativeUploadCompletion };
export type NativeUploadStart = { url: string; method: 'PUT'; headers: Record<string, string>; exp: number; session: NativeUploadSession };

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
  retention?(object: StorageObject): Promise<ObjectRetention>;
  writeCreateOnly?(object: StorageObject, input: ObjectFileWrite): Promise<ObjectWriteResult>;
  createUpload?(object: StorageObject, input: ObjectUploadReservation): Promise<{ url: string; method: 'PUT'; headers: Record<string, string>; exp: number }>;
  inspectUploadedObject?(object: StorageObject): Promise<ObjectUploadMetadata>;
  createNativeUploadSession?(object: StorageObject, input: NativeUploadSessionInput): Promise<NativeUploadStart>;
  completeNativeUploadSession?(object: StorageObject, session: NativeUploadSession, input: NativeUploadSessionInput): Promise<NativeUploadCompletion>;
  reconcileNativeUploadSession?(object: StorageObject, session: NativeUploadSession, input: NativeUploadSessionInput): Promise<NativeUploadCompletion>;
  abortNativeUploadSession?(object: StorageObject, session: NativeUploadSession, input: NativeUploadSessionInput): Promise<NativeUploadAbort>;
}

export class RecordingStorageError extends Error {
  constructor(readonly code: 'STORAGE_BINDING_INVALID' | 'STORAGE_BINDING_UNAVAILABLE' | 'STORAGE_OBJECT_MISSING' | 'STORAGE_OBJECT_CHANGED' | 'STORAGE_CAPABILITY_UNSUPPORTED' | 'STORAGE_SOURCE_UNAVAILABLE' | 'STORAGE_NATIVE_UPLOAD_PENDING' | 'STORAGE_OBJECT_HELD' | 'STORAGE_RETENTION_UNKNOWN') {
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
    const allowed = new Set(['id', 'revision', 'tenantId', 'cameraIds', 'owner', 'provider', 'bucketName', 'rootPath', 'volumeId', 'region', 'endpoint', 'forcePathStyle', 'accessKeyIdEnv', 'secretAccessKeyEnv', 'sessionTokenEnv']);
    if (Object.keys(value).some(key => !allowed.has(key)) || !segment(value.id) || !segment(value.revision) || !segment(value.tenantId)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (value.owner !== undefined && !['recordings', 'alerts', 'forensics', 'lpr'].includes(value.owner)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (value.cameraIds !== undefined && (!Array.isArray(value.cameraIds) || !value.cameraIds.length || value.cameraIds.some((camera: unknown) => !segment(camera)) || new Set(value.cameraIds).size !== value.cameraIds.length)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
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
  if (reference.owner === 'lpr' && (typeof reference.objectKey !== 'string' || !reference.objectKey.startsWith(`tenants/${reference.tenantId}/lpr/snapshots/${reference.cameraId}/`) || reference.provider !== 'gcs' || !reference.version || !/^[1-9][0-9]*$/.test(reference.version))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  if (reference.purpose !== undefined && (reference.purpose !== 'recording-export' || !segment(reference.exportJobId) || (reference.owner ?? 'recordings') !== 'recordings')) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  if (reference.exportJobId !== undefined && reference.purpose !== 'recording-export') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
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
  const owner = reference.owner ?? 'recordings';
  if ((binding.owner ?? 'recordings') !== owner) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  const prefix = reference.purpose === 'recording-export' ? `tenants/${reference.tenantId}/recordings/exports/${reference.exportJobId}/` : owner === 'recordings' ? `tenants/${reference.tenantId}/recordings/${reference.cameraId}/` : owner === 'alerts' ? `tenants/${reference.tenantId}/alerts/` : owner === 'lpr' ? `tenants/${reference.tenantId}/lpr/snapshots/${reference.cameraId}/` : `tenants/${reference.tenantId}/forensics/uploads/`;
  if (!reference.objectKey.startsWith(prefix)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  return binding;
}
