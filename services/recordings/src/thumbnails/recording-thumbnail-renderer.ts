import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, mkdtemp, readFile, rm, stat, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { runIntervalMediaTool, readIntervalVideoProbe, type ToolRunner } from '../services/recording-interval-export';
import type { StorageService } from '../services/storage.service';
import type { StoredRecordingObject } from '../storage/object-storage';
export const THUMBNAIL_MAX_INPUT = 512 * 1024 * 1024, THUMBNAIL_MAX_OUTPUT = 512 * 1024;
export class RecordingThumbnailRenderer {
  constructor(private readonly storage: StorageService, private readonly tool: ToolRunner = runIntervalMediaTool) {}
  async render(reference: StoredRecordingObject, sizeBytes: number, outer: AbortSignal) {
    if (!reference.version || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > THUMBNAIL_MAX_INPUT) throw new Error('THUMBNAIL_SOURCE_UNSUPPORTED');
    const signal = AbortSignal.any([outer, AbortSignal.timeout(25000)]), directory = await mkdtemp(join(tmpdir(), 'veyviz-thumbnail-'));
    await chmod(directory, 0o700);
    try {
      const disk = await statfs(directory); if (Number(disk.bavail) * Number(disk.bsize) < sizeBytes + 128 * 1024 * 1024) throw new Error('THUMBNAIL_DISK_LIMIT');
      const source = await this.storage.openStoredObjectRead(reference, { expectedContentType: 'video/mp4', expectedSizeBytes: sizeBytes, signal });
      if (!source.immutableVersion || source.version !== reference.version || source.contentLength !== sizeBytes) { source.stream.destroy(); throw new Error('THUMBNAIL_SOURCE_CHANGED'); }
      let received = 0;
      await pipeline(source.stream, new Transform({ transform(chunk: Buffer, _encoding, callback) { received += chunk.length; callback(received > sizeBytes ? new Error('THUMBNAIL_INPUT_LIMIT') : null, chunk); } }), createWriteStream(join(directory, 'source.mp4'), { flags: 'wx', mode: 0o600 }), { signal });
      if (received !== sizeBytes) throw new Error('THUMBNAIL_SOURCE_CHANGED');
      readIntervalVideoProbe(await this.tool('ffprobe', ['-v', 'error', '-max_alloc', '67108864', '-probesize', '5242880', '-analyzeduration', '5000000', '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate:format=duration,start_time', '-of', 'json', join(directory, 'source.mp4')], signal));
      const output = join(directory, 'thumbnail.jpg');
      await this.tool('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-max_alloc', '67108864', '-probesize', '5242880', '-analyzeduration', '5000000', '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0', '-i', join(directory, 'source.mp4'), '-map', '0:v:0', '-an', '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '5', '-fs', String(THUMBNAIL_MAX_OUTPUT), '-y', output], signal);
      const info = await stat(output); if (!info.isFile() || info.size < 4 || info.size > THUMBNAIL_MAX_OUTPUT) throw new Error('THUMBNAIL_OUTPUT_LIMIT');
      const bytes = await readFile(output); if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new Error('THUMBNAIL_OUTPUT_INVALID');
      return { bytes, md5Base64: createHash('md5').update(bytes).digest('base64') };
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
}
