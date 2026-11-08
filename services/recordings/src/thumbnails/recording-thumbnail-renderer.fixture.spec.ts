// Cloud Build only: actual FFmpeg binary and actual decoded JPEG, no controller execution.
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runIntervalMediaTool } from '../services/recording-interval-export';
import { RecordingThumbnailRenderer, THUMBNAIL_MAX_OUTPUT } from './recording-thumbnail-renderer';
describe('actual bounded background thumbnail decoding', () => {
  it('reads only the pinned private source and produces a bounded real JPEG', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'thumbnail-fixture-')), signal = AbortSignal.timeout(45000);
    try {
      const file = join(directory, 'input.mp4');
      await runIntervalMediaTool('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', '-movflags', '+faststart', file], signal);
      const size = (await stat(file)).size, reference = { tenantId: 'tenant', cameraId: 'camera', bucketName: 'original', objectKey: 'tenants/tenant/recordings/camera/source.mp4', version: '7' };
      const storage = { openStoredObjectRead: jest.fn(async () => ({ stream: createReadStream(file), contentLength: size, version: '7', immutableVersion: true })) };
      const result = await new RecordingThumbnailRenderer(storage as never).render(reference, size, signal);
      expect(result.bytes.subarray(0, 2)).toEqual(Buffer.from([255,216])); expect(result.bytes.subarray(-2)).toEqual(Buffer.from([255,217]));
      expect(result.bytes.length).toBeLessThanOrEqual(THUMBNAIL_MAX_OUTPUT); expect(result.md5Base64).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(storage.openStoredObjectRead).toHaveBeenCalledWith(reference, expect.objectContaining({ expectedContentType: 'video/mp4', expectedSizeBytes: size }));
    } finally { await rm(directory, { recursive: true, force: true }); }
  }, 60000);
});
