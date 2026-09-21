/* eslint-disable @typescript-eslint/no-explicit-any */

import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { PolygonsService } from './polygons.service';

/**
 * The drawing canvas saves the zone list it was handed back as a whole-list PUT,
 * and `replace` deletes the camera's key before writing. So "read succeeded, the
 * camera has no zones" and "one stored zone could not be parsed" must never be
 * the same answer on the wire: the first is a fact, the second would make the
 * operator's next save delete the zones the read failed to report.
 */
describe('PolygonsService.list', () => {
  const buildService = (hash: Record<string, string>) => {
    const service = new PolygonsService();
    (service as any).redis = { hgetall: jest.fn().mockResolvedValue(hash) };
    return service;
  };

  // `{ x, y }`, not a tuple: that is what the drawing canvas sends and what every
  // calibration consumer reads. The tuple this fixture used to carry was a shape the
  // wire has never produced.
  const readableRoi = JSON.stringify({
    id: 'roi-1',
    type: 'polygon',
    featureId: '',
    name: 'entrance',
    color: '#00bcd4',
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    updatedAt: '2026-08-01T00:00:00.000Z',
  });

  it('returns an empty list only when the camera really has no stored zones', async () => {
    await expect(buildService({}).list('tenant-a', 'camera-a')).resolves.toEqual([]);
  });

  it('returns every readable zone when nothing is corrupt', async () => {
    const rois = await buildService({ 'roi-1': readableRoi }).list('tenant-a', 'camera-a');
    expect(rois).toHaveLength(1);
    expect(rois[0].id).toBe('roi-1');
  });

  it('refuses the read when a stored zone is unparseable instead of reporting a shorter list', async () => {
    const service = buildService({ 'roi-1': readableRoi, 'roi-2': '{ not json' });
    await expect(service.list('tenant-a', 'camera-a')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    await expect(service.list('tenant-a', 'camera-a')).rejects.toThrow(/roi-2/);
  });

  it('refuses the read when a stored zone parses but has lost its points', async () => {
    const service = buildService({ 'roi-9': JSON.stringify({ id: 'roi-9', name: 'lobby' }) });
    await expect(service.list('tenant-a', 'camera-a')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  /**
   * These are the entries that used to read as confident valid zones. The canvas then drops
   * the coordinates it cannot use (`VideoCanvasOverlay.tsx:803-813`), mints a fresh id for a
   * non-string one, and saves the whole camera back through `replace` — so accepting them
   * here is what destroys the operator's zones on the next save.
   */
  it.each([
    ['a point that is not an object', [{ x: 0, y: 0 }, 'not-a-point']],
    ['a point missing y', [{ x: 0.1, y: 0.2 }, { x: 0.3 }]],
    ['a point with string coordinates', [{ x: '0.1', y: '0.2' }]],
    ['a point with a non-finite coordinate', [{ x: 0.1, y: Number.POSITIVE_INFINITY }]],
    ['an empty points list', []],
  ])('refuses the read when a stored zone has %s', async (_label, points) => {
    const service = buildService({ 'roi-7': JSON.stringify({ id: 'roi-7', points }) });
    await expect(service.list('tenant-a', 'camera-a')).rejects.toThrow(/roi-7/);
  });

  it('refuses the read when a stored zone id is not a usable string', async () => {
    const service = buildService({ '7': JSON.stringify({ id: 7, points: [{ x: 0, y: 0 }] }) });
    await expect(service.list('tenant-a', 'camera-a')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});

describe('PolygonsService write path', () => {
  const buildService = () => {
    const service = new PolygonsService();
    const redis = { del: jest.fn().mockResolvedValue(1), hset: jest.fn().mockResolvedValue(1) };
    (service as unknown as { redis: unknown }).redis = redis;
    return { service, redis };
  };

  const goodRoi = { id: 'roi-1', points: [{ x: 0.1, y: 0.2 }] };

  it('stores a well-formed zone', async () => {
    const { service, redis } = buildService();
    await expect(service.replace('tenant-a', 'camera-a', [goodRoi])).resolves.toEqual({ saved: 1 });
    expect(redis.hset).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a point that is not an object', [1, 2]],
    ['a point missing y', [{ x: 0.3 }]],
    ['a point with string coordinates', [{ x: '0.1', y: '0.2' }]],
    ['a point with a non-finite coordinate', [{ x: Number.NaN, y: 0.2 }]],
  ])('refuses a saved zone carrying %s', async (_label, points) => {
    const { service } = buildService();
    await expect(service.saveOne('tenant-a', 'camera-a', { id: 'roi-1', points })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('refuses a saved zone whose id is present but not a string', async () => {
    const { service } = buildService();
    await expect(
      service.saveOne('tenant-a', 'camera-a', { id: 7, points: [{ x: 0, y: 0 }] }),
    ).rejects.toThrow(BadRequestException);
  });

  it('still mints an id for a newly drawn zone that has none', async () => {
    const { service } = buildService();
    const saved = await service.saveOne('tenant-a', 'camera-a', { points: [{ x: 0, y: 0 }] });
    expect(saved.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  /**
   * `replace` is a whole-camera replace that deletes the key before writing. Rejecting one bad
   * zone after the delete answered 400 and left the camera with no zones at all.
   */
  it('rejects a bad zone in a replace without deleting the zones already stored', async () => {
    const { service, redis } = buildService();
    await expect(
      service.replace('tenant-a', 'camera-a', [goodRoi, { id: 'roi-2', points: ['nope'] }]),
    ).rejects.toThrow(BadRequestException);
    expect(redis.del).not.toHaveBeenCalled();
    expect(redis.hset).not.toHaveBeenCalled();
  });
});

describe('PolygonsService measurement metadata', () => {
  it('persists disabled physical classification and exact identity, rejecting malformed metadata before writes', async () => {
    const service = new PolygonsService();
    const redis = { hset: jest.fn().mockResolvedValue(1) };
    (service as any).redis = redis;
    const body = {
      id: 'Legacy.Door:ID',
      type: 'line',
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      enabled: false,
      isMallEntry: false,
      isFloorEntry: true,
      isStallEntry: true,
      measurementTarget: { floorId: 'floor-a', zoneId: 'store-a' },
      ruleId: 'Rule.Exact:ID',
      intent: 'entry_line',
      countBehavior: 'count_net',
    };
    expect(await service.saveOne('tenant-a', 'camera-a', body)).toMatchObject(body);
    expect(JSON.parse(redis.hset.mock.calls[0][2])).toMatchObject(body);
    await expect(
      service.saveOne('tenant-a', 'camera-a', { ...body, isMallEntry: 'yes' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(redis.hset).toHaveBeenCalledTimes(1);
  });
});
