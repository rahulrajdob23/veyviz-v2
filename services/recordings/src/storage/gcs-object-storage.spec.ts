import { PassThrough } from 'node:stream';
import type { Storage } from '@google-cloud/storage';
import { GcsRecordingObjectStorage } from './gcs-object-storage';

it.each([
  [{ temporaryHold: true }, 'held'], [{ eventBasedHold: true }, 'held'],
  [{ temporaryHold: null }, 'unknown'], [{ retentionExpirationTime: 'unreadable' }, 'unknown'],
  [{ retention: { retainUntilTime: '2099-01-01T00:00:00Z' } }, 'held'],
  [{ temporaryHold: false, eventBasedHold: false }, 'clear'],
])('inspects exact native holds without treating unknown metadata as released: %p', async (metadata, state) => {
  const select = jest.fn().mockReturnValue({ getMetadata: jest.fn().mockResolvedValue([metadata]) });
  const store = new GcsRecordingObjectStorage(() => ({ bucket: () => ({ file: select }) } as unknown as Storage));
  await expect(store.retention({ bucketName: 'recordings', objectKey: 'clip.mp4', version: '17' })).resolves.toMatchObject({ state });
  expect(select).toHaveBeenCalledWith('clip.mp4', { generation: '17' });
});

it('reads an exact stored GCS generation without selecting the current bucket/default', async () => {
  const stream = new PassThrough();
  const file = { getMetadata: jest.fn().mockResolvedValue([{ generation: '17', size: '100', contentType: 'video/mp4', etag: 'etag' }]), createReadStream: jest.fn().mockReturnValue(stream) };
  const select = jest.fn().mockReturnValue(file), bucket = jest.fn().mockReturnValue({ file: select });
  const store = new GcsRecordingObjectStorage(() => ({ bucket } as unknown as Storage));
  const object = { bucketName: 'old-recordings', objectKey: 'tenants/tenant-a/clip.mp4', version: '17' };
  expect(await store.metadata(object)).toMatchObject({ sizeBytes: 100, version: '17', immutableVersion: true });
  expect(await store.read(object, { start: 20, end: 29, version: '17' })).toBe(stream);
  expect(bucket).toHaveBeenCalledWith('old-recordings');
  expect(select.mock.calls).toEqual([[object.objectKey, { generation: '17' }], [object.objectKey, { generation: '17' }]]);
  expect(file.createReadStream).toHaveBeenCalledWith({ start: 20, end: 29 });
});

it('distinguishes genuine absence, provider denial and version conflicts', async () => {
  const error = Object.assign(new Error('provider unavailable'), { code: 403 });
  const file = { getMetadata: jest.fn().mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 404 })).mockRejectedValue(error), delete: jest.fn().mockRejectedValueOnce(Object.assign(new Error('changed'), { code: 412 })).mockRejectedValue(error) };
  const store = new GcsRecordingObjectStorage(() => ({ bucket: () => ({ file: () => file }) } as unknown as Storage));
  const object = { bucketName: 'recordings', objectKey: 'tenants/tenant-a/clip.mp4' };
  await expect(store.metadata(object)).rejects.toMatchObject({ code: 'STORAGE_OBJECT_MISSING' });
  await expect(store.metadata(object)).rejects.toBe(error);
  await expect(store.delete(object, '9')).rejects.toMatchObject({ code: 'STORAGE_OBJECT_CHANGED' });
  await expect(store.delete(object, '9')).rejects.toBe(error);
  expect(file.delete).toHaveBeenCalledWith({ ignoreNotFound: true, ifGenerationMatch: '9' });
  await expect(store.delete(object, '')).rejects.toMatchObject({ code: 'STORAGE_BINDING_INVALID' });
});

it('destroys the reader on abort and releases the abort listener on close', async () => {
  const controller = new AbortController(), stream = new PassThrough(); stream.on('error', () => undefined);
  const remove = jest.spyOn(controller.signal, 'removeEventListener');
  const store = new GcsRecordingObjectStorage(() => ({ bucket: () => ({ file: () => ({ createReadStream: () => stream }) }) } as unknown as Storage));
  await store.read({ bucketName: 'recordings', objectKey: 'clip' }, { start: 0, end: 5, signal: controller.signal });
  const closed = new Promise<void>(resolve => stream.once('close', resolve)); controller.abort(); await closed;
  expect(stream.destroyed).toBe(true); expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
});
