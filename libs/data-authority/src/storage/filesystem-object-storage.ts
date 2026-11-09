import { constants } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ObjectRead, RecordingObjectStorage, StorageObject } from './object-storage';
import { RecordingStorageError } from './object-storage';

/** NAS/SSD readers use an existing approved volume; they never create a mount or fallback directory. */
export class FilesystemRecordingObjectStorage implements RecordingObjectStorage {
  readonly capabilities = { read: true as const, immutableVersions: false, manualDelete: false, verifiedUpload: false, retentionHolds: false };
  private readonly root: string;
  constructor(rootPath: string, private readonly volumeId: string) {
    if (!isAbsolute(rootPath) || !volumeId || /[\x00-\x1f\x7f]/.test(rootPath)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    this.root = resolve(rootPath);
  }

  private async volume() {
    try {
      const root = await lstat(this.root);
      if (root.isSymbolicLink() || !root.isDirectory() || await realpath(this.root) !== this.root) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
      const markerPath = join(this.root, '.veyviz-volume-id');
      const marker = await lstat(markerPath);
      if (marker.isSymbolicLink() || !marker.isFile() || marker.size > 128) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
      const handle = await open(markerPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const opened = await handle.stat();
        const bytes = Buffer.alloc(129);
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
        if (!opened.isFile() || opened.ino !== marker.ino || opened.dev !== marker.dev || bytesRead > 128 || bytes.subarray(0, bytesRead).toString('utf8').trim() !== this.volumeId) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
      } finally { await handle.close(); }
    } catch { throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE'); }
  }

  private async openObject(object: StorageObject) {
    await this.volume();
    const parts = object.objectKey.split('/');
    if (object.bucketName !== undefined || !parts.length || parts.some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f\x7f]/.test(part))) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    const target = resolve(this.root, ...parts);
    const contained = relative(this.root, target);
    if (!contained || contained === '..' || contained.startsWith(`..${sep}`) || isAbsolute(contained)) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    let handle: FileHandle | undefined;
    try {
      let path = this.root;
      for (const part of parts) {
        path = join(path, part);
        const entry = await lstat(path);
        if (entry.isSymbolicLink()) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
      }
      const before = await lstat(target, { bigint: true });
      if (!before.isFile() || await realpath(target) !== target) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
      handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = await handle.stat({ bigint: true });
      if (!stat.isFile() || stat.ino !== before.ino || stat.dev !== before.dev || await realpath(target) !== target) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
      const sizeBytes = Number(stat.size);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
      // This is an optimistic file identity fence, not an immutable version or retention guarantee.
      const version = `stat-sha256:${createHash('sha256').update([stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')).digest('hex')}`;
      return { handle, metadata: { sizeBytes, version, immutableVersion: false } };
    } catch (error) {
      await handle?.close();
      if (error instanceof RecordingStorageError) throw error;
      if (String((error as { code?: unknown })?.code) === 'ENOENT') {
        await this.volume();
        throw new RecordingStorageError('STORAGE_OBJECT_MISSING');
      }
      throw new RecordingStorageError('STORAGE_SOURCE_UNAVAILABLE');
    }
  }

  async metadata(object: StorageObject) {
    const { handle, metadata } = await this.openObject(object);
    await handle.close();
    return metadata;
  }

  async read(object: StorageObject, input: ObjectRead) {
    if (!Number.isSafeInteger(input.start) || !Number.isSafeInteger(input.end) || input.start < 0 || input.end < input.start) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
    if (input.signal?.aborted) throw Object.assign(new Error('Object read aborted'), { name: 'AbortError' });
    const { handle, metadata } = await this.openObject(object);
    if (!input.version || metadata.version !== input.version || input.end >= metadata.sizeBytes) {
      await handle.close();
      throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    }
    let stream: ReturnType<FileHandle['createReadStream']>;
    try { stream = handle.createReadStream({ start: input.start, end: input.end, autoClose: true }); }
    catch (error) { await handle.close(); throw error; }
    const abort = () => stream.destroy(Object.assign(new Error('Object read aborted'), { name: 'AbortError' }));
    input.signal?.addEventListener('abort', abort, { once: true });
    stream.once('close', () => input.signal?.removeEventListener('abort', abort));
    if (input.signal?.aborted) abort();
    return stream;
  }

  async delete(_object: StorageObject, _version: string): Promise<void> {
    // Pathname unlink cannot enforce an atomic immutable identity fence against external writers.
    throw new RecordingStorageError('STORAGE_CAPABILITY_UNSUPPORTED');
  }
}
