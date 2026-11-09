import { ConflictException } from '@nestjs/common';
import { ZonesService } from './zones.service';
import { cameraScopeUnitBoundary, fixtureAuthority } from './__fixtures__/camera-scope-command.fixture';

const bounds = { x: 0, y: 0, width: 0.1, height: 0.1 };

function fixture() {
  const rows: Record<string, Array<Record<string, any>>> = {
    zones: [{ _id: 'document-a', tenantId: 'tenant-a', id: 'zone-a', floorId: 'floor-a', name: 'Zone A', bounds }],
    agents: [{ tenantId: 'tenant-a', id: 'floor-a', siteId: 'site-a' }, { tenantId: 'tenant-a', id: 'floor-b', siteId: 'site-b' }],
    sites: [{ tenantId: 'tenant-a', id: 'site-a' }, { tenantId: 'tenant-a', id: 'site-b' }],
  };
  const matches = (row: Record<string, any>, filter: Record<string, any>) => Object.entries(filter).every(([key, value]) =>
    value && typeof value === 'object' && '$ne' in value ? row[key] !== value.$ne : row[key] === value);
  const model = (name: string) => ({ find: jest.fn((filter) => {
    const query = { limit: jest.fn().mockReturnThis(), session: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(),
      exec: jest.fn(async () => structuredClone(rows[name].filter((row) => matches(row, filter)))) };
    return query;
  }) });
  const zones = { ...model('zones'), findOneAndUpdate: jest.fn((filter, payload) => ({ lean: () => ({
    exec: async () => ({ ...filter, ...payload }),
  }) })) };
  const boundary = cameraScopeUnitBoundary();
  const { session } = boundary;
  const outbox = { withTransaction: jest.fn(async (_label, operation) => operation(session)), appendZoneUpsert: jest.fn() };
  const sites = { assertActiveAgent: jest.fn(), assertActiveZone: jest.fn() };
  const emptyCameraQuery = { select: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), session: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) };
  const service = new ZonesService(zones as never, { find: jest.fn().mockReturnValue(emptyCameraQuery) } as never, outbox as never, sites as never,
    model('agents') as never, model('sites') as never, boundary.commands as never, boundary.remote as never);
  const input = { id: ' ZONE A ', floorId: 'floor-b', name: 'Zone A', bounds };
  return { service, rows, zones, outbox, sites, session, input, boundary, emptyCameraQuery };
}

describe('ZonesService authorization snapshot binding', () => {
  it('uses the same normalized supplied or generated zone identity for authorization and persistence', async () => {
    const f = fixture();
    const scope = await f.service.resolveUpsertScope(f.input, 'tenant-a');
    expect(scope).toEqual({ id: 'zone-a', floorId: 'floor-b', siteId: 'site-b',
      current: { floorId: 'floor-a', siteId: 'site-a', documentId: 'document-a' } });
    await expect(f.service.upsert(f.input, 'tenant-a', scope, fixtureAuthority)).resolves.toMatchObject({ id: 'zone-a', floorId: 'floor-b' });
    expect(f.zones.findOneAndUpdate).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'zone-a' },
      expect.objectContaining({ id: 'zone-a', floorId: 'floor-b' }), expect.objectContaining({ session: f.session }));
    expect(f.sites.assertActiveAgent).toHaveBeenCalledWith('floor-b', 'tenant-a', f.session);
    expect(f.sites.assertActiveZone).toHaveBeenCalledWith('zone-a', 'tenant-a', true, f.session);
    expect(f.outbox.appendZoneUpsert).toHaveBeenCalledTimes(1);
    const generated = await f.service.resolveUpsertScope({ ...f.input, id: undefined, floorId: 'floor-a', name: 'My Zone' }, 'tenant-a');
    expect(generated).toEqual({ id: 'floor-a-my-zone', floorId: 'floor-a', siteId: 'site-a' });
  });

  it.each(['existing-parent', 'destination-site', 'source-site', 'delete', 'replacement', 'appearance'])
    ('rejects a concurrent %s change before any zone or outbox write', async (change) => {
      const f = fixture();
      if (change === 'appearance') f.rows.zones = [];
      const scope = await f.service.resolveUpsertScope(f.input, 'tenant-a');
      if (change === 'existing-parent') f.rows.zones[0].floorId = 'floor-b';
      if (change === 'destination-site') f.rows.agents[1].siteId = 'site-a';
      if (change === 'source-site') f.rows.agents[0].siteId = 'site-b';
      if (change === 'delete') f.rows.zones = [];
      if (change === 'replacement') f.rows.zones[0]._id = 'replacement-document';
      if (change === 'appearance') f.rows.zones.push({ _id: 'new-document', tenantId: 'tenant-a', id: 'zone-a', floorId: 'floor-a', bounds });
      await expect(f.service.upsert(f.input, 'tenant-a', scope, fixtureAuthority)).rejects.toBeInstanceOf(ConflictException);
      expect(f.zones.findOneAndUpdate).not.toHaveBeenCalled(); expect(f.outbox.appendZoneUpsert).not.toHaveBeenCalled();
    });

  it.each(['foreign-floor', 'unknown-floor', 'ambiguous-floor', 'archived-site', 'foreign-site', 'ambiguous-site', 'ambiguous-zone'])
    ('denies %s native references before authorization can use them', async (change) => {
      const f = fixture();
      if (change === 'foreign-floor') f.rows.agents[1].tenantId = 'tenant-b';
      if (change === 'unknown-floor') f.rows.agents.pop();
      if (change === 'ambiguous-floor') f.rows.agents.push({ ...f.rows.agents[1] });
      if (change === 'archived-site') f.rows.sites[1].status = 'archived';
      if (change === 'foreign-site') f.rows.sites[1].tenantId = 'tenant-b';
      if (change === 'ambiguous-site') f.rows.sites.push({ ...f.rows.sites[1] });
      if (change === 'ambiguous-zone') f.rows.zones.push({ ...f.rows.zones[0] });
      await expect(f.service.resolveUpsertScope(f.input, 'tenant-a')).rejects.toBeInstanceOf(ConflictException);
      expect(f.zones.findOneAndUpdate).not.toHaveBeenCalled(); expect(f.outbox.appendZoneUpsert).not.toHaveBeenCalled();
    });

  it('preserves authorized new and same-parent edits', async () => {
    const f = fixture();
    const input = { ...f.input, floorId: 'floor-a' };
    const scope = await f.service.resolveUpsertScope(input, 'tenant-a');
    await expect(f.service.upsert(input, 'tenant-a', scope, fixtureAuthority)).resolves.toMatchObject({ id: 'zone-a', floorId: 'floor-a' });
    const fresh = { ...input, id: 'new-zone', bounds: { ...bounds, x: 0.2 } };
    const freshScope = await f.service.resolveUpsertScope(fresh, 'tenant-a');
    expect(freshScope.current).toBeUndefined();
    await expect(f.service.upsert(fresh, 'tenant-a', freshScope, fixtureAuthority)).resolves.toMatchObject({ id: 'new-zone', floorId: 'floor-a' });
  });

  it('requires an owner transaction and maps a competing insert to conflict', async () => {
    const f = fixture();
    const scope = await f.service.resolveUpsertScope(f.input, 'tenant-a');
    f.boundary.commands.apply.mockImplementationOnce(async (_block, _authorize, _cohort, mutation) => { await mutation(null as never); });
    await expect(f.service.upsert(f.input, 'tenant-a', scope, fixtureAuthority)).rejects.toThrow('requires an owner transaction');
    expect(f.zones.findOneAndUpdate).not.toHaveBeenCalled();
    f.boundary.commands.apply.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: 11000 }));
    await expect(f.service.upsert(f.input, 'tenant-a', scope, fixtureAuthority)).rejects.toBeInstanceOf(ConflictException);
    expect(f.outbox.appendZoneUpsert).not.toHaveBeenCalled();
  });
  it('fails closed without the current authority before zone mutation', async () => {
    const f = fixture();
    const scope = await f.service.resolveUpsertScope(f.input, 'tenant-a');
    await expect(f.service.upsert(f.input, 'tenant-a', scope)).rejects.toThrow('Zone authority unavailable');
    expect(f.zones.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('refuses moving a zone with dependent cameras before any zone or outbox write', async () => {
    const f = fixture();
    const scope = await f.service.resolveUpsertScope(f.input, 'tenant-a');
    f.emptyCameraQuery.exec.mockResolvedValue([{ id: 'camera-a' }]);
    await expect(f.service.upsert(f.input, 'tenant-a', scope, fixtureAuthority)).rejects.toThrow('Move cameras before moving their zone');
    expect(f.zones.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.outbox.appendZoneUpsert).not.toHaveBeenCalled();
  });
});
