import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { RecordingStorageError, type ObjectFileWrite } from './object-storage';

/** Worker-generated temporary output only. Never accepts a browser supplied path. */
export async function verifiedOutputFile(input: ObjectFileWrite) {
  if (!Number.isSafeInteger(input.expectedSizeBytes) || input.expectedSizeBytes <= 0 || input.expectedSizeBytes > 2 * 1024 ** 3 || input.contentType !== 'video/mp4') throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  const entry = await lstat(input.filePath);
  if (!entry.isFile() || entry.isSymbolicLink()) throw new RecordingStorageError('STORAGE_BINDING_INVALID');
  const file = await open(input.filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size !== input.expectedSizeBytes || before.ino !== entry.ino || before.dev !== entry.dev) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    const sha = createHash('sha256'), md5 = createHash('md5');
    const stream = file.createReadStream({ autoClose: false, start: 0, end: before.size - 1, signal: input.signal });
    let size = 0;
    for await (const chunk of stream) { size += chunk.length; sha.update(chunk); md5.update(chunk); }
    const after = await file.stat();
    if (size !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    const checksumSha256 = sha.digest('hex');
    if (input.checksumSha256 !== undefined && checksumSha256 !== input.checksumSha256) throw new RecordingStorageError('STORAGE_OBJECT_CHANGED');
    return { file, sizeBytes: size, checksumSha256, md5: md5.digest('base64'), stream: () => file.createReadStream({ autoClose: false, start: 0, end: size - 1, signal: input.signal }) };
  } catch (error) { await file.close(); throw error; }
}
