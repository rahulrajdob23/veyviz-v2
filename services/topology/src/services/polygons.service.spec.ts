/* eslint-disable @typescript-eslint/no-explicit-any */

import { InternalServerErrorException } from '@nestjs/common';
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

  const readableRoi = JSON.stringify({
    id: 'roi-1',
    type: 'polygon',
    featureId: '',
    name: 'entrance',
    color: '#00bcd4',
    points: [
      [0, 0],
      [1, 1],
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
});
