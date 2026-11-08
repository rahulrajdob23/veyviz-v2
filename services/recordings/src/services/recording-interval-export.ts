import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdtemp, readFile, rm, stat, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { assertRecordingExportInterval, RecordingExportIntervalResultSchema, type RecordingExportSelectedInterval } from '@veyviz/contracts/dist/recording-export-interval';
import type { StoredRecordingObject } from '../storage/object-storage';

const MAX_INPUT_BYTES = 1024 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 512 * 1024 * 1024;
const DISK_RESERVE_BYTES = 128 * 1024 * 1024;
const MAX_WALL_MS = 5 * 60_000;
const MAX_TOOL_OUTPUT_BYTES = 64 * 1024;
const MAX_TOOL_DIAGNOSTIC_BYTES = 32 * 1024 * 1024;
const MAX_FRAMEHASH_BYTES = 16 * 1024 * 1024;

export class RecordingIntervalExportError extends Error {
  constructor(readonly code: string) { super('Selected recording interval export could not be verified'); }
}
export type IntervalExportInput = {
  source: { reference: StoredRecordingObject; capture: { from: number; to: number }; sizeBytes: number; contentType: string };
  output: { reference: StoredRecordingObject; contentType: string };
  selectedInterval: RecordingExportSelectedInterval;
  signal: AbortSignal;
  /** Local worker witnesses only; never derived from a client or SDK rejection. */
  onNativeWriteStart?: () => void;
  onNativeWriteConfirmed?: () => void;
};
export type WholeObjectExportInput = Omit<IntervalExportInput, 'selectedInterval' | 'source'> & {
  source: Omit<IntervalExportInput['source'], 'capture'>;
};
type IntervalObjectStorage = {
  openStoredObjectRead(reference: StoredRecordingObject, input: { expectedContentType: string; expectedSizeBytes: number; signal?: AbortSignal }): Promise<{ stream: Readable; contentLength: number; version?: string; immutableVersion: boolean }>;
  writeExportObjectCreateOnly(reference: StoredRecordingObject, input: { filePath: string; contentType: string; expectedSizeBytes: number; checksumSha256: string; signal?: AbortSignal }): Promise<{ sizeBytes: number; checksumSha256?: string; version?: string }>;
};
export type ToolRunner = (binary: 'ffmpeg' | 'ffprobe', args: string[], signal: AbortSignal, onDiagnostic?: (line: string) => void) => Promise<string>;

export const runIntervalMediaTool: ToolRunner = (binary, args, signal, onDiagnostic) => new Promise((fulfil, reject) => {
  if (signal.aborted) { reject(new RecordingIntervalExportError('export_aborted')); return; }
  const child = spawn(binary, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', diagnostic = '', stdoutBytes = 0, diagnosticBytes = 0;
  let failure: RecordingIntervalExportError | undefined;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = (code: string) => {
    failure ??= new RecordingIntervalExportError(code);
    child.kill('SIGTERM');
    killTimer ??= setTimeout(() => child.kill('SIGKILL'), 1000);
    killTimer.unref?.();
  };
  const abort = () => stop('export_aborted');
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(() => stop('export_tool_timeout'), MAX_WALL_MS);
  timer.unref?.();
  child.stdout.on('data', (chunk: Buffer) => {
    stdoutBytes += chunk.length;
    if (stdoutBytes > MAX_TOOL_OUTPUT_BYTES) { stop('export_tool_output_limit'); return; }
    stdout += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk: Buffer) => {
    diagnosticBytes += chunk.length;
    if (diagnosticBytes > MAX_TOOL_DIAGNOSTIC_BYTES) { stop('export_tool_diagnostic_limit'); return; }
    diagnostic += chunk.toString('utf8');
    const lines = diagnostic.split('\n');
    diagnostic = lines.pop() ?? '';
    if (diagnostic.length > 8192) { stop('export_tool_diagnostic_limit'); return; }
    try { for (const line of lines) onDiagnostic?.(line); }
    catch { stop('export_frame_clock_invalid'); }
  });
  const finish = (error?: Error) => {
    clearTimeout(timer);
    if (killTimer) clearTimeout(killTimer);
    signal.removeEventListener('abort', abort);
    if (failure || error) reject(failure ?? (error instanceof RecordingIntervalExportError ? error : new RecordingIntervalExportError('export_tool_unavailable')));
    else fulfil(stdout);
  };
  child.once('error', error => finish(error));
  child.once('close', code => {
    if (diagnostic) {
      try { onDiagnostic?.(diagnostic); } catch { failure ??= new RecordingIntervalExportError('export_frame_clock_invalid'); }
    }
    finish(code === 0 ? undefined : new RecordingIntervalExportError('export_media_tool_failed'));
  });
});

type VideoProbe = { durationMs: number; fps: number; frameCount?: number };
export function readIntervalVideoProbe(raw: string): VideoProbe {
  try {
    const parsed = JSON.parse(raw) as { streams?: Array<{ codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; start_time?: string; nb_frames?: string }>; format?: { duration?: string; start_time?: string } };
    const video = parsed.streams?.find(stream => stream.codec_type === 'video');
    const [numerator, denominator] = (video?.avg_frame_rate ?? '').split('/').map(Number);
    const fps = numerator / denominator;
    const durationMs = Number(parsed.format?.duration) * 1000;
    const origin = Number(parsed.format?.start_time);
    if (!video || !Number.isFinite(fps) || fps <= 0 || fps > 60 || !Number.isFinite(durationMs) || durationMs <= 0 ||
      !Number.isFinite(origin) || Math.abs(origin) > 0.001 || !Number.isSafeInteger(video.width) || !Number.isSafeInteger(video.height) ||
      video.width! <= 0 || video.height! <= 0 || video.width! * video.height! > 1920 * 1080) throw new Error();
    const count = Number(video.nb_frames);
    return { durationMs, fps, ...(Number.isSafeInteger(count) && count > 0 ? { frameCount: count } : {}) };
  } catch { throw new RecordingIntervalExportError('export_media_clock_or_codec_unsupported'); }
}

export function readIntervalFrameHash(raw: string, captureFrom: number, selected: RecordingExportSelectedInterval, fps: number) {
  let first: number | undefined, last: number | undefined, count = 0, timebase: number | undefined;
  if (Buffer.byteLength(raw) > MAX_FRAMEHASH_BYTES) throw new RecordingIntervalExportError('export_frame_clock_invalid');
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const clock = /^#tb 0:\s*(\d+)\/(\d+)\s*$/.exec(line);
    if (clock) {
      const numerator = Number(clock[1]), denominator = Number(clock[2]);
      if (timebase !== undefined || !Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || numerator <= 0 || denominator <= 0) throw new RecordingIntervalExportError('export_frame_clock_invalid');
      timebase = numerator / denominator;
    }
    if (line.startsWith('#')) continue;
    const fields = line.split(',').map(value => value.trim());
    const pts = Number(fields[2]);
    if (fields.length !== 6 || fields[0] !== '0' || !/^[a-f0-9]{64}$/i.test(fields[5]) || timebase === undefined || !Number.isSafeInteger(pts)) throw new RecordingIntervalExportError('export_frame_clock_invalid');
    const time = captureFrom + pts * timebase * 1000;
    if (!Number.isFinite(time) || time < selected.from - 0.01 || time >= selected.to || (last !== undefined && time < last) || ++count > 54_001) throw new RecordingIntervalExportError('export_frame_clock_invalid');
    first ??= time; last = time;
  }
  const tolerance = 1000 / fps + 2;
  if (first === undefined || last === undefined || first - selected.from > tolerance || selected.to - last > tolerance) throw new RecordingIntervalExportError('export_frame_bounds_unverified');
  return { bounds: { from: Math.max(selected.from, Math.ceil(first)), to: Math.floor(last) }, count };
}

const probeArgs = (path: string) => ['-v', 'error', '-max_alloc', '67108864', '-probesize', '5242880', '-analyzeduration', '5000000', '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0', '-show_entries',
  'stream=codec_type,width,height,avg_frame_rate,start_time,nb_frames:format=duration,start_time', '-of', 'json', path];

export class RecordingIntervalExporter {
  constructor(private readonly storage: IntervalObjectStorage, private readonly tool: ToolRunner = runIntervalMediaTool) {}

  async copy(input: WholeObjectExportInput) {
    if (!Number.isSafeInteger(input.source.sizeBytes) || input.source.sizeBytes <= 0 || input.source.sizeBytes > MAX_INPUT_BYTES ||
      !input.source.reference.version || input.source.contentType !== 'video/mp4' || input.output.contentType !== 'video/mp4') {
      throw new RecordingIntervalExportError('export_source_version_or_size_unsupported');
    }
    const controller = new AbortController(), abort = () => controller.abort();
    let deadlineReached = false;
    input.signal.addEventListener('abort', abort, { once: true });
    if (input.signal.aborted) controller.abort();
    const timeout = setTimeout(() => { deadlineReached = true; abort(); }, MAX_WALL_MS);
    timeout.unref?.();
    const root = resolve(tmpdir());
    let directory: string | undefined;
    try {
      const disk = await statfs(root);
      if (disk.bavail * disk.bsize < input.source.sizeBytes + DISK_RESERVE_BYTES) throw new RecordingIntervalExportError('export_disk_budget_unavailable');
      directory = await mkdtemp(join(root, 'veyviz-recording-export-'));
      await chmod(directory, 0o700);
      const filePath = join(directory, 'source.mp4');
      const opened = await this.storage.openStoredObjectRead(input.source.reference, { expectedContentType: 'video/mp4', expectedSizeBytes: input.source.sizeBytes, signal: controller.signal });
      if (!opened.immutableVersion || opened.version !== input.source.reference.version || opened.contentLength !== input.source.sizeBytes) {
        opened.stream.destroy(); throw new RecordingIntervalExportError('export_source_version_changed');
      }
      let bytes = 0;
      const hash = createHash('sha256');
      const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > input.source.sizeBytes) { callback(new RecordingIntervalExportError('export_input_byte_limit')); return; }
        hash.update(chunk); callback(null, chunk);
      } });
      await pipeline(opened.stream, meter, createWriteStream(filePath, { flags: 'wx', mode: 0o600 }), { signal: controller.signal });
      if (bytes !== input.source.sizeBytes) throw new RecordingIntervalExportError('export_source_size_changed');
      const checksumSha256 = hash.digest('hex');
      input.onNativeWriteStart?.();
      const saved = await this.storage.writeExportObjectCreateOnly(input.output.reference, { filePath, contentType: 'video/mp4', expectedSizeBytes: bytes, checksumSha256, signal: controller.signal });
      if (saved.sizeBytes !== bytes || saved.checksumSha256 !== checksumSha256 || !saved.version) throw new RecordingIntervalExportError('export_output_version_unverified');
      input.onNativeWriteConfirmed?.();
      return { sizeBytes: bytes, checksumSha256 };
    } catch (error) {
      if (controller.signal.aborted) throw new RecordingIntervalExportError(deadlineReached ? 'export_resource_deadline' : 'export_aborted');
      if (error instanceof RecordingIntervalExportError) throw error;
      const code = String((error as { code?: unknown })?.code ?? '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48);
      throw new RecordingIntervalExportError(code ? `export_io_${code}` : 'export_output_unverified');
    } finally {
      clearTimeout(timeout); input.signal.removeEventListener('abort', abort);
      if (directory && dirname(resolve(directory)) === root && directory.startsWith(join(root, 'veyviz-recording-export-'))) {
        try { await rm(directory, { recursive: true, force: true }); }
        catch { throw new RecordingIntervalExportError('export_temp_cleanup_failed'); }
      }
    }
  }

  async export(input: IntervalExportInput) {
    try { assertRecordingExportInterval(input.selectedInterval, input.source.capture); }
    catch { throw new RecordingIntervalExportError('export_interval_invalid'); }
    if (!Number.isSafeInteger(input.source.sizeBytes) || input.source.sizeBytes <= 0 || input.source.sizeBytes > MAX_INPUT_BYTES ||
      !input.source.reference.version || input.source.contentType !== 'video/mp4' || input.output.contentType !== 'video/mp4') {
      throw new RecordingIntervalExportError('export_source_version_or_size_unsupported');
    }
    const controller = new AbortController();
    let deadlineReached = false;
    const abort = () => controller.abort();
    input.signal.addEventListener('abort', abort, { once: true });
    if (input.signal.aborted) controller.abort();
    const timeout = setTimeout(() => { deadlineReached = true; abort(); }, MAX_WALL_MS);
    timeout.unref?.();
    const root = resolve(tmpdir());
    let directory: string | undefined;
    try {
      const disk = await statfs(root);
      if (disk.bavail * disk.bsize < input.source.sizeBytes + MAX_OUTPUT_BYTES + MAX_FRAMEHASH_BYTES + DISK_RESERVE_BYTES) throw new RecordingIntervalExportError('export_disk_budget_unavailable');
      directory = await mkdtemp(join(root, 'veyviz-recording-export-'));
      await chmod(directory, 0o700);
      const sourcePath = join(directory, 'source.mp4'), outputPath = join(directory, 'selected.mp4'), clockPath = join(directory, 'selected.framehash');
      const opened = await this.storage.openStoredObjectRead(input.source.reference, {
        expectedContentType: input.source.contentType, expectedSizeBytes: input.source.sizeBytes, signal: controller.signal,
      });
      if (!opened.immutableVersion || opened.version !== input.source.reference.version || opened.contentLength !== input.source.sizeBytes) {
        opened.stream.destroy(); throw new RecordingIntervalExportError('export_source_version_changed');
      }
      let readBytes = 0;
      const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
        readBytes += chunk.length;
        callback(readBytes > input.source.sizeBytes || readBytes > MAX_INPUT_BYTES ? new RecordingIntervalExportError('export_input_byte_limit') : null, chunk);
      } });
      await pipeline(opened.stream, meter, createWriteStream(sourcePath, { flags: 'wx', mode: 0o600 }), { signal: controller.signal });
      if (readBytes !== input.source.sizeBytes) throw new RecordingIntervalExportError('export_source_size_changed');
      const source = readIntervalVideoProbe(await this.tool('ffprobe', probeArgs(sourcePath), controller.signal));
      if (Math.abs(source.durationMs - (input.source.capture.to - input.source.capture.from)) > Math.max(100, 2000 / source.fps)) {
        throw new RecordingIntervalExportError('export_capture_clock_unverified');
      }
      const start = (input.selectedInterval.from - input.source.capture.from) / 1000;
      const end = (input.selectedInterval.to - input.source.capture.from) / 1000;
      await this.tool('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-n', '-max_alloc', '67108864', '-probesize', '5242880', '-analyzeduration', '5000000',
        // Input seek/duration bound decoding as well as output, while copyts
        // keeps the independent clock branch in the original media timeline.
        '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0', '-threads', '2', '-copyts',
        '-ss', String(start), '-t', String(end - start + 2), '-i', sourcePath,
        '-filter_complex_threads', '1', '-filter_complex', `[0:v:0]trim=start=${start}:end=${end},split=2[video][clock];[video]setpts=PTS-STARTPTS[selected]`,
        '-map', '[selected]', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
        '-af', `atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-threads', '2', '-filter_threads', '1',
        '-c:a', 'aac', '-fps_mode', 'passthrough', '-movflags', '+faststart', '-fs', String(MAX_OUTPUT_BYTES), outputPath,
        '-map', '[clock]', '-an', '-map_metadata', '-1', '-c:v', 'rawvideo', '-threads', '1', '-fps_mode', 'passthrough',
        // Version 1 fixes six packet fields without optional side-data columns.
        // https://ffmpeg.org/doxygen/7.1/hashenc_8c_source.html
        '-f', 'framehash', '-format_version', '1', '-hash', 'sha256', '-fs', String(MAX_FRAMEHASH_BYTES), clockPath], controller.signal);
      const outputStat = await stat(outputPath);
      if (!outputStat.isFile() || outputStat.size <= 0 || outputStat.size >= MAX_OUTPUT_BYTES) throw new RecordingIntervalExportError('export_output_byte_limit');
      const output = readIntervalVideoProbe(await this.tool('ffprobe', probeArgs(outputPath), controller.signal));
      const clockStat = await stat(clockPath);
      if (!clockStat.isFile() || clockStat.size <= 0 || clockStat.size >= MAX_FRAMEHASH_BYTES) throw new RecordingIntervalExportError('export_frame_clock_invalid');
      const frames = readIntervalFrameHash(await readFile(clockPath, 'utf8'), input.source.capture.from, input.selectedInterval, source.fps);
      if (output.frameCount === undefined || output.frameCount !== frames.count || Math.abs(output.fps - source.fps) > 0.01) throw new RecordingIntervalExportError('export_frame_count_unverified');
      const requestedDuration = input.selectedInterval.to - input.selectedInterval.from;
      if (Math.abs(output.durationMs - requestedDuration) > Math.max(100, 2000 / source.fps)) throw new RecordingIntervalExportError('export_output_duration_unverified');
      const verified = RecordingExportIntervalResultSchema.parse({ selectedInterval: input.selectedInterval,
        actualFrameBounds: frames.bounds, durationMs: output.durationMs, precision: 'decoded_frame_timestamps' });
      const digest = createHash('sha256');
      for await (const chunk of createReadStream(outputPath)) {
        if (controller.signal.aborted) throw new RecordingIntervalExportError('export_aborted');
        digest.update(chunk);
      }
      const checksumSha256 = digest.digest('hex');
      input.onNativeWriteStart?.();
      const saved = await this.storage.writeExportObjectCreateOnly(input.output.reference, {
        filePath: outputPath, contentType: 'video/mp4', expectedSizeBytes: outputStat.size, checksumSha256, signal: controller.signal,
      });
      if (saved.sizeBytes !== outputStat.size || saved.checksumSha256 !== checksumSha256 || !saved.version) throw new RecordingIntervalExportError('export_output_version_unverified');
      input.onNativeWriteConfirmed?.();
      return { ...verified, sizeBytes: saved.sizeBytes, checksumSha256 };
    } catch (error) {
      if (controller.signal.aborted) throw new RecordingIntervalExportError(deadlineReached ? 'export_resource_deadline' : 'export_aborted');
      if (error instanceof RecordingIntervalExportError) throw error;
      const code = String((error as { code?: unknown })?.code ?? '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48);
      throw new RecordingIntervalExportError(code ? `export_io_${code}` : 'export_output_unverified');
    } finally {
      clearTimeout(timeout);
      input.signal.removeEventListener('abort', abort);
      // Only the private directory returned by this mkdtemp is eligible.
      if (directory && dirname(resolve(directory)) === root && directory.startsWith(join(root, 'veyviz-recording-export-'))) {
        try { await rm(directory, { recursive: true, force: true }); }
        catch { throw new RecordingIntervalExportError('export_temp_cleanup_failed'); }
      }
    }
  }
}
