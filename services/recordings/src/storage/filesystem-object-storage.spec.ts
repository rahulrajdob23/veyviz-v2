import { mkdtemp, mkdir, writeFile, rm, symlink, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Readable } from 'node:stream';
import { FilesystemRecordingObjectStorage } from './filesystem-object-storage';
import { StorageService } from '../services/storage.service';

let base: string, root: string, key: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'recording-storage-')); root = join(base, 'volume');
  key = 'tenants/tenant-a/recordings/camera-a/rec-1/clip.mp4';
  await mkdir(join(root, 'tenants/tenant-a/recordings/camera-a/rec-1'), { recursive: true });
  await writeFile(join(root, '.veyviz-volume-id'), 'approved-volume'); await writeFile(join(root, key), '0123456789');
});
afterEach(async () => { await rm(base, { recursive: true, force: true }); });
const bytes = async (stream: Readable) => { const chunks: Buffer[] = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk)); return Buffer.concat(chunks).toString(); };

it.each(['nas', 'ssd'])('reads a bounded %s file by the persisted stat fence without claiming immutable versions', async () => {
  const store = new FilesystemRecordingObjectStorage(root, 'approved-volume');
  const metadata = await store.metadata({ objectKey: key });
  expect(metadata).toMatchObject({ sizeBytes: 10, immutableVersion: false, version: expect.stringMatching(/^stat-sha256:[a-f0-9]{64}$/) });
  expect(await bytes(await store.read({ objectKey: key }, { start: 3, end: 5, version: metadata.version }))).toBe('345');
  expect(store.capabilities).toMatchObject({ manualDelete: false, verifiedUpload: false, retentionHolds: false, immutableVersions: false });
  await expect(store.delete({ objectKey: key }, metadata.version!)).rejects.toMatchObject({ code: 'STORAGE_CAPABILITY_UNSUPPORTED' });
});

it('refuses a missing/replaced volume marker rather than reading a fallback host directory', async () => {
  const store = new FilesystemRecordingObjectStorage(root, 'approved-volume');
  await rm(join(root, '.veyviz-volume-id'));
  await expect(store.metadata({ objectKey: key })).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  await writeFile(join(root, '.veyviz-volume-id'), 'different-volume');
  await expect(store.metadata({ objectKey: key })).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  await expect(new FilesystemRecordingObjectStorage(join(base, 'missing'), 'approved-volume').metadata({ objectKey: key })).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
});

it('rejects symlinked volumes, markers, intermediate directories and object files', async () => {
  const store = new FilesystemRecordingObjectStorage(root, 'approved-volume');
  const outside = join(base, 'outside'); await mkdir(outside); await writeFile(join(outside, 'clip.mp4'), 'outside');
  await symlink(root, join(base, 'linked-volume'), 'dir');
  await expect(new FilesystemRecordingObjectStorage(join(base, 'linked-volume'), 'approved-volume').metadata({ objectKey: key })).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
  await symlink(outside, join(root, 'linked'), 'dir');
  await expect(store.metadata({ objectKey: 'linked/clip.mp4' })).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  await symlink(join(outside, 'clip.mp4'), join(root, 'linked.mp4'));
  await expect(store.metadata({ objectKey: 'linked.mp4' })).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  await rm(join(root, '.veyviz-volume-id')); await symlink(join(outside, 'clip.mp4'), join(root, '.veyviz-volume-id'));
  await expect(store.metadata({ objectKey: key })).rejects.toMatchObject({ code: 'STORAGE_SOURCE_UNAVAILABLE' });
});

it('denies traversal and changed or missing object versions without opening a stream', async () => {
  const store = new FilesystemRecordingObjectStorage(root, 'approved-volume');
  const metadata = await store.metadata({ objectKey: key });
  await expect(store.metadata({ objectKey: '../outside.mp4' })).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
  await expect(store.read({ objectKey: key }, { start: 0, end: 5 })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  await writeFile(join(root, 'replacement.mp4'), 'abcdefghij'); await rename(join(root, 'replacement.mp4'), join(root, key));
  await expect(store.read({ objectKey: key }, { start: 0, end: 5, version: metadata.version })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  await expect(store.metadata({ objectKey: 'missing.mp4' })).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
});

it('closes its opened file when an explicitly started reader is aborted', async () => {
  const store = new FilesystemRecordingObjectStorage(root, 'approved-volume'), metadata = await store.metadata({ objectKey: key });
  const controller = new AbortController();
  const stream = await store.read({ objectKey: key }, { start: 0, end: 9, version: metadata.version, signal: controller.signal });
  stream.on('error', () => undefined); const closed = new Promise<void>(resolve => stream.once('close', resolve));
  controller.abort(); await closed; expect(stream.destroyed).toBe(true);
});

it('serves the bound filesystem reader through the real StorageService metadata/range API', async () => {
  const previous = process.env.RECORDINGS_STORAGE_BINDINGS_JSON;
  process.env.RECORDINGS_STORAGE_BINDINGS_JSON = JSON.stringify([{ id: 'nas', revision: 'r1', provider: 'nas', tenantId: 'tenant-a', cameraIds: ['camera-a'], rootPath: root, volumeId: 'approved-volume' }]);
  try {
    const service = new StorageService();
    const reference = { provider: 'nas' as const, bindingId: 'nas', bindingRevision: 'r1', tenantId: 'tenant-a', cameraId: 'camera-a', objectKey: key };
    const metadata = await service.readStoredObjectMetadata(reference);
    const result = await service.openStoredObjectRead({ ...reference, version: metadata.version }, { expectedContentType: 'video/mp4', expectedSizeBytes: 10, rangeHeader: 'bytes=2-4' });
    expect(result).toMatchObject({ statusCode: 206, contentLength: 3, contentRange: 'bytes 2-4/10', contentType: 'video/mp4', immutableVersion: false });
    expect(await bytes(result.stream)).toBe('234');
  } finally {
    if (previous === undefined) delete process.env.RECORDINGS_STORAGE_BINDINGS_JSON;
    else process.env.RECORDINGS_STORAGE_BINDINGS_JSON = previous;
  }
});
