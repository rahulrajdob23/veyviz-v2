import { spawn } from 'node:child_process';
import { type Readable, Transform, pipeline } from 'node:stream';

export const MAX_THUMBNAIL_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 96 * 1024;
const formats = new Map([
  ['image/jpeg', 'jpeg_pipe'],
  ['image/png', 'png_pipe'],
  ['image/webp', 'webp_pipe'],
]);

export function thumbnailInputFormat(contentType?: string) {
  return contentType ? formats.get(contentType) : undefined;
}

export function encodeAlertThumbnail(input: Readable, format: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-xerror',
      '-max_alloc', '67108864', '-max_pixels', '12000000',
      '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'pipe',
      '-f', format, '-i', 'pipe:0',
      '-frames:v', '1',
      '-vf', "scale='min(384,iw)':'min(384,ih)':force_original_aspect_ratio=decrease",
      '-map_metadata', '-1', '-an', '-sn', '-dn',
      '-threads', '1', '-c:v', 'mjpeg', '-q:v', '5', '-f', 'image2pipe', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'ignore'] });
    const output: Buffer[] = [];
    let inputBytes = 0;
    let outputBytes = 0;
    let failure: Error | undefined;
    const stop = (error: Error) => {
      if (failure) return;
      failure = error;
      input.destroy();
      child.stdin.destroy();
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => stop(new Error('Alert thumbnail encoding timed out')), 6000);
    timer.unref();
    const boundedInput = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        inputBytes += chunk.length;
        if (inputBytes > MAX_THUMBNAIL_SOURCE_BYTES) {
          callback(new Error('Alert thumbnail source is too large'));
        } else {
          callback(null, chunk);
        }
      },
    });
    pipeline(input, boundedInput, child.stdin, (error: NodeJS.ErrnoException | null) => {
      if (error && error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        stop(error);
      }
    });
    child.stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_THUMBNAIL_BYTES) {
        stop(new Error('Alert thumbnail is too large'));
      } else {
        output.push(chunk);
      }
    });
    child.once('error', stop);
    child.once('close', (code) => {
      clearTimeout(timer);
      if (failure || code !== 0 || !outputBytes) {
        reject(failure ?? new Error('Alert thumbnail encoding failed'));
      } else {
        resolve(Buffer.concat(output, outputBytes));
      }
    });
  });
}
