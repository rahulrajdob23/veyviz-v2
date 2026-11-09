import { createHash } from 'node:crypto';
import { RecordingStorageError, type NativeUploadProtocol, type NativeUploadSession, type NativeUploadSessionInput, type StorageObject } from './object-storage';

const hash = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
export const nativeUploadTargetHash = (provider: 'gcs' | 's3', object: StorageObject) => hash(JSON.stringify([provider, object.bucketName, object.objectKey]));
export const nativeUploadSessionHash = (protocol: NativeUploadProtocol, nativeId: string) => hash(`${protocol}\0${nativeId}`);

export function assertNativeUploadInput(input: NativeUploadSessionInput, creating = false) {
  if (!/^sha256:[a-f0-9]{64}$/.test(input.bindingHash) || !Number.isSafeInteger(input.expectedSizeBytes) || input.expectedSizeBytes <= 0 || input.expectedSizeBytes > 512 * 1024 * 1024 ||
      !['video/mp4', 'image/jpeg', 'image/png', 'image/webp'].includes(input.expectedContentType) || !/^[A-Za-z0-9+/]{22}==$/.test(input.md5Base64) || Buffer.from(input.md5Base64, 'base64').length !== 16 || Buffer.from(input.md5Base64, 'base64').toString('base64') !== input.md5Base64 ||
      !Number.isSafeInteger(input.expiresAt) || input.expiresAt <= 0 || (creating && (input.expiresAt <= Date.now() || input.expiresAt > Date.now() + 900000))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
}

export function assertNativeUploadSession(provider: 'gcs' | 's3', object: StorageObject, session: NativeUploadSession, input: NativeUploadSessionInput) {
  assertNativeUploadInput(input);
  const protocol = provider === 'gcs' ? 'gcs-resumable-v1' : 's3-multipart-single-v1';
  if (!object.bucketName || !object.objectKey || /[\x00-\x1f\x7f]/.test(object.objectKey) || !session || Object.keys(session).some(key => !['version', 'protocol', 'bindingHash', 'sessionHash', 'targetHash', 'nonce', 'uploadId'].includes(key)) || session.version !== 1 || session.protocol !== protocol || session.bindingHash !== input.bindingHash ||
      !/^sha256:[a-f0-9]{64}$/.test(session.sessionHash) || session.targetHash !== nativeUploadTargetHash(provider, object) || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(session.nonce) ||
      (provider === 'gcs' ? session.uploadId !== undefined : typeof session.uploadId !== 'string' || !session.uploadId || session.uploadId.length > 2048 || /[\x00-\x1f\x7f]/.test(session.uploadId) || session.sessionHash !== nativeUploadSessionHash(protocol, session.uploadId))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
}

export function nativeUploadMetadata(session: Pick<NativeUploadSession, 'bindingHash' | 'nonce' | 'protocol'>) {
  return { veyvizuploadgranthash: session.bindingHash, veyvizuploadnonce: session.nonce, veyvizuploadprotocol: session.protocol };
}

export function assertNativeUploadMetadata(metadata: Record<string, unknown> | undefined, session: NativeUploadSession) {
  const expected = nativeUploadMetadata(session);
  if (!metadata || Object.entries(expected).some(([key, value]) => metadata[key] !== value)) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
}

export function nativeUploadSettlement(session: NativeUploadSession) {
  return { nativeWriteSettled: true as const, protocol: session.protocol, bindingHash: session.bindingHash, sessionHash: session.sessionHash };
}

/** Only this explicitly single-part protocol may verify a multipart checksum this way. */
export function singlePartMultipartEtag(md5Base64: string) {
  return `${createHash('md5').update(Buffer.from(md5Base64, 'base64')).digest('hex')}-1`;
}

export function nativeUploadDeadline(input: NativeUploadSessionInput) {
  const timeout = AbortSignal.timeout(8000);
  return input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
}

/** A timeout never means native cancellation/absence. The durable owner fence remains unknown. */
export function withinNativeUploadDeadline<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'));
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const abort = () => { if (!settled) { settled = true; signal.removeEventListener('abort', abort); reject(new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE')); } };
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => { if (signal.aborted) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); return operation(); }).then(value => {
      if (settled) return;
      if (signal.aborted) { abort(); return; }
      settled = true; signal.removeEventListener('abort', abort); resolve(value);
    }, error => { if (!settled) { settled = true; signal.removeEventListener('abort', abort); reject(error); } });
    if (signal.aborted) abort();
  });
}
