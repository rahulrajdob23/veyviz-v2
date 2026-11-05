import { AppService } from './app.service';
import { AlertSchema } from './models/alert.model';
import { performance } from 'node:perf_hooks';
import { of, throwError } from 'rxjs';

// These legacy unit fixtures contain no policy views. Real joins are covered by
// app.service.policy-response.integration.spec.ts against Mongo in Cloud Build.
function sourceOnlyIncidentReadFixture(service:AppService){
  const model=Reflect.get(service,'incidentModel');
  if(!model||model.aggregate)return;
  model.aggregate=(pipeline:Array<Record<string,any>>)=>({exec:async()=>{
    const match=pipeline.filter(stage=>stage.$match).at(-1)?.$match;
    if(pipeline.some(stage=>stage.$group))return [{total:await model.countDocuments(match).exec(),detectionCount:0}];
    const sort=pipeline.find(stage=>stage.$sort)?.$sort;
    if(!sort){
      const row=await model.findOne(match).lean().exec();
      return row&&row.tenantId===match.tenantId&&row.id===match.id&&match.cameraId.$in.includes(row.cameraId)?[row]:[];
    }
    const projection=pipeline.find(stage=>stage.$project)?.$project;
    const query=projection?.listProjection===0?model.find(match,{listProjection:0}):model.find(match);
    if(projection?.sourceEventIds===0)query.select?.('-sourceEventIds');
    let page=query.sort(sort);
    const skip=pipeline.find(stage=>stage.$skip!==undefined)?.$skip;
    if(skip!==undefined)page=page.skip(skip);
    return page.limit(pipeline.find(stage=>stage.$limit)?.$limit).lean().exec();
  }};
}


it('batches current scoped labels once for 100 alerts and never substitutes producer or geometry names', async () => {
  const ownerRows: Record<string, unknown> = {
    'cameras.registry': { items: [
      { id: 'cam-a', tenantId: 'tenant-a', name: 'cam_registry_name', site: 'site-a', agentId: 'floor-a', zoneId: 'zone-a', permitted: true },
      { id: 'cam-b', tenantId: 'foreign', name: 'Foreign secret' },
      { id: 'cam-denied', tenantId: 'tenant-a', name: 'Denied secret', permitted: false },
    ] },
    'sites.list': { data: [{ id: 'site-a', tenantId: 'tenant-a', name: 'Authorized site' }] },
    'agents.list': [{ id: 'floor-a', tenantId: 'tenant-a', siteId: 'site-a', name: 'Authorized floor' }],
    'zones.list': [{ id: 'zone-a', tenantId: 'tenant-a', floorId: 'floor-a', name: 'Authorized zone' }],
    'drawing-presentation.list': { tenantId: 'tenant-a', items: [{ registryId: 'cam-a', siteId: 'site-a',
      rules: [{ ruleId: 'rule-a', name: '  rule_code-like  ', geometryId: 'geometry-a' }],
      geometries: [{ geometryId: 'geometry-a', name: 'Drawn-Area_Full-Name' }] }] },
  };
  const send = jest.fn(({ cmd }: { cmd: string }) => of(ownerRows[cmd]));
  const list = jest.fn(async () => [
    { key: 'ai_rule_restricted_presence', label: 'Tenant restricted label' },
    { key: 'ai_rule_restricted_presence', label: 'Another site label', scope: { siteIds: ['other-site'] } },
  ]);
  const service = Object.assign(Object.create(AppService.prototype), {
    topologyClient: { send }, alertTypes: { list }, withInternalToken: (input: unknown) => input,
  }) as any;
  const rows = Array.from({ length: 100 }, (_, index) => ({ tenantId: 'tenant-a', cameraId: index === 98 ? 'cam-b' : index === 99 ? 'cam-denied' : 'cam-a',
    type: 'ai_rule_restricted_presence', cameraName: 'Producer spoof', zoneName: 'geometry-token', ruleName: 'Stored obsolete rule',
    payload: { testReplay: true, aiRule: { ruleId: 'rule-a', geometryId: 'geometry-a', ruleName: 'Producer obsolete rule' } } }));
  const presented = await service.enrichAlertPresentation(rows, 'tenant-a');
  expect(send).toHaveBeenCalledTimes(5);
  expect(list).toHaveBeenCalledTimes(1);
  for (const call of send.mock.calls) expect(call[0]).toEqual(expect.objectContaining({ cmd: expect.any(String) }));
  expect(presented[0].presentation).toMatchObject({ typeLabel: 'Tenant restricted label', cameraName: 'cam_registry_name',
    siteName: 'Authorized site', floorName: 'Authorized floor', zoneName: 'Authorized zone', testReplay: true,
    ruleName: '  rule_code-like  ', drawingAreaName: 'Drawn-Area_Full-Name' });
  expect(presented[0].ruleName).toBe('  rule_code-like  ');
  expect(presented[98].presentation.cameraName).toBeUndefined();
  expect(presented[99].presentation.cameraName).toBeUndefined();
  expect(JSON.stringify(presented.map((row: any) => row.presentation))).not.toMatch(/Foreign secret|Denied secret|Producer spoof|geometry-token/);
});

function drawingPresentationService(readDrawing: (request: { tenantId: string; registryIds: string[] }) => unknown, count = 1) {
  const cameras = Array.from({ length: count }, (_, index) => ({ id: `cam-${index}`, tenantId: 'tenant-a', site: 'site-a',
    agentId: 'floor-a', zoneId: 'zone-a', name: `Camera ${index}`, permitted: true }));
  const send = jest.fn(({ cmd }: { cmd: string }, request: { tenantId: string; registryIds: string[] }) => {
    if (cmd === 'drawing-presentation.list') {
      const response = readDrawing(request);
      return response instanceof Error ? throwError(() => response) : of(response);
    }
    return of(cmd === 'cameras.registry' ? { items: cameras } : cmd === 'zones.list'
      ? [{ id: 'zone-a', tenantId: 'tenant-a', floorId: 'floor-a', name: 'Inventory zone' }] : []);
  });
  const service = Object.assign(Object.create(AppService.prototype), { topologyClient: { send }, logger: { warn: jest.fn() },
    alertTypes: { list: jest.fn(async () => []) }, withInternalToken: (input: unknown) => input }) as any;
  const row = { tenantId: 'tenant-a', cameraId: 'cam-0', siteId: 'site-a', type: 'ai_rule_restricted_presence', ruleName: 'Stale stored rule',
    payload: { aiRule: { ruleId: 'rule-a', geometryId: 'geometry-a', ruleName: 'Stale producer rule', geometryName: 'Stale producer area' } } };
  return { service, send, row };
}

it('resolves current rule and drawn-area renames while retaining independent inventory zone identity', async () => {
  let ruleName = 'Original current rule', areaName = 'Original drawn area';
  const { service, row } = drawingPresentationService(() => ({ tenantId: 'tenant-a', items: [{ registryId: 'cam-0', siteId: 'site-a',
    rules: [{ ruleId: 'rule-a', name: ruleName, geometryId: 'geometry-a' }], geometries: [{ geometryId: 'geometry-a', name: areaName }] }] }));
  const first = (await service.enrichAlertPresentation([row], 'tenant-a'))[0];
  ruleName = '  rule_code-like  '; areaName = 'Area-Name_With-Full-Hyphens';
  const renamed = (await service.enrichAlertPresentation([row], 'tenant-a'))[0];
  expect(first.presentation).toMatchObject({ ruleName: 'Original current rule', drawingAreaName: 'Original drawn area', zoneName: 'Inventory zone' });
  expect(renamed.presentation).toMatchObject({ ruleName, drawingAreaName: areaName, zoneName: 'Inventory zone' });
  expect(row.ruleName).toBe('Stale stored rule');
});

it.each(['missing', 'deleted', 'lookup failure'])('does not reuse stale rule or area names after a %s owner result', async (result) => {
  const { service, row } = drawingPresentationService(() => result === 'lookup failure' ? new Error('private owner failure')
    : { tenantId: 'tenant-a', items: result === 'missing' ? [] : [{ registryId: 'cam-0', siteId: 'site-a', rules: [], geometries: [] }] });
  const [projected] = await service.enrichAlertPresentation([row], 'tenant-a');
  expect(projected.ruleName).toBeUndefined();
  expect(projected.presentation.ruleName).toBeUndefined();
  expect(projected.presentation.drawingAreaName).toBeUndefined();
  expect(projected.presentation.zoneName).toBe('Inventory zone');
});

it('resolves a configured inventory-zone alert label independently of the drawn geometry identity', async () => {
  const { service, row } = drawingPresentationService(() => ({ tenantId: 'tenant-a', items: [] }));
  service.alertTypes.list.mockResolvedValue([{
    key: 'ai_rule_restricted_presence', label: 'Configured restricted label', scope: { zones: ['zone-a'] },
  }]);
  const [projected] = await service.enrichAlertPresentation([{ ...row, zoneId: 'geometry-a' }], 'tenant-a');
  expect(projected.presentation.typeLabel).toBe('Configured restricted label');
});

it.each(['foreign tenant', 'foreign registry', 'foreign site', 'duplicate registry', 'duplicate rule', 'duplicate geometry', 'invalid schema'])('rejects a %s Drawing response before projecting names', async (defect) => {
  const item = { registryId: 'cam-0', siteId: 'site-a', rules: [{ ruleId: 'rule-a', name: 'Untrusted rule' }],
    geometries: [{ geometryId: 'geometry-a', name: 'Untrusted area' }] };
  const response: any = { tenantId: 'tenant-a', items: [item] };
  if (defect === 'foreign tenant') response.tenantId = 'tenant-b';
  if (defect === 'foreign registry') item.registryId = 'foreign-camera';
  if (defect === 'foreign site') item.siteId = 'foreign-site';
  if (defect === 'duplicate registry') response.items.push(item);
  if (defect === 'duplicate rule') item.rules.push(item.rules[0]);
  if (defect === 'duplicate geometry') item.geometries.push(item.geometries[0]);
  if (defect === 'invalid schema') delete response.items[0].rules;
  const { service, row } = drawingPresentationService(() => response);
  const [projected] = await service.enrichAlertPresentation([row], 'tenant-a');
  expect(projected.presentation.ruleName).toBeUndefined();
  expect(projected.presentation.drawingAreaName).toBeUndefined();
});

it('reads Drawing once per 100 unique authorized cameras rather than once per alert', async () => {
  const { service, send, row } = drawingPresentationService((request) => ({ tenantId: request.tenantId,
    items: request.registryIds.map((registryId) => ({ registryId, siteId: 'site-a', rules: [{ ruleId: 'rule-a', name: 'Current rule' }],
      geometries: [{ geometryId: 'geometry-a', name: 'Current area' }] })),
  }), 205);
  const rows = Array.from({ length: 410 }, (_, index) => ({ ...row, cameraId: `cam-${index % 205}` }));
  rows.push({ ...row, tenantId: 'tenant-b' }, { ...row, cameraId: 'missing-camera' }, { ...row, siteId: 'foreign-site' });
  const projected = await service.enrichAlertPresentation(rows, 'tenant-a');
  const calls = send.mock.calls.filter(([pattern]) => pattern.cmd === 'drawing-presentation.list');
  expect(calls).toHaveLength(Math.ceil(205 / 100));
  expect(calls.map(([, request]) => request.registryIds.length)).toEqual([100, 100, 5]);
  expect(new Set(calls.flatMap(([, request]) => request.registryIds)).size).toBe(205);
  expect(calls.every(([, request]) => request.tenantId === 'tenant-a')).toBe(true);
  expect(projected.slice(-3).every((value: any) => value.presentation.ruleName === undefined && value.presentation.drawingAreaName === undefined)).toBe(true);
});

it('limits internal alert ID recovery while preserving tenant, site and camera predicates', async () => {
  const countDocuments = jest.fn().mockResolvedValue(0);
  const find = jest.fn(() => ({ sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) }));
  const service = Object.assign(Object.create(AppService.prototype), { alertModel: { countDocuments, find } }) as AppService;
  sourceOnlyIncidentReadFixture(service);
  await service.list({ page: 1, limit: 100, alertIds: ['event-a', 'event-b'], cameraIds: ['cam-a'], siteId: 'site-a' }, 'tenant-a');
  expect(find).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', siteId: 'site-a', cameraId: { $in: ['cam-a'] },
    $and: [{ $or: [{ id: { $in: ['event-a', 'event-b'] } }, { _id: { $in: [] } }] }] }));
  await expect(service.list({ page: 1, limit: 100, alertIds: Array(101).fill('event-a'), cameraIds: ['cam-a'] }, 'tenant-a')).rejects.toThrow('At most 100');
  expect(find).toHaveBeenCalledTimes(1);
});

it('decorates retained v1 journal replay from one tenant-scoped batch without rewriting its native facts', async () => {
  const event = { sourceEventId: 'event-a', revision: 9, cameraId: 'cam-a', occurredAt: 123 };
  const page = { events: [event], highWatermark: 9, nextCursor: 9 };
  const find = jest.fn(() => ({ select: () => ({ limit: () => ({ lean: () => ({ exec: async () => [{ id: 'event-a', payload: { title: 'TEST REPLAY — recorded validation' } }] }) }) }) }));
  const service = Object.assign(Object.create(AppService.prototype), { alertModel: { find },
    incidentJournal: { readPage: jest.fn(async () => page) } }) as any;
  const result = await service.readIncidentJournalPage('tenant-a', 8, 1, 9);
  expect(result.events).toEqual([{ ...event, testReplay: true }]);
  expect(find).toHaveBeenCalledTimes(1);
  expect(find).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a' }));
  expect(event).not.toHaveProperty('testReplay');
  expect(result.nextCursor).toBe(9);
});

it('logs only slow incident-list stage costs without identifiers or a fast-path JSON pass', async () => {
  let clock = 0;
  let increment = 1;
  const monotonic = jest
    .spyOn(performance, 'now')
    .mockImplementation(() => (clock += increment));
  const serialize = jest.spyOn(JSON, 'stringify');
  const warn = jest.fn();
  const service = Object.assign(Object.create(AppService.prototype), {
    logger: { warn },
    incidentModel: {
      countDocuments: () => ({ exec: async () => 0 }),
      find: () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({ lean: () => ({ exec: async () => [] }) }),
          }),
        }),
      }),
    },
  }) as AppService;
  sourceOnlyIncidentReadFixture(service);
  try {
    const query = {
      page: 1,
      limit: 50,
      cameraIds: ['private-camera'],
      siteId: 'private-site',
    };
    await service.listIncidents(query, 'private-tenant', 'trusted-request-1');
    expect(warn).not.toHaveBeenCalled();
    expect(serialize).not.toHaveBeenCalled();
    increment = 100;
    const response = await service.listIncidents(
      query,
      'private-tenant',
      'trusted-request-1',
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(serialize).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'alerts.incidents.list.slow',
        requestId: 'trusted-request-1',
        projection: 'full',
        returnedRows: 0,
        enrichmentRows: 0,
        countMs: expect.any(Number),
        pageMs: expect.any(Number),
        mapMs: expect.any(Number),
        responseJsonBytes: Buffer.byteLength(serialize.mock.results[0].value),
      }),
    );
    const diagnostic = serialize.mock.results[0].value as string;
    expect(diagnostic).not.toContain('private-');
    expect(response).toEqual({
      data: [],
      meta: { page: 1, limit: 50, total: 0 },
    });
    expect(warn.mock.calls[0][0]).not.toHaveProperty('tenantId');
    expect(warn.mock.calls[0][0]).not.toHaveProperty('cameraId');
  } finally {
    serialize.mockRestore();
    monotonic.mockRestore();
  }
});

it('scopes a Watchlist alert deep link to its exact tenant event', async () => {
  const row = {
    id: 'alert-watchlist-1',
    tenantId: 'tenant-a',
    cameraId: 'cam-a',
    ts: 1_780_000_000_000,
    type: 'watchlist_match',
    category: 'suspicious',
    severity: 'critical',
    payload: {},
  };
  const countDocuments = jest.fn().mockResolvedValue(1);
  const find = jest.fn(() => ({
    sort: () => ({
      skip: () => ({
        limit: () => ({
          lean: async () => [row],
        }),
      }),
    }),
  }));
  const service = Object.assign(Object.create(AppService.prototype), {
    alertModel: { countDocuments, find },
    resolveListMediaPath: jest.fn(() => undefined),
  }) as AppService;
  sourceOnlyIncidentReadFixture(service);

  await expect(
    service.list(
      { alertId: row.id, page: 1, limit: 50, view: 'events' },
      'tenant-a',
    ),
  ).resolves.toMatchObject({ data: [{ id: row.id }] });
  expect(countDocuments).toHaveBeenCalledWith({
    tenantId: 'tenant-a',
    $and: [{ $or: [{ id: row.id }] }],
  });
  expect(find).toHaveBeenCalledWith(
    expect.objectContaining({ tenantId: 'tenant-a' }),
  );
});

it.each(['site-O1', 'site-o1', 'foreign-site'])(
  'keeps exact site %s separate for event lists, statistics and grouped Analytics',
  async (siteId) => {
    const service = Object.create(AppService.prototype) as AppService;
    const countDocuments = jest.fn().mockResolvedValue(0);
    const find = jest.fn(() => ({
      sort: () => ({
        skip: () => ({ limit: () => ({ lean: async () => [] }) }),
      }),
    }));
    const aggregate = jest.fn().mockResolvedValue([{}]);
    Object.assign(service, { alertModel: { countDocuments, find, aggregate } });
    await service.list(
      { alertId: 'owned', siteId, page: 1, limit: 50, view: 'events' },
      'tenant-a',
    );
    expect(countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', siteId }),
    );
    const countIncidents = jest.fn(() => ({ exec: async () => 0 }));
    const findIncidents = jest.fn(() => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({ lean: () => ({ exec: async () => [] }) }),
        }),
      }),
    }));
    Object.assign(service, {
      incidentModel: { countDocuments: countIncidents, find: findIncidents },
      closeStaleIncidents: jest.fn(),
    });
    sourceOnlyIncidentReadFixture(service);
    await service.listIncidents({ siteId, page: 1, limit: 50 }, 'tenant-a');
    expect(countIncidents).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', siteId }),
    );
    await service.stats({ tenantId: 'tenant-a', siteId, from: 0, to: 100 });
    expect(aggregate.mock.calls[0][0][0].$match).toMatchObject({
      tenantId: 'tenant-a',
      siteId,
    });
    await service.incidentAnalytics({
      tenantId: 'tenant-a',
      cameraIds: ['cam-a'],
      siteId,
      from: 0,
      to: 100,
    });
    expect(aggregate.mock.calls[1][0][0].$match).toMatchObject({
      tenantId: 'tenant-a',
      siteId,
      cameraId: { $in: ['cam-a'] },
    });
  },
);

it('keeps missing and out-of-scope Alert detail identical without owner camera metadata', async () => {
  const cameraId = 'private-owner-camera-not-in-request';
  const id = 'guessed-alert';
  const row = { id, tenantId: 'tenant-a', cameraId, payload: {} };
  const findOne = jest.fn(() => ({
    lean: () => ({ exec: async (): Promise<typeof row | null> => row }),
  }));
  const service = Object.assign(Object.create(AppService.prototype), {
    alertModel: { findOne },
    resolveListMediaPath: jest.fn(() => undefined),
  }) as AppService;
  sourceOnlyIncidentReadFixture(service);

  const denied = [];
  for (const scope of [[], ['other-site-camera']]) {
    const error = await service
      .getAlertDetail(id, 'tenant-a', scope)
      .catch((value) => value);
    expect(error.getStatus()).toBe(404);
    expect(error.message).toBe('Alert not found');
    expect(JSON.stringify(error.getResponse())).not.toContain(cameraId);
    expect(JSON.stringify(error.getResponse())).not.toContain(id);
    denied.push(error.getResponse());
  }
  await expect(
    service.getAlertDetail(id, 'tenant-a', [cameraId]),
  ).resolves.toMatchObject({ id, cameraId });
  findOne.mockImplementation(() => ({
    lean: () => ({ exec: async () => null }),
  }));
  const missing = await service
    .getAlertDetail(id, 'tenant-a', [])
    .catch((value) => value);
  expect(missing.getStatus()).toBe(404);
  expect(denied).toEqual([missing.getResponse(), missing.getResponse()]);
  expect(findOne).toHaveBeenCalledWith({ id, tenantId: 'tenant-a' });
});

describe('incident reads preserve stored rows', () => {
  afterEach(() => jest.restoreAllMocks());

  it('serves maintained summary rows without event enrichment and preserves scope and full default reads', async () => {
    const row = {
      id: 'incident-a',
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraId: 'cam-a',
      status: 'closed',
      type: 'queue',
      lastSeenAt: 100,
      detectionCount: 1270,
      sourceEventIds: Array.from({ length: 1270 }, (_, i) => `event-${i}`),
      listProjection: {
        latestEvent: {
          id: 'event-last',
          tenantId: 'tenant-a',
          ts: 100,
          mongoId: '000000000000000000000002',
          payload: {
            summary: 'Queue summary',
            aiRule: {
              ruleId: 'rule-a',
              metrics: { queueDepth: 5 },
              thresholds: { queueDepthThreshold: 4 },
            },
          },
        },
      },
    };
    const before = JSON.stringify(row);
    const select = jest.fn();
    const find = jest.fn(() => ({
      select,
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: () => ({ exec: async () => [row] }),
          }),
        }),
      }),
    }));
    const aggregate = jest.fn(() => ({
      exec: async () => [
        {
          _id: row.id,
          alert: {
            id: 'event-last',
            payload: { summary: 'Queue summary', opaque: 'full event payload' },
          },
        },
      ],
    }));
    const service = Object.assign(Object.create(AppService.prototype), {
      incidentModel: { countDocuments: () => ({ exec: async () => 1 }), find },
      alertModel: { aggregate },
    }) as AppService;
  sourceOnlyIncidentReadFixture(service);
    const query = {
      page: 1,
      limit: 50,
      siteId: 'site-a',
      cameraIds: ['cam-a'],
    };
    const compact = await service.listIncidents(
      { ...query, projection: 'summary' },
      'tenant-a',
    );
    expect(find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraId: { $in: ['cam-a'] },
    });
    expect(select).toHaveBeenCalledWith('-sourceEventIds');
    expect(aggregate).not.toHaveBeenCalled();
    expect(compact).toMatchObject({
      meta: { page: 1, limit: 50, total: 1 },
      data: [
        {
          id: 'event-last',
          incidentId: 'incident-a',
          detectionCount: 1270,
          payload: {
            summary: 'Queue summary',
            aiRule: { ruleId: 'rule-a', metrics: { queueDepth: 5 } },
          },
        },
      ],
    });
    expect(compact.data[0]).not.toHaveProperty('sourceEventIds');
    expect(Buffer.byteLength(JSON.stringify(compact))).toBeLessThan(1000);
    const full = await service.listIncidents(query, 'tenant-a');
    expect(find).toHaveBeenLastCalledWith(
      { tenantId: 'tenant-a', siteId: 'site-a', cameraId: { $in: ['cam-a'] } },
      { listProjection: 0 },
    );
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(full.data[0].sourceEventIds).toHaveLength(1270);
    expect(full.data[0].payload).toEqual({
      summary: 'Queue summary',
      opaque: 'full event payload',
    });
    expect(JSON.stringify(row)).toBe(before);
  });

  it('keeps the indexed legacy event winner for summary reads without rewriting old rows', async () => {
    const row = {
      id: 'legacy-a',
      tenantId: 'tenant-a',
      cameraId: 'cam-a',
      type: 'queue',
      status: 'closed',
      lastSeenAt: 100,
      latestEventId: 'arrival-last',
      sourceEventIds: ['a', 'b'],
    };
    const select = jest.fn();
    const aggregate = jest.fn(() => ({
      exec: async () => [
        {
          _id: row.id,
          alert: {
            id: 'timestamp-id-winner',
            payload: {
              message: 'Readable summary',
              opaque: Array(1000).fill('raw'),
            },
          },
        },
      ],
    }));
    const service = Object.assign(Object.create(AppService.prototype), {
      incidentModel: {
        countDocuments: () => ({ exec: async () => 1 }),
        find: () => ({
          select,
          sort: () => ({
            skip: () => ({
              limit: () => ({ lean: () => ({ exec: async () => [row] }) }),
            }),
          }),
        }),
      },
      alertModel: { aggregate },
    }) as AppService;
  sourceOnlyIncidentReadFixture(service);
    const before = JSON.stringify(row);
    const result = await service.listIncidents(
      { page: 1, limit: 50, projection: 'summary', cameraIds: ['cam-a'] },
      'tenant-a',
    );
    expect(aggregate).toHaveBeenCalledWith([
      { $match: { tenantId: 'tenant-a', incidentId: { $in: ['legacy-a'] } } },
      { $sort: { incidentId: 1, ts: -1, _id: -1 } },
      { $group: { _id: '$incidentId', alert: { $first: '$$ROOT' } } },
    ]);
    expect(result.data[0]).toMatchObject({
      id: 'timestamp-id-winner',
      payload: { summary: 'Readable summary' },
    });
    expect(result.data[0].payload).not.toHaveProperty('opaque');
    expect(result.data[0]).not.toHaveProperty('sourceEventIds');
    expect(JSON.stringify(row)).toBe(before);
  });

  it('enriches only the scoped page in page order and keeps the separate image pointer', async () => {
    const stored = ['b', 'a'].map((id) => ({
      id,
      tenantId: 'tenant-a',
      cameraId: 'cam-a',
      siteId: 'site-a',
      status: 'closed',
      type: 'watchlist_match',
      lastSeenAt: 100,
      latestEventId: `arrival-${id}`,
      latestImageEventId: `image-${id}`,
      latestImageAt: 90,
    }));
    const before = JSON.stringify(stored);
    const sort = jest.fn();
    const skip = jest.fn();
    const limit = jest.fn();
    sort.mockReturnValue({ skip });
    skip.mockReturnValue({ limit });
    limit.mockReturnValue({ lean: () => ({ exec: async () => stored }) });
    const countDocuments = jest.fn(() => ({ exec: async () => 101 }));
    const find = jest.fn(() => ({ sort }));
    const aggregate = jest.fn(() => ({
      exec: async () =>
        ['a', 'b'].map((id) => ({
          _id: id,
          alert: { id: `newest-${id}`, payload: { selected: id } },
        })),
    }));
    const findImages = jest.fn(() => ({
      lean: () => ({
        exec: async () =>
          stored.map((row) => ({
            id: row.latestImageEventId,
            tenantId: row.tenantId,
            snapshotBucket: 'fixture',
            snapshotObjectKey: `tenants/${row.tenantId}/${row.id}.jpg`,
          })),
      }),
    }));
    const updateMany = jest.fn();
    const service = Object.assign(Object.create(AppService.prototype), {
      incidentModel: { countDocuments, find, updateMany },
      alertModel: { aggregate, find: findImages },
    }) as AppService;
  sourceOnlyIncidentReadFixture(service);
    const alertReadAllowedBuckets = jest
      .fn(Reflect.get(service, 'alertReadAllowedBuckets') as () => Set<string>)
      .mockReturnValue(new Set());
    Object.assign(service, { alertReadAllowedBuckets });
    const result = await service.listIncidents(
      { page: 2, limit: 50, siteId: 'site-a', cameraIds: ['cam-a'] },
      'tenant-a',
    );
    const filter = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraId: { $in: ['cam-a'] },
    };
    expect(countDocuments).toHaveBeenCalledWith(filter);
    expect(find).toHaveBeenCalledWith(filter, { listProjection: 0 });
    expect(sort).toHaveBeenCalledWith({ severityRank: -1, lastSeenAt: -1, _id: -1 });
    expect(skip).toHaveBeenCalledWith(50);
    expect(limit).toHaveBeenCalledWith(50);
    expect(aggregate).toHaveBeenCalledWith([
      { $match: { tenantId: 'tenant-a', incidentId: { $in: ['b', 'a'] } } },
      { $sort: { incidentId: 1, ts: -1, _id: -1 } },
      { $group: { _id: '$incidentId', alert: { $first: '$$ROOT' } } },
    ]);
    expect(findImages).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      $or: [{ id: { $in: ['image-b', 'image-a'] } }],
    });
    expect(result.meta).toEqual({ page: 2, limit: 50, total: 101 });
    expect(
      result.data.map((row) => [
        row.incidentId,
        row.id,
        row.latestImage?.sourceEventId,
      ]),
    ).toEqual([
      ['b', 'newest-b', 'image-b'],
      ['a', 'newest-a', 'image-a'],
    ]);
    expect(result.data[0].snapshotUrl).toBe(
      '/web-api/media/alerts/image-b/preview',
    );
    expect(result.data[0].payload).toEqual({ selected: 'b' });
    expect(updateMany).not.toHaveBeenCalled();
    expect(JSON.stringify(stored)).toBe(before);
    expect(AlertSchema.indexes()).toContainEqual([
      { tenantId: 1, incidentId: 1, ts: -1, _id: -1 },
      expect.objectContaining({ name: 'alerts_incident_latest_v1' }),
    ]);
  });

  it('projects quiet incidents as closed and filters their effective status without writing', async () => {
    const now = 1_790_000_000_000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const expired = {
      id: 'quiet',
      tenantId: 'tenant-a',
      cameraId: 'cam-a',
      status: 'active',
      lastSeenAt: now - 120_001,
      firstSeenAt: now - 130_000,
      type: 'watchlist_match',
      category: 'suspicious',
      severity: 'high',
      severityRank: 2,
      detectionCount: 1,
      ruleId: 'rule-a',
      activeMatchKey: 'quiet',
      alertTags: [],
      sourceEventIds: [],
    };
    const active = { ...expired, id: 'recent', lastSeenAt: now - 120_000 };
    const episode = { ...expired, id: 'episode', lifecycle: 'rule_episode' };
    const stored = [expired, active, episode];
    const before = JSON.stringify(stored);
    const countDocuments = jest.fn(() => ({ exec: async () => stored.length }));
    const find = jest.fn(() => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({ lean: () => ({ exec: async () => stored }) }),
        }),
      }),
    }));
    const updateMany = jest.fn(() => ({ exec: async () => ({}) }));
    const service = Object.assign(Object.create(AppService.prototype), {
      incidentModel: { countDocuments, find, updateMany },
      alertModel: { aggregate: () => ({ exec: async () => [] }) },
    }) as AppService;
  sourceOnlyIncidentReadFixture(service);
    const result = await service.listIncidents(
      { page: 1, limit: 50, cameraIds: ['cam-a'] },
      'tenant-a',
    );
    expect(result.data.map((row) => row.incidentStatus)).toEqual([
      'closed',
      'active',
      'active',
    ]);
    expect(JSON.stringify(stored)).toBe(before);
    expect(updateMany).not.toHaveBeenCalled();
    await service.listIncidents(
      { page: 1, limit: 50, cameraIds: ['cam-a'], status: 'closed' },
      'tenant-a',
    );
    expect(countDocuments).toHaveBeenLastCalledWith({
      tenantId: 'tenant-a',
      cameraId: { $in: ['cam-a'] },
      $and: [
        {
          $or: [
            { status: 'closed' },
            {
              status: 'active',
              lifecycle: { $ne: 'rule_episode' },
              lastSeenAt: { $lt: now - 120_000 },
            },
          ],
        },
      ],
    });
    await service.listIncidents(
      { page: 1, limit: 50, cameraIds: [], status: 'active' },
      'tenant-a',
    );
    expect(countDocuments).toHaveBeenLastCalledWith({
      tenantId: 'tenant-a',
      cameraId: { $in: [] },
      $and: [
        {
          status: 'active',
          $or: [
            { lifecycle: 'rule_episode' },
            { lastSeenAt: { $gte: now - 120_000 } },
          ],
        },
      ],
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('does not expire any incident before a detail camera denial', async () => {
    const now = 1_790_000_000_000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const stored = {
      id: 'private-incident',
      tenantId: 'tenant-a',
      cameraId: 'private-camera',
      status: 'active',
      lastSeenAt: now - 120_001,
    };
    const before = JSON.stringify(stored);
    const updateMany = jest.fn(() => ({ exec: async () => ({}) }));
    const findEvents = jest.fn(() => ({
      sort: () => ({ lean: () => ({ exec: async () => [] }) }),
    }));
    const service = Object.assign(Object.create(AppService.prototype), {
      incidentModel: {
        findOne: () => ({ lean: () => ({ exec: async () => stored }) }),
        updateMany,
      },
      alertModel: { find: findEvents },
    }) as AppService;
  sourceOnlyIncidentReadFixture(service);
    for (const cameras of [[], ['other-camera']]) {
      await expect(
        service.getIncidentDetail(stored.id, 'tenant-a', cameras),
      ).rejects.toMatchObject({ status: 404 });
    }
    expect(findEvents).not.toHaveBeenCalled();
    await expect(
      service.getIncidentDetail(stored.id, 'tenant-a', [stored.cameraId]),
    ).resolves.toMatchObject({ id: stored.id, status: 'closed' });
    expect(JSON.stringify(stored)).toBe(before);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('counts current and rule-episode incidents without updating the tenant', async () => {
    const now = 1_790_000_000_000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const find = jest.fn(() => ({
      select: () => ({
        lean: () => ({
          exec: async () => [{ cameraId: 'cam-a', lastSeenAt: now }],
        }),
      }),
    }));
    const updateMany = jest.fn(() => ({ exec: async () => ({}) }));
    const service = Object.assign(Object.create(AppService.prototype), {
      incidentModel: { find, updateMany },
    }) as AppService;
  sourceOnlyIncidentReadFixture(service);
    await expect(
      service.incidentCountsByCamera('tenant-a', [
        { cameraId: 'cam-a', dayStart: now - 86_400_000 },
      ]),
    ).resolves.toMatchObject({ counts: [{ cameraId: 'cam-a', count: 1 }] });
    expect(find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: { $in: ['cam-a'] },
      status: 'active',
      $or: [
        { lifecycle: 'rule_episode' },
        { lastSeenAt: { $gte: now - 120_000 } },
      ],
    });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
