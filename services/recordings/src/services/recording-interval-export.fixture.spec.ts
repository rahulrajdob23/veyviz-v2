// Cloud-only real media qualification. Requires the same ffmpeg/ffprobe codecs
// installed by services/recordings/Dockerfile; never run on the controller.
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RecordingIntervalExporter, runIntervalMediaTool, readIntervalVideoProbe } from './recording-interval-export';

describe('actual selected interval ffmpeg artifact', () => {
  it('returns only decoded requested historical frames, shorter private bytes and verifiable output clock', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'veyviz-export-fixture-'));
    const signal = new AbortController().signal;
    try {
      const sourcePath = join(directory, 'source.mp4'), outputPath = join(directory, 'result.mp4');
      await runIntervalMediaTool('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10',
        '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', '-movflags', '+faststart', sourcePath], signal);
      const sourceSize = (await stat(sourcePath)).size;
      const exporter = new RecordingIntervalExporter({
        openStoredObjectRead: async () => ({ stream: createReadStream(sourcePath), contentLength: sourceSize, version: 'source-generation', immutableVersion: true }),
        writeExportObjectCreateOnly: async (_reference, input) => {
          const bytes = await readFile(input.filePath);
          expect(createHash('sha256').update(bytes).digest('hex')).toBe(input.checksumSha256);
          await copyFile(input.filePath, outputPath);
          return { sizeBytes: bytes.length, checksumSha256: input.checksumSha256, version: 'output-generation' };
        },
      });
      const reference = { tenantId: 'test-tenant', cameraId: 'test-camera', bucketName: 'fixture-private', objectKey: 'test-source.mp4', version: 'source-generation' };
      const result = await exporter.export({ source: { reference, capture: { from: 1_700_000_000_000, to: 1_700_000_004_000 }, sizeBytes: sourceSize, contentType: 'video/mp4' },
        output: { reference: { ...reference, objectKey: 'private-output.mp4', version: undefined }, contentType: 'video/mp4' },
        selectedInterval: { from: 1_700_000_001_234, to: 1_700_000_002_789 }, signal });
      expect(result.actualFrameBounds.from).toBeGreaterThanOrEqual(1_700_000_001_234);
      expect(result.actualFrameBounds.to).toBeLessThan(1_700_000_002_789);
      expect(result.actualFrameBounds.from).toBeLessThan(result.actualFrameBounds.to);
      const probe = readIntervalVideoProbe(await runIntervalMediaTool('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,start_time:format=duration,start_time', '-of', 'json', outputPath], signal));
      expect(probe.durationMs).toBeGreaterThanOrEqual(1400);
      expect(probe.durationMs).toBeLessThanOrEqual(1700);
      expect(await readFile(outputPath)).not.toEqual(await readFile(sourcePath));
      expect(result.sizeBytes).toBe((await stat(outputPath)).size);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }, 60_000);
});
