import { EventEmitter } from 'node:events';
import { PassThrough, Readable, Writable } from 'node:stream';
import { MediaController } from './media.controller';

describe('MediaController cancellation and stream lifecycle', () => {
  function fixture() {
    const request = Object.assign(new EventEmitter(), { headers: {}, aborted: false });
    const chunks: Buffer[] = [];
    const response = Object.assign(new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } }),
      { status: jest.fn().mockReturnThis(), setHeader: jest.fn() });
    const media = { streamRecordingClip: jest.fn(), streamAlertMedia: jest.fn() };
    const controller = new MediaController(media as never);
    const result = (stream = Readable.from('video')) => ({ stream, statusCode: 200, contentLength: 5, contentType: 'video/mp4', contentDisposition: 'inline', headers: {} });
    return { request, response, chunks, media, controller, result };
  }
  it('registers abort before awaiting owner headers and closes a late returned reader without piping bytes', async () => {
    const f = fixture();
    let resolve!: (value: unknown) => void;
    f.media.streamRecordingClip.mockImplementation(() => new Promise(done => { resolve = done; }));
    const serving = f.controller.streamRecordingClip('rec-A', 'tenant-A', f.request as never, f.response as never);
    const signal = f.media.streamRecordingClip.mock.calls[0][0].signal as AbortSignal;
    f.request.emit('aborted');
    expect(signal.aborted).toBe(true);
    const stream = Readable.from('video'); resolve(f.result(stream));
    await serving;
    expect(stream.destroyed).toBe(true);
    expect(f.chunks).toEqual([]);
    expect(f.request.listenerCount('aborted')).toBe(0);
  });
  it('destroys a live owner source on response closure and consumes stream failures', async () => {
    const f = fixture();
    const source = new PassThrough();
    f.media.streamRecordingClip.mockResolvedValue(f.result(source));
    const serving = f.controller.streamRecordingClip('rec-A', 'tenant-A', f.request as never, f.response as never);
    await Promise.resolve();
    f.response.destroy();
    await serving;
    expect(source.destroyed).toBe(true);
    expect(f.request.listenerCount('aborted')).toBe(0);
    const failed = fixture();
    const errorSource = new PassThrough();
    failed.media.streamAlertMedia.mockResolvedValue(failed.result(errorSource));
    const reading = failed.controller.streamAlertRecordingClip('alert-A', 'tenant-A', failed.request as never, failed.response as never);
    await Promise.resolve(); errorSource.destroy(new Error('private-provider-path'));
    await expect(reading).resolves.toBeUndefined();
    expect(failed.response.destroyed).toBe(true);
  });
  it('never opens bytes for an already-aborted request', async () => {
    const f = fixture(); f.request.aborted = true;
    await f.controller.streamRecordingClip('rec-A', 'tenant-A', f.request as never, f.response as never);
    expect(f.media.streamRecordingClip).not.toHaveBeenCalled();
  });
  it('marks only a Recording HEAD as metadata-only and never pipes a body', async () => {
    const f = fixture();
    Object.assign(f.request, { method: 'HEAD' });
    const source = Readable.from('must-not-be-read');
    f.media.streamRecordingClip.mockResolvedValue({ ...f.result(source), headOnly: true });
    await f.controller.streamRecordingClip('rec-A', 'tenant-A', f.request as never, f.response as never);
    expect(f.media.streamRecordingClip).toHaveBeenCalledWith(expect.objectContaining({ headOnly: true, signal: expect.any(AbortSignal) }));
    expect(f.chunks).toEqual([]); expect(source.destroyed).toBe(true);
  });
});
