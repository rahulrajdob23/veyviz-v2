/* eslint-disable @typescript-eslint/no-explicit-any */
import { AgentsService } from './agents.service';
import { CamerasService } from './cameras.service';
import { SitesService } from './sites.service';
import { ZonesService } from './zones.service';
import { BadRequestException } from '@nestjs/common';
import { cameraScopeUnitBoundary, fixtureAuthority } from './__fixtures__/camera-scope-command.fixture';

const emptyCohort = () => ({ find: jest.fn(() => ({ select: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), session: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) })) });

function createFindOneAndUpdateModel(result: Record<string, unknown> = {}) {
  const exec = jest.fn().mockResolvedValue(result);
  const lean = jest.fn().mockReturnValue({ exec });
  const findOneAndUpdate = jest.fn().mockReturnValue({ lean });
  const findOneExec = jest.fn().mockResolvedValue(null);
  const findOne = jest.fn().mockReturnValue({
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnValue({
      exec: findOneExec,
    }),
  });
  return {
    model: { findOneAndUpdate, findOne },
    findOneAndUpdate,
    findOne,
    findOneExec,
    lean,
    exec,
  };
}

describe('Tenant-safe upsert filters', () => {
  const topologySyncOutbox = {
    withTransaction: jest.fn().mockRejectedValue(new Error('unexpected unguarded transaction')),
    appendCameraUpsert: jest.fn().mockResolvedValue(undefined),
    appendCameraDelete: jest.fn().mockResolvedValue(undefined),
    appendSiteUpsert: jest.fn().mockResolvedValue(undefined),
    appendSiteDelete: jest.fn().mockResolvedValue(undefined),
    appendZoneUpsert: jest.fn().mockResolvedValue(undefined),
    appendZoneDelete: jest.fn().mockResolvedValue(undefined),
  };

  it('sites upsert uses { tenantId, id } filter', async () => {
    const siteStore = createFindOneAndUpdateModel({ id: 'site-1' });
    const boundary = cameraScopeUnitBoundary();
    const service = new SitesService(
      siteStore.model as any,
      emptyCohort() as any,
      emptyCohort() as any,
      {} as any,
      topologySyncOutbox as any,
      undefined, undefined, boundary.commands as never, boundary.remote as never,
    );

    await service.upsert({ id: 'site-1', name: 'HQ' }, 'tenant-a', undefined, undefined, { ...fixtureAuthority, expectedSite: { exists: false } });

    expect(siteStore.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'site-1', status: { $ne: 'archived' } },
      expect.any(Object),
      expect.objectContaining({ upsert: true }),
    );
  });

  it('agents create uses { tenantId, id } filter', async () => {
    const agentStore = createFindOneAndUpdateModel({ id: 'agent-1' });
    const boundary = cameraScopeUnitBoundary();
    const service = new AgentsService(agentStore.model as any, emptyCohort() as any, {} as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, topologySyncOutbox as never, boundary.commands as never, boundary.remote as never);

    await service.create({ id: 'agent-1', name: 'Floor 1', siteId: 'site-1' }, 'tenant-a', { ...fixtureAuthority, expectedAgentSite: null });

    expect(agentStore.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'agent-1' },
      expect.any(Object),
      expect.objectContaining({ upsert: true }),
    );
  });

  it('agents create rejects duplicate agent ids across tenants while MQTT/RTSP paths are agent-scoped', async () => {
    const agentStore = createFindOneAndUpdateModel({ id: 'agent-1' });
    agentStore.findOneExec.mockResolvedValueOnce({
      id: 'agent-1',
      tenantId: 'tenant-b',
    });
    const boundary = cameraScopeUnitBoundary();
    const service = new AgentsService(agentStore.model as any, emptyCohort() as any, {} as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never, topologySyncOutbox as never, boundary.commands as never, boundary.remote as never);

    await expect(
      service.create({ id: 'agent-1', name: 'Floor 1', siteId: 'site-1' }, 'tenant-a', { ...fixtureAuthority, expectedAgentSite: null }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(agentStore.findOne).toHaveBeenCalledWith(
      { id: 'agent-1', tenantId: { $ne: 'tenant-a' } },
      { id: 1, tenantId: 1 },
    );
    expect(agentStore.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('cameras upsert uses { tenantId, id } filter', async () => {
    const cameraStore = createFindOneAndUpdateModel({ id: 'cam-1' });
    const boundary = cameraScopeUnitBoundary();
    const service = new CamerasService(
      cameraStore.model as any,
      {
        upsert: jest.fn().mockResolvedValue(undefined),
        remove: jest.fn().mockResolvedValue(undefined),
      } as any,
      {
        requestProcessorRefresh: jest.fn().mockResolvedValue(undefined),
        requestRefresh: jest.fn().mockResolvedValue(undefined),
      } as any,
      {
        record: jest.fn().mockResolvedValue(undefined),
      } as any,
      topologySyncOutbox as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never, undefined, undefined, undefined, boundary.commands as never, boundary.remote as never);

    await service.upsert(
      {
        agentId: 'agent-1',
        cameraId: 'cam-1',
        siteId: 'site-1',
        name: 'Cam 1',
      },
      'tenant-a', 'system', {}, undefined, undefined, { ...fixtureAuthority, actorId: 'system' },
    );

    expect(cameraStore.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'agent-1-cam-1' },
      expect.any(Object),
      expect.objectContaining({ upsert: true }),
    );
  });

  it('zones upsert uses { tenantId, id } filter', async () => {
    const zoneStore = createFindOneAndUpdateModel({ id: 'zone-1' });
    const boundary = cameraScopeUnitBoundary();
    (zoneStore.model as any).find = jest.fn().mockReturnValue({
      session: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([]),
      }),
    });
    const service = new ZonesService(zoneStore.model as any, emptyCohort() as any, topologySyncOutbox as any, { assertActiveAgent: jest.fn().mockResolvedValue(undefined), assertActiveZone: jest.fn().mockResolvedValue(undefined) } as never, undefined, undefined, boundary.commands as never, boundary.remote as never);

    await service.upsert(
      {
        id: 'zone-1',
        floorId: 'floor-1',
        name: 'Zone 1',
        bounds: { x: 0, y: 0, width: 1, height: 1 },
      },
      'tenant-a', undefined, fixtureAuthority,
    );

    expect(zoneStore.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'zone-1' },
      expect.any(Object),
      expect.objectContaining({ upsert: true }),
    );
  });
});
