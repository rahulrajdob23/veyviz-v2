import { BadRequestException } from '@nestjs/common';
import { Readable } from 'node:stream';
import { MediaRangeNotSatisfiableException, StorageService } from './storage.service';

describe('private media object byte ranges', () => {
  function fixture(size: unknown) {
    const createReadStream = jest.fn(() => Readable.from([Buffer.from('fixture')]));
    const file = { getMetadata: jest.fn().mockResolvedValue([{ size }]), createReadStream };
    const service = Object.assign(Object.create(StorageService.prototype), {
      storageOptions: {}, storageClient: { bucket: () => ({ file: () => file }) },
    }) as StorageService;
    const read = (rangeHeader?: string) => service.createReadStream(
      'private-fixture', 'tenants/fixture/recordings/clip.mp4', { rangeHeader },
    );
    return { read, createReadStream };
  }

  it.each([
    ['bytes=12-', 12], ['bytes=13-20', 12], ['bytes=12-12', 12],
    ['bytes=0-', 0], ['bytes=0-0', 0], ['bytes=-1', 0],
  ])('refuses valid unsatisfiable %s against size%s before object streaming', async (range, size) => {
    const { read, createReadStream } = fixture(String(size));
    const error = await read(range as string).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(MediaRangeNotSatisfiableException);
    expect((error as MediaRangeNotSatisfiableException).getStatus()).toBe(416);
    expect((error as MediaRangeNotSatisfiableException).contentRange).toBe(`bytes */${size}`);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it.each(['bytes=letters-', 'bytes=0-1,3-4', 'items=0-1', 'bytes=-0', 'bytes=7-2', 'bytes=-'])
  ('preserves malformed or unsupported range400: %s', async (range) => {
    const { read, createReadStream } = fixture('12');
    await expect(read(range)).rejects.toBeInstanceOf(BadRequestException);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it.each([
    ['bytes=0-2', 0, 2], ['bytes=5-', 5, 11], ['bytes=-3', 9, 11],
    ['bytes=5-30', 5, 11], ['bytes=-30', 0, 11],
  ])('keeps native stream bounds and206 headers for %s', async (range, start, end) => {
    const { read, createReadStream } = fixture('12');
    const result = await read(range as string);
    expect(result).toMatchObject({ statusCode: 206, contentLength: Number(end) - Number(start) + 1,
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/12` } });
    expect(createReadStream).toHaveBeenCalledWith({ start, end });
    result.stream.destroy();
  });

  it.each([undefined, '', '12junk', '1.5', Number.NaN, Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1, -1])('does not invent known size from %s', async (size) => {
    const { read } = fixture(size);
    await expect(read('bytes=-1')).rejects.toBeInstanceOf(BadRequestException);
    const result = await read();
    expect(result.statusCode).toBe(200);
    expect(result.contentLength).toBeUndefined();
    expect(result.headers['content-range']).toBeUndefined();
    result.stream.destroy();
  });
});
