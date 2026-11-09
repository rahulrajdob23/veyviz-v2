import type { Storage } from '@google-cloud/storage';
import { GcsRecordingObjectStorage } from './gcs-object-storage';
import { S3RecordingObjectStorage } from './s3-object-storage';
import { FilesystemRecordingObjectStorage } from './filesystem-object-storage';
import { RecordingStorageError, parseRecordingStorageBindings, resolveRecordingStorageBinding, type RecordingObjectStorage, type StoredRecordingObject } from './object-storage';

/** Provider selection utility for server media owners. Contains no owner metadata or authorization. */
export class StoredObjectClient {
  private readonly bindings;
  private readonly gcs;
  private readonly adapters = new Map<string, RecordingObjectStorage>();
  constructor(gcs: () => Storage | null, rawBindings?: string, private readonly allowFilesystem = false) {
    this.bindings = parseRecordingStorageBindings(rawBindings);
    this.gcs = new GcsRecordingObjectStorage(gcs);
  }
  resolve(reference: StoredRecordingObject) {
    const binding = resolveRecordingStorageBinding(reference, this.bindings);
    const object = { bucketName: 'bucketName' in binding ? binding.bucketName : undefined, objectKey: reference.objectKey, version: reference.version };
    if (binding.provider === 'gcs') return { adapter: this.gcs as RecordingObjectStorage, object };
    const id = `${binding.id}\0${binding.revision}`;
    let adapter = this.adapters.get(id);
    if (!adapter) {
      if (binding.provider === 's3' || binding.provider === 'b2') adapter = new S3RecordingObjectStorage(binding);
      else if (binding.provider === 'nas' || binding.provider === 'ssd') {
        if (!this.allowFilesystem) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
        adapter = new FilesystemRecordingObjectStorage(binding.rootPath, binding.volumeId);
      } else throw new RecordingStorageError('STORAGE_BINDING_INVALID');
      this.adapters.set(id, adapter);
    }
    return { adapter, object };
  }
  resolveUploadReference(input: { owner: 'recordings' | 'alerts' | 'forensics'; tenantId: string; cameraId: string; objectKey: string; bindingId?: string; bindingRevision?: string }, legacyBucket?: string): StoredRecordingObject {
    const prefix = input.owner === 'recordings' ? `tenants/${input.tenantId}/recordings/${input.cameraId}/` : input.owner === 'alerts' ? `tenants/${input.tenantId}/alerts/` : `tenants/${input.tenantId}/forensics/uploads/`;
    if (!input.objectKey.startsWith(prefix)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    let reference: StoredRecordingObject;
    if (input.bindingId !== undefined || input.bindingRevision !== undefined) {
      const binding = this.bindings.find(binding => binding.id === input.bindingId && binding.revision === input.bindingRevision && (binding.owner ?? 'recordings') === input.owner);
      if (!binding) throw new RecordingStorageError('STORAGE_BINDING_UNAVAILABLE');
      reference = { ...input, provider: binding.provider };
    } else reference = { ...input, bucketName: legacyBucket };
    const { adapter } = this.resolve(reference);
    if (!adapter.createUpload || !adapter.capabilities.verifiedUpload) throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
    return reference;
  }
  async openRead(reference: StoredRecordingObject, options: { expectedContentType?: string; expectedSizeBytes?: number; rangeHeader?: string; signal?: AbortSignal }) {
    const { adapter, object } = this.resolve(reference);
    if (reference.bindingId && !reference.version) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const metadata = await adapter.metadata(object);
    if ((reference.version && metadata.version !== reference.version) || !Number.isSafeInteger(metadata.sizeBytes) || metadata.sizeBytes <= 0 || (options.expectedSizeBytes !== undefined && options.expectedSizeBytes !== metadata.sizeBytes) || (metadata.contentType && options.expectedContentType && metadata.contentType !== options.expectedContentType)) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    let start = 0, end = metadata.sizeBytes - 1;
    const partial = options.rangeHeader !== undefined;
    const invalid = () => Object.assign(new Error('Invalid media range'), { statusCode: 416, status: 416, code: 'PRIVATE_OBJECT_RANGE_INVALID', contentRange: `bytes */${metadata.sizeBytes}` });
    if (partial) {
      const value = options.rangeHeader!.trim();
      const match = value.length <= 128 && /^bytes=(\d*)-(\d*)$/i.exec(value);
      if (!match || (!match[1] && !match[2])) throw invalid();
      if (!match[1]) {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) throw invalid();
        start = Math.max(0, metadata.sizeBytes - suffix);
      } else {
        start = Number(match[1]); end = match[2] ? Number(match[2]) : end;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= metadata.sizeBytes || end < start) throw invalid();
        end = Math.min(end, metadata.sizeBytes - 1);
      }
    }
    const stream = await adapter.read(object, { start, end, sizeBytes: metadata.sizeBytes, version: metadata.version, signal: options.signal });
    return { stream, statusCode: partial ? 206 as const : 200 as const, contentType: options.expectedContentType ?? metadata.contentType ?? 'application/octet-stream', contentLength: end - start + 1, headers: { 'accept-ranges': 'bytes', ...(partial ? { 'content-range': `bytes ${start}-${end}/${metadata.sizeBytes}` } : {}), ...(metadata.etag ? { etag: metadata.etag } : {}) } };
  }
  close() { for (const adapter of this.adapters.values()) if (adapter instanceof S3RecordingObjectStorage) adapter.close(); this.adapters.clear(); }
}

export function mergeStorageBindingConfiguration(...values: Array<string | undefined>): string {
  return JSON.stringify(values.flatMap(value => parseRecordingStorageBindings(value)));
}
