import { AppService } from './app.service';
import { Types } from 'mongoose';
import { buildDashboardIncidentHref } from '../../../apps/web/lib/dashboard-alert-count';

const now = 1_800_000_000_000;
const query = { pagination: 'cursor' as const, page: 1, limit: 1, cameraIds: ['camera-a'], from: now - 7200_000, to: now, projection: 'summary' as const };
afterEach(() => jest.restoreAllMocks());

function facetService(generations: number[] = [0]) {
  const aggregate = jest.fn((_pipeline: any[]) => ({ exec: async () => _pipeline.some(stage=>stage.$count) ? [{count:await countDocuments(_pipeline.filter(stage=>stage.$match).at(-1)?.$match).exec()}] : [{ totals: [{ total: 2, detectionCount: 7 }], severity: [], category: [], type: [], site: [], floor: [], zone: [], camera: [] }] }));
  const countDocuments = jest.fn((_filter: any) => ({ exec: async () => 3 }));
  const findOne = jest.fn(() => ({ lean: () => ({ exec: async () => ({ generation: generations.length > 1 ? generations.shift() : generations[0] }) }) }));
  const redis = { status: 'ready', get: jest.fn(async (_key: string) => null as string | null), set: jest.fn(async (..._args: unknown[]) => 'OK') };
  const service = Object.assign(Object.create(AppService.prototype), {
    incidentModel: { aggregate, countDocuments }, triageGenerationModel: { findOne }, redis,
  }) as AppService;
  return { service, aggregate, countDocuments, redis, findOne };
}

it('counts the complete matching scope independently of cursor page and never applies OFFSET', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const rows = [1, 2].map(index => ({ _id: new Types.ObjectId(), id: `incident-${index}`, tenantId: 'tenant-a', cameraId: 'camera-a',
    type: 'intrusion', severity: 'critical', status: 'active', lastSeenAt: now - 1000, firstSeenAt: now - 2000,
    detectionCount: 4, listProjection: { latestEvent: { id: `event-${index}`, payload: {} } } }));
  const chain = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn(async () => rows) };
  const find = jest.fn((_filter: any, _projection?: any) => chain);
  const aggregate = jest.fn((pipeline: any[]) => ({ exec: async () => {
    if(pipeline.some(stage=>stage.$group))return [{ total: 10, detectionCount: 40 }];
    find(pipeline.filter(stage=>stage.$match).at(-1)?.$match);
    chain.sort(pipeline.find(stage=>stage.$sort).$sort);chain.limit(pipeline.find(stage=>stage.$limit).$limit);return rows;
  } }));
  const service = Object.assign(Object.create(AppService.prototype), { incidentModel: { find, aggregate } }) as AppService;
  const result = await service.listIncidents(query, 'tenant-a');
  expect(result.data).toHaveLength(1);
  expect(result.data[0]).toMatchObject({ triageStatus: 'new', triageVersion: 0 });
  expect(result.meta).toMatchObject({ total: 10, detectionCount: 40, hasMore: true, window: { from: query.from, to: query.to } });
  expect(result.meta.nextCursor).toEqual(expect.any(String));
  expect(chain.skip).not.toHaveBeenCalled();
  expect(chain.limit).toHaveBeenCalledWith(2);
  const next = await service.listIncidents({ ...query, cursor: result.meta.nextCursor! }, 'tenant-a');
  expect(next.meta.total).toBe(10);
  expect(find.mock.calls[1][0].$and).toContainEqual(expect.objectContaining({ $or: expect.any(Array) }));
  expect(aggregate.mock.calls[1][0][0].$match).not.toHaveProperty('$and');
});

it('returns independently filtered severity/category/type/topology branches with exact shared bounds', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const { service, aggregate, countDocuments } = facetService();
  const result = await service.incidentFacets({ ...query, category: 'suspicious', severity: 'critical', type: 'intrusion', topologyKind: 'zone', topologyId: 'zone-a' }, 'tenant-a');
  expect(result).toMatchObject({ total: 2, detectionCount: 7, olderCriticalCount: 3, generatedAt: now, window: { from: query.from, to: query.to } });
  const pipeline = aggregate.mock.calls[0][0];
  expect(pipeline[0].$match).toEqual({ tenantId: 'tenant-a', cameraId: { $in: ['camera-a'] } });
  expect(pipeline.some(stage=>stage.$lookup)).toBe(true);
  expect(pipeline.filter(stage=>stage.$match).at(-1).$match).toMatchObject({lastSeenAt:{$gte:query.from,$lt:query.to}});
  const branches=pipeline.find(stage=>stage.$facet).$facet;
  expect(branches.severity[0].$match.$and).not.toContainEqual({ severity: 'critical' });
  expect(branches.severity[0].$match.$and).toContainEqual({ category: 'suspicious' });
  expect(branches.category[0].$match.$and).not.toContainEqual({ category: 'suspicious' });
  expect(branches.type[0].$match.$and).not.toContainEqual({ type: 'intrusion' });
  expect(branches.zone[0].$match.$and).not.toContainEqual({ zoneId: 'zone-a' });
  expect(countDocuments.mock.calls[0][0].$and).toContainEqual({ severity: 'critical', triageStatus: { $ne: 'resolved' }, lastSeenAt: { $lt: query.from } });
});

it('does not publish a facet result computed across a triage commit', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const { service, redis } = facetService([0, 1]);
  await service.incidentFacets(query, 'tenant-a');
  expect(redis.set).not.toHaveBeenCalled();
});

it('rejects stale generations on cache hits, partitions by authorized scope and bypasses disconnected Redis', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const { service, redis, aggregate } = facetService([0, 1, 1, 1]);
  redis.get.mockResolvedValue(JSON.stringify({ generatedAt: now, total: 999 }));
  const result = await service.incidentFacets(query, 'tenant-a');
  expect(result.total).toBe(2);
  expect(aggregate).toHaveBeenCalledTimes(2);
  const ownKey = redis.get.mock.calls[0][0];
  await service.incidentFacets({ ...query, cameraIds: ['camera-b'] }, 'tenant-a');
  expect(redis.get.mock.calls[1][0]).not.toEqual(ownKey);
  redis.status = 'reconnecting';
  await service.incidentFacets(query, 'tenant-a');
  expect(redis.get).toHaveBeenCalledTimes(2);
});

it('does not refresh a cached result beyond five seconds from its computation', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const { service, redis, aggregate } = facetService();
  redis.get.mockResolvedValue(JSON.stringify({ generatedAt: now - 5000, total: 999 }));
  expect((await service.incidentFacets(query, 'tenant-a')).total).toBe(2);
  expect(aggregate).toHaveBeenCalledTimes(2);
});

it('refuses queue, facet and incident detail reads from a retained purged workspace fence', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const { service, findOne, aggregate } = facetService();
  findOne.mockImplementation(() => ({ lean: () => ({ exec: async () => ({ generation: 4, purgedAt: new Date() }) }) }));
  await expect(service.listIncidents(query, 'tenant-a')).rejects.toThrow('Alerts workspace has been purged');
  await expect(service.incidentFacets(query, 'tenant-a')).rejects.toThrow('Alerts workspace has been purged');
  await expect(service.getIncidentDetail('incident-a', 'tenant-a', ['camera-a'])).rejects.toThrow('Alerts workspace has been purged');
  expect(aggregate).not.toHaveBeenCalled();
});

it('does not return or cache a facet result when purge commits during computation', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const { service, findOne, redis, aggregate } = facetService();
  findOne.mockReturnValueOnce({ lean: () => ({ exec: async () => ({ generation: 0 }) }) })
    .mockReturnValueOnce({ lean: () => ({ exec: async () => ({ generation: 1, purgedAt: new Date() }) }) });
  await expect(service.incidentFacets(query, 'tenant-a')).rejects.toThrow('Alerts workspace has been purged');
  expect(aggregate).toHaveBeenCalledTimes(2);
  expect(redis.set).not.toHaveBeenCalled();
});

it.each(['dashboard', 'analytics'])('preserves the actual %s detection-time drilldown through cursor queue and facets', async source => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const href = source === 'dashboard'
    ? buildDashboardIncidentHref({ from: query.from, to: query.to, siteId: 'site-a', locale: 'en' })
    : `/en/alerts?${new URLSearchParams({ view: 'incidents', timeBasis: 'detection_event_time',
      from: String(query.from), to: String(query.to), siteId: 'site-a', category: 'suspicious', floorId: 'floor-a' })}`;
  const parameters = new URL(href, 'https://staging.veyviz.com').searchParams;
  const drilldown = { ...query, view: 'incidents' as const, timeBasis: parameters.get('timeBasis') as 'detection_event_time',
    from: Number(parameters.get('from')), to: Number(parameters.get('to')), siteId: parameters.get('siteId')!,
    category: parameters.get('category') ?? undefined, floorId: parameters.get('floorId') ?? undefined };
  const distinct = jest.fn((_field: string, _filter: any) => ({ exec: async () => ['incident-matching-event'] }));
  const chain = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(), exec: jest.fn(async () => [{ _id: new Types.ObjectId(), id: 'incident-matching-event',
      tenantId: 'tenant-a', cameraId: 'camera-a', type: 'intrusion', severity: 'critical', status: 'active',
      firstSeenAt: query.from - 1000, lastSeenAt: query.to + 1000, detectionCount: 4,
      listProjection: { latestEvent: { id: 'event', payload: {} } } }]) };
  const find = jest.fn((_filter: any) => chain);
  const aggregate = jest.fn((pipeline: any[]) => ({ exec: async () => {
    if(pipeline.some(stage=>stage.$facet))return [{ totals: [{ total: 1, detectionCount: 4 }], severity: [], category: [], type: [], site: [], floor: [], zone: [], camera: [] }];
    if(pipeline.some(stage=>stage.$count))return [{count:0}];
    if(pipeline.some(stage=>stage.$group))return [{total:1,detectionCount:4}];
    find(pipeline.filter(stage=>stage.$match).at(-1)?.$match);return chain.exec();
  } }));
  const service = Object.assign(Object.create(AppService.prototype), { incidentModel: { find, aggregate,
    countDocuments: () => ({ exec: async () => 0 }) }, alertModel: { distinct } }) as AppService;
  const result = await service.list(drilldown, 'tenant-a');
  expect(result.data).toHaveLength(1);
  expect(distinct).toHaveBeenCalledTimes(1);
  expect(find.mock.calls[0][0]).toMatchObject({ id: { $in: ['incident-matching-event'] }, cameraId: { $in: ['camera-a'] } });
  expect(find.mock.calls[0][0]).not.toHaveProperty('lastSeenAt');
  expect(distinct).toHaveBeenCalledWith('incidentId', { tenantId: 'tenant-a', cameraId: { $in: ['camera-a'] },
    ts: { $gte: query.from, $lt: query.to }, incidentId: { $type: 'string', $ne: '' } });
  expect((await service.incidentFacets(drilldown, 'tenant-a')).total).toBe(1);
  expect(distinct).toHaveBeenCalledTimes(2);
  expect(aggregate.mock.calls[1][0].filter(stage=>stage.$match).at(-1).$match).toMatchObject({ id: { $in: ['incident-matching-event'] } });
  expect(aggregate.mock.calls[1][0].filter(stage=>stage.$match).at(-1).$match).not.toHaveProperty('lastSeenAt');
});
