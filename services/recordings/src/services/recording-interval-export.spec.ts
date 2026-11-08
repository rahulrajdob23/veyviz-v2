import { Readable } from 'node:stream';
import { writeFile, readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { RecordingIntervalExporter, readIntervalFrameHash, readIntervalVideoProbe, type ToolRunner, type IntervalExportInput } from './recording-interval-export';

const probe = (duration: number) => JSON.stringify({ streams: [{ codec_type: 'video', width: 64, height: 64, avg_frame_rate: '30/1', start_time: '0', nb_frames: String(duration * 30) }], format: { duration: String(duration), start_time: '0' } });
const sourceReference = { tenantId: 'tenant-a', cameraId: 'camera-a', bucketName: 'private', objectKey: 'tenants/tenant-a/recordings/camera-a/source.mp4', version: 'source-v1' };
const outputReference = { ...sourceReference, objectKey: 'tenants/tenant-a/recordings/exports/job-a/selected.mp4', version: undefined };
function fixture() {
  const bytes = Buffer.from('test-input-private-bytes');
  const storage = {
    openStoredObjectRead: jest.fn().mockImplementation(async () => ({ stream: Readable.from([bytes]), contentLength: bytes.length, version: 'source-v1', immutableVersion: true })),
    writeExportObjectCreateOnly: jest.fn().mockImplementation(async (_reference, input) => ({ sizeBytes: input.expectedSizeBytes, version: 'output-v1', checksumSha256: input.checksumSha256 })),
  };
  const input: IntervalExportInput = { source: { reference: sourceReference, capture: { from: 0, to: 10_000 }, sizeBytes: bytes.length, contentType: 'video/mp4' },
    output: { reference: outputReference, contentType: 'video/mp4' }, selectedInterval: { from: 2000, to: 4000 }, signal: new AbortController().signal };
  return { bytes, storage, input };
}
describe('selected Recording export bounds and private staging', () => {
  it('rejects unknown clocks, oversized frames and unsupported fps rather than fabricating source position', () => {
    expect(readIntervalVideoProbe(probe(10))).toEqual({ durationMs: 10_000, fps: 30, frameCount: 300 });
    expect(() => readIntervalVideoProbe('{}')).toThrow();
    expect(() => readIntervalVideoProbe(probe(10).replace('30/1', '120/1'))).toThrow();
    const shifted = JSON.parse(probe(10)); shifted.format.start_time = '5';
    expect(() => readIntervalVideoProbe(JSON.stringify(shifted))).toThrow();
    expect(() => readIntervalFrameHash(`#tb 0: 1/30\n0, 57, 57, 1, 6144, ${'a'.repeat(64)}\n`, 0, { from: 2000, to: 4000 }, 30)).toThrow();
    expect(() => readIntervalFrameHash('#tb 0: 1/30\n', 0, { from: 2000, to: 4000 }, 30)).toThrow();
  });
  it('decodes only the selected window into a verified create-only output and removes its temporary files', async () => {
    const { storage, input } = fixture();
    const calls: Array<{ binary: string; args: string[] }> = [];
    let probes = 0, outputPath = '';
    const tool: ToolRunner = async (binary, args) => {
      calls.push({ binary, args });
      if (binary === 'ffprobe') return probe(++probes === 1 ? 10 : 2);
      outputPath = args.find(value => value.endsWith('selected.mp4'))!;
      await writeFile(outputPath, Buffer.from('selected-private-output'));
      await writeFile(args[args.length - 1], '#tb 0: 1/30\n' + Array.from({ length: 60 }, (_, index) => `0, ${60 + index}, ${60 + index}, 1, 6144, ${'a'.repeat(64)}\n`).join(''));
      return '';
    };
    const result = await new RecordingIntervalExporter(storage, tool).export(input);
    expect(result).toMatchObject({ selectedInterval: { from: 2000, to: 4000 }, actualFrameBounds: { from: 2000, to: 3966 }, durationMs: 2000, precision: 'decoded_frame_timestamps' });
    const encode = calls.find(call => call.binary === 'ffmpeg')!;
    expect(encode.args).toContain('[0:v:0]trim=start=2:end=4,split=2[video][clock];[video]setpts=PTS-STARTPTS[selected]');
    expect(encode.args).toContain('libx264');
    expect(encode.args).not.toContain('copy');
    expect(storage.writeExportObjectCreateOnly).toHaveBeenCalledWith(outputReference, expect.objectContaining({ contentType: 'video/mp4', checksumSha256: createHash('sha256').update('selected-private-output').digest('hex') }));
    await expect(access(outputPath)).rejects.toThrow();
  });
  it('copies version-bound whole objects without starting a decoder or changing their bytes', async () => {
    const { storage, input, bytes } = fixture();
    let path = '';
    storage.writeExportObjectCreateOnly.mockImplementation(async (_reference, output) => {
      path = output.filePath;
      expect(await readFile(path)).toEqual(bytes);
      return { sizeBytes: bytes.length, version: 'output-v1', checksumSha256: output.checksumSha256 };
    });
    const tool = jest.fn<ReturnType<ToolRunner>, Parameters<ToolRunner>>();
    const result = await new RecordingIntervalExporter(storage, tool as unknown as ToolRunner).copy(input);
    expect(result.checksumSha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(tool).not.toHaveBeenCalled();
    await expect(access(path)).rejects.toThrow();
  });
  it('fails before a byte read for out-of-capture bounds and refuses an unversioned source', async () => {
    const { storage, input } = fixture();
    const exporter = new RecordingIntervalExporter(storage, jest.fn() as ToolRunner);
    await expect(exporter.export({ ...input, selectedInterval: { from: 9000, to: 11000 } })).rejects.toMatchObject({ code: 'export_interval_invalid' });
    await expect(exporter.export({ ...input, source: { ...input.source, reference: { ...sourceReference, version: undefined } } })).rejects.toMatchObject({ code: 'export_source_version_or_size_unsupported' });
    expect(storage.openStoredObjectRead).not.toHaveBeenCalled();
  });
  it('does not accept changed provider generation or a short source body', async () => {
    const { storage, input } = fixture();
    storage.openStoredObjectRead.mockImplementation(async () => ({ stream: Readable.from(['short']), contentLength: input.source.sizeBytes, version: 'changed-version', immutableVersion: true }));
    await expect(new RecordingIntervalExporter(storage).copy(input)).rejects.toMatchObject({ code: 'export_source_version_changed' });
    storage.openStoredObjectRead.mockImplementation(async () => ({ stream: Readable.from(['short']), contentLength: input.source.sizeBytes, version: 'source-v1', immutableVersion: true }));
    await expect(new RecordingIntervalExporter(storage).copy(input)).rejects.toMatchObject({ code: 'export_source_size_changed' });
    expect(storage.writeExportObjectCreateOnly).not.toHaveBeenCalled();
  });
  it('emits write-start at the StorageService boundary, but no confirmation after an ambiguous upload rejection', async () => {
    const { storage, input } = fixture();
    const onNativeWriteStart = jest.fn(), onNativeWriteConfirmed = jest.fn();
    storage.writeExportObjectCreateOnly.mockImplementation(async () => {
      expect(onNativeWriteStart).toHaveBeenCalledTimes(1);
      expect(onNativeWriteConfirmed).not.toHaveBeenCalled();
      throw Object.assign(new Error('provider response lost'), { code: 'ETIMEDOUT' });
    });
    await expect(new RecordingIntervalExporter(storage).copy({ ...input, onNativeWriteStart, onNativeWriteConfirmed })).rejects.toMatchObject({ code: 'export_io_ETIMEDOUT' });
    expect(onNativeWriteStart).toHaveBeenCalledTimes(1);
    expect(onNativeWriteConfirmed).not.toHaveBeenCalled();
  });
  it('reports no native write allocation for a failed immutable source read', async () => {
    const { storage, input } = fixture();
    const onNativeWriteStart = jest.fn(), onNativeWriteConfirmed = jest.fn();
    storage.openStoredObjectRead.mockRejectedValue(Object.assign(new Error('source denied'), { code: 403 }));
    await expect(new RecordingIntervalExporter(storage).copy({ ...input, onNativeWriteStart, onNativeWriteConfirmed })).rejects.toThrow();
    expect(storage.writeExportObjectCreateOnly).not.toHaveBeenCalled();
    expect(onNativeWriteStart).not.toHaveBeenCalled(); expect(onNativeWriteConfirmed).not.toHaveBeenCalled();
  });
  it('confirms the native write only after exact checksum, size and immutable version agree', async () => {
    const { storage, input } = fixture();
    const onNativeWriteStart = jest.fn(), onNativeWriteConfirmed = jest.fn();
    await new RecordingIntervalExporter(storage).copy({ ...input, onNativeWriteStart, onNativeWriteConfirmed });
    expect(onNativeWriteStart).toHaveBeenCalledTimes(1); expect(onNativeWriteConfirmed).toHaveBeenCalledTimes(1);
    expect(onNativeWriteStart.mock.invocationCallOrder[0]).toBeLessThan(onNativeWriteConfirmed.mock.invocationCallOrder[0]);
    storage.writeExportObjectCreateOnly.mockImplementation(async (_reference, output) => ({ sizeBytes: output.expectedSizeBytes, version: 'wrong', checksumSha256: '0'.repeat(64) }));
    onNativeWriteConfirmed.mockClear();
    await expect(new RecordingIntervalExporter(storage).copy({ ...input, onNativeWriteStart, onNativeWriteConfirmed })).rejects.toThrow();
    expect(onNativeWriteConfirmed).not.toHaveBeenCalled();
  });
  it('rejects an output checksum mismatch instead of completing a different existing object', async () => {
    const { storage, input } = fixture();
    storage.writeExportObjectCreateOnly.mockImplementation(async (_reference, output) => ({ sizeBytes: output.expectedSizeBytes, version: 'wrong-object-version', checksumSha256: '0'.repeat(64) }));
    await expect(new RecordingIntervalExporter(storage).copy(input)).rejects.toMatchObject({ code: 'export_output_version_unverified' });
  });
  it('aborts a live source read and never uploads/claims success after cancellation', async () => {
    const { storage, input } = fixture();
    const source = new Readable({ read() {} });
    storage.openStoredObjectRead.mockImplementation(async () => ({ stream: source, contentLength: input.source.sizeBytes, version: 'source-v1', immutableVersion: true }));
    const controller = new AbortController();
    storage.openStoredObjectRead.mockImplementation(async () => {
      setImmediate(() => controller.abort());
      return { stream: source, contentLength: input.source.sizeBytes, version: 'source-v1', immutableVersion: true };
    });
    await expect(new RecordingIntervalExporter(storage).export({ ...input, signal: controller.signal })).rejects.toMatchObject({ code: 'export_aborted' });
    expect(source.destroyed).toBe(true);
    expect(storage.writeExportObjectCreateOnly).not.toHaveBeenCalled();
  });
});
