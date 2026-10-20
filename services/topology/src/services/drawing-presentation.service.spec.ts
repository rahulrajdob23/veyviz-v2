/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DrawingPresentationResponseSchema } from '@veyviz/shared/dist/domain/drawing-presentation';
import { DrawingRevisionsService } from './drawing-revisions.service';

type Row = Record<string, any>;

function model(rows: () => Row[]) {
  return { find: jest.fn((filter: Row) => {
    let sorting: Row = {};
    let maximum = Infinity;
    const query: Row = {
      select: jest.fn(() => query),
      sort: jest.fn((value: Row) => { sorting = value; return query; }),
      limit: jest.fn((value: number) => { maximum = value; return query; }),
      lean: jest.fn(() => query),
      exec: jest.fn(async () => rows().filter(row => Object.entries(filter).every(([key, value]) => {
        if (value && typeof value === 'object') {
          if ('$in' in value) return value.$in.includes(row[key]);
          if ('$exists' in value) return (row[key] !== undefined) === value.$exists;
        }
        return row[key] === value;
      })).sort((a, b) => {
        for (const [key, direction] of Object.entries(sorting)) {
          if (a[key] < b[key]) return -Number(direction);
          if (a[key] > b[key]) return Number(direction);
        }
        return 0;
      }).slice(0, maximum)),
    };
    return query;
  }) };
}

function fixture(count = 1) {
  const rows = {
    cameras: Array.from({ length: count }, (_, index) => ({ id: `registry-${index}`, tenantId: 'tenant-a', siteId: 'site-a' })),
    sites: [{ id: 'site-a', tenantId: 'tenant-a', status: 'active' }] as Row[],
    calibrations: [] as Row[], rules: [] as Row[],
  };
  const cameras = model(() => rows.cameras);
  const sites = model(() => rows.sites);
  const calibrations = model(() => rows.calibrations);
  const rules = model(() => rows.rules);
  const service = new DrawingRevisionsService({} as any, {} as any, rules as any, {} as any,
    {} as any, cameras as any, calibrations as any, {} as any, {} as any,
    undefined, undefined, undefined, sites as any);
  const request = { tenantId: 'tenant-a', registryIds: rows.cameras.map(camera => camera.id) };
  return { rows, cameras, sites, calibrations, rules, service, request };
}

const calibration = (version: number, status = 'published'): Row => ({
  tenantId: 'tenant-a', registryId: 'registry-0', siteId: 'site-a', calibrationVersion: version, status,
  entranceLines: [{ id: 'geometry-line', name: 'North-East Entry' }],
  perimeterPolygons: [{ id: 'geometry-area', name: 'restricted_zone' }],
  ignoreRegions: [{ id: 'geometry-ignore', name: '  Ignore-West  ' }],
  drawingRuleSet: { rules: [{ ruleId: 'rule-a', name: 'Stale calibration rule name' }] },
});
const rule = (createdAt: number, name: string, overrides: Row = {}): Row => ({
  tenantId: 'tenant-a', registryId: 'registry-0', ruleId: 'rule-a', createdAt,
  withdrawn: false, active: true,
  rule: { ruleId: 'rule-a', name, geometryId: 'geometry-area' }, ...overrides,
});

describe('Drawing presentation owner batch', () => {
  it('returns exact latest independent rule names and current published geometry names, then reflects renames', async () => {
    const f = fixture();
    f.rows.calibrations.push(calibration(1));
    f.rows.rules.push(rule(1, 'Old rule'), rule(2, '  ai_rule-restricted_presence  '));
    const first = await f.service.listPresentation(f.request);
    expect(DrawingPresentationResponseSchema.parse(first)).toEqual(first);
    expect(first.items[0]).toEqual({ registryId: 'registry-0', siteId: 'site-a',
      rules: [{ ruleId: 'rule-a', name: '  ai_rule-restricted_presence  ', geometryId: 'geometry-area' }],
      geometries: [
        { geometryId: 'geometry-line', name: 'North-East Entry' },
        { geometryId: 'geometry-area', name: 'restricted_zone' },
        { geometryId: 'geometry-ignore', name: '  Ignore-West  ' },
      ],
    });
    f.rows.rules.push(rule(3, 'Renamed-East Rule', { active: false }));
    const next = calibration(2);
    next.entranceLines[0].name = 'Renamed-East Entry';
    f.rows.calibrations.push(next);
    const renamed = await f.service.listPresentation(f.request);
    expect(renamed.items[0].rules[0].name).toBe('Renamed-East Rule');
    expect(renamed.items[0].geometries[0].name).toBe('Renamed-East Entry');
  });

  it('omits withdrawn rules and missing cameras without fabricating names', async () => {
    const f = fixture();
    f.rows.rules.push(rule(1, 'Old', { withdrawn: true }), rule(2, 'Deleted', { withdrawn: true }));
    const result = await f.service.listPresentation({ ...f.request, registryIds: ['registry-0', 'deleted-camera'] });
    expect(result.items).toEqual([{ registryId: 'registry-0', siteId: 'site-a', rules: [], geometries: [] }]);
    f.rows.cameras = [];
    expect(await f.service.listPresentation(f.request)).toEqual({ tenantId: 'tenant-a', items: [] });
  });

  it.each(['deleted', 'disabled', 'invalidated'])('does not revive older geometry when the latest calibration is %s', async status => {
    const f = fixture();
    f.rows.calibrations.push(calibration(1), calibration(2, status));
    expect((await f.service.listPresentation(f.request)).items[0].geometries).toEqual([]);
  });

  it('does not revive a historical rule when only its latest revision was tombstoned', async () => {
    const f = fixture();
    f.rows.rules.push(rule(1, 'Stale historical name'), rule(2, 'Deleted name', { withdrawn: true }));
    expect((await f.service.listPresentation(f.request)).items[0].rules).toEqual([]);
  });

  it('ignores unpublished drafts and preserves genuinely absent geometry names', async () => {
    const f = fixture();
    const published = calibration(1);
    delete published.entranceLines[0].name;
    const draft = calibration(99, 'draft');
    delete draft.calibrationVersion;
    f.rows.calibrations.push(published, draft);
    const result = await f.service.listPresentation(f.request);
    expect(result.items[0].geometries[0]).toEqual({ geometryId: 'geometry-line', name: undefined });
  });

  it('denies foreign camera names without probing another tenant or exposing its existence', async () => {
    const f = fixture(2);
    f.rows.cameras[1].tenantId = 'tenant-b';
    const result = await f.service.listPresentation(f.request);
    expect(result.items.map((item: any) => item.registryId)).toEqual(['registry-0']);
    expect(f.cameras.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: { $in: f.request.registryIds } });
    expect(f.calibrations.find.mock.calls[0][0]).toMatchObject({ tenantId: 'tenant-a', registryId: { $in: ['registry-0'] } });
    expect(f.rules.find.mock.calls[0][0]).toMatchObject({ tenantId: 'tenant-a', registryId: { $in: ['registry-0'] } });
  });

  it('resolves an owned camera even when another tenant uses the same registry ID', async () => {
    const f = fixture();
    f.rows.cameras.push({ id: 'registry-0', tenantId: 'tenant-b', siteId: 'foreign-site' });
    f.rows.rules.push(rule(1, 'Owned rule'));
    const result = await f.service.listPresentation(f.request);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].siteId).toBe('site-a');
    expect(result.items[0].rules[0].name).toBe('Owned rule');
    expect(f.cameras.find.mock.results[0].value.select).toHaveBeenCalledWith('id tenantId siteId siteArchived');
  });

  it('rejects a camera whose current site is not owned by its tenant before enrichment', async () => {
    const f = fixture();
    f.rows.sites[0].tenantId = 'tenant-b';
    await expect(f.service.listPresentation(f.request)).rejects.toBeInstanceOf(ForbiddenException);
    expect(f.calibrations.find).not.toHaveBeenCalled();
    expect(f.rules.find).not.toHaveBeenCalled();
  });

  it('rejects a stale calibration attached to another site and omits archived cameras', async () => {
    const f = fixture();
    f.rows.calibrations.push({ ...calibration(1), siteId: 'site-b' });
    await expect(f.service.listPresentation(f.request)).rejects.toBeInstanceOf(ForbiddenException);
    f.rows.sites[0].status = 'archived';
    expect(await f.service.listPresentation(f.request)).toEqual({ tenantId: 'tenant-a', items: [] });
  });

  it.each([{}, { tenantId: 'tenant-a', registryIds: [] }, { tenantId: 'tenant-a', registryIds: [' '] },
    { tenantId: 'tenant-a', registryIds: [' registry-0'] }, { tenantId: ' ', registryIds: ['registry-0'] },
    { tenantId: 'tenant-a', registryIds: ['registry-0'], siteId: 'site-a' },
    { tenantId: 'tenant-a', registryIds: Array(101).fill('registry-0') },
  ])('rejects malformed or unbounded request %j before any database read', async input => {
    const f = fixture();
    await expect(f.service.listPresentation(input)).rejects.toBeInstanceOf(BadRequestException);
    expect(f.cameras.find).not.toHaveBeenCalled();
  });

  it.each([1, 100])('uses exactly four batch lookups for %i cameras and scopes enrichment by tenant and IDs', async count => {
    const f = fixture(count);
    const result = await f.service.listPresentation(f.request);
    expect(result.items).toHaveLength(count);
    for (const collection of [f.cameras, f.sites, f.calibrations, f.rules])
      expect(collection.find).toHaveBeenCalledTimes(1);
    expect(f.sites.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: { $in: ['site-a'] } });
    expect(f.calibrations.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', registryId: { $in: f.request.registryIds }, calibrationVersion: { $exists: true } });
    expect(f.rules.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', registryId: { $in: f.request.registryIds }, withdrawn: false });
  });
});
