import type { Model } from 'mongoose';
import type { AgentEntity } from '../models/agent.model';
import type { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import type { ZoneEntity } from '../models/zone.model';
import { SitesService } from './sites.service';
import type { TopologySyncOutboxService } from './topology-sync-outbox.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

describe('SitesService owner contract', () => {
  it('returns tenant-bearing site rows from the requested tenant only', async () => {
    const site = {
      id: 'site-a',
      tenantId: 'tenant-a',
      name: 'Site A',
      groupId: 'group-a',
    } as SiteEntity;
    const siteModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([site]),
      }),
    } as unknown as Model<SiteEntity>;
    const service = new SitesService(
      siteModel,
      {} as Model<AgentEntity>,
      {} as Model<CameraEntity>,
      {} as Model<ZoneEntity>,
      {} as TopologySyncOutboxService,
    );

    await expect(service.list('tenant-a')).resolves.toEqual({
      data: [
        {
          id: 'site-a',
          tenantId: 'tenant-a',
          name: 'Site A',
          groupId: 'group-a',
        },
      ],
    });
    expect(siteModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });
});

describe('SitesService reporting-time policy', () => {
  const actor = { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' as const };
  const settings = {
    ianaTimezone: 'Asia/Kolkata',
    businessDayStartsAt: '07:00',
    boundaryDisambiguation: 'reject',
    expectedPolicyVersion: 0,
  };
  const oldPolicy = {
    contractVersion: 'site.business-time.v1' as const,
    tenantId: 'tenant-a',
    siteId: 'site-a',
    version: 4,
    ianaTimezone: 'UTC',
    businessDayStartsAt: '00:00',
    boundaryDisambiguation: 'reject' as const,
    source: 'admin_confirmed' as const,
    confirmedBy: 'earlier-admin',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
  };
  const input = (reportingTime: unknown = settings) => ({
    id: 'site-a',
    name: 'Site A',
    reportingTime,
  });

  function setup(existing: SiteEntity | null = null) {
    const session = { fixture: 'owner-session' };
    const read = {
      session: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(existing),
    };
    const write = { lean: jest.fn().mockReturnThis(), exec: jest.fn() };
    const siteModel = {
      findOne: jest.fn().mockReturnValue(read),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, update) => {
        write.exec.mockResolvedValue({ ...existing, ...update.$set });
        return write;
      }),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(existing ? [existing] : []),
      }),
    };
    const outbox = {
      withTransaction: jest.fn().mockImplementation((_label, action) => action(session)),
      appendSiteUpsert: jest.fn().mockResolvedValue(undefined),
    };
    const service = new SitesService(
      siteModel as unknown as Model<SiteEntity>,
      {} as Model<AgentEntity>,
      {} as Model<CameraEntity>,
      {} as Model<ZoneEntity>,
      outbox as unknown as TopologySyncOutboxService,
    );
    return { service, siteModel, read, write, session, outbox };
  }

  afterEach(() => jest.useRealTimers());

  it('creates the first strict policy with owner time, trusted actor and version one in the owner transaction', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-06T00:00:00Z'));
    const { service, siteModel, read, session, outbox } = setup();
    const result = await service.upsert(input(), 'tenant-a', actor);
    expect(result.reportingTimePolicy).toEqual({
      contractVersion: 'site.business-time.v1',
      tenantId: 'tenant-a',
      siteId: 'site-a',
      version: 1,
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      boundaryDisambiguation: 'reject',
      source: 'admin_confirmed',
      confirmedBy: 'admin-a',
      effectiveFrom: '2026-09-06T00:00:00.000Z',
    });
    expect(result.timezone).toBe('Asia/Kolkata');
    expect(siteModel.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'site-a' });
    expect(read.session).toHaveBeenCalledWith(session);
    expect(siteModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'site-a', status: { $ne: 'archived' }, 'reportingTimePolicy.version': { $exists: false } },
      { $set: expect.objectContaining({ reportingTimePolicy: result.reportingTimePolicy }) },
      expect.objectContaining({ session, upsert: true, runValidators: true }),
    );
    expect(outbox.appendSiteUpsert).toHaveBeenCalledWith(
      session,
      'tenant-a',
      expect.objectContaining({ reportingTimePolicy: result.reportingTimePolicy }),
    );
  });

  it('increments an existing policy only with its expected version and returns the current timezone alias', async () => {
    const { service, siteModel } = setup({
      id: 'site-a',
      tenantId: 'tenant-a',
      name: 'Site A',
      reportingTimePolicy: oldPolicy,
    });
    const result = await service.upsert(
      input({ ...settings, expectedPolicyVersion: 4 }),
      'tenant-a',
      actor,
      'site-a',
    );
    expect(result.reportingTimePolicy?.version).toBe(5);
    expect(result.reportingTimePolicy?.confirmedBy).toBe('admin-a');
    expect(siteModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'site-a', status: { $ne: 'archived' }, 'reportingTimePolicy.version': 4 },
      expect.any(Object),
      expect.objectContaining({ upsert: false }),
    );
  });

  it('preserves the entire policy when a normal site edit omits reporting time', async () => {
    const existing = {
      id: 'site-a',
      tenantId: 'tenant-a',
      name: 'Old name',
      reportingTimePolicy: oldPolicy,
    };
    const { service, siteModel } = setup(existing);
    const result = await service.upsert(
      { id: 'site-a', name: 'Renamed' },
      'tenant-a',
      undefined,
      'site-a',
    );
    expect(result.reportingTimePolicy).toEqual(oldPolicy);
    expect(result.timezone).toBe('UTC');
    expect(siteModel.findOne).not.toHaveBeenCalled();
    expect(siteModel.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty(
      'reportingTimePolicy',
    );
    await expect(service.list('tenant-a')).resolves.toEqual({
      data: [expect.objectContaining({ reportingTimePolicy: oldPolicy, timezone: 'UTC' })],
    });
  });

  it.each(['Site A', 'Renamed'])(
    'preserves policy attribution and version when saving unchanged settings with name %s',
    async (name) => {
      const { service, siteModel } = setup({
        id: 'site-a',
        tenantId: 'tenant-a',
        name: 'Site A',
        reportingTimePolicy: oldPolicy,
      });
      const result = await service.upsert(
        {
          id: 'site-a',
          name,
          reportingTime: {
            ianaTimezone: oldPolicy.ianaTimezone,
            businessDayStartsAt: oldPolicy.businessDayStartsAt,
            boundaryDisambiguation: oldPolicy.boundaryDisambiguation,
            expectedPolicyVersion: oldPolicy.version,
          },
        },
        'tenant-a',
        actor,
        'site-a',
      );
      expect(result.name).toBe(name);
      expect(result.reportingTimePolicy).toEqual(oldPolicy);
      expect(siteModel.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty(
        'reportingTimePolicy',
      );
      expect(siteModel.findOneAndUpdate.mock.calls[0][0]['reportingTimePolicy.version']).toBe(4);
    },
  );

  it.each([
    undefined,
    { ...actor, id: '' },
    { ...actor, tenantId: 'tenant-b' },
    { ...actor, principalType: 'device' as const },
  ])('rejects a missing, wrong-tenant or machine actor before writing', async (candidate) => {
    const { service, outbox } = setup();
    await expect(service.upsert(input(), 'tenant-a', candidate)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(outbox.withTransaction).not.toHaveBeenCalled();
  });

  it.each(['confirmedBy', 'effectiveFrom', 'version', 'source', 'tenantId', 'siteId'])(
    'rejects client-owned %s attribution in reporting input',
    async (field) => {
      const { service, outbox } = setup();
      await expect(
        service.upsert(input({ ...settings, [field]: 'forged' }), 'tenant-a', actor),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(outbox.withTransaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ianaTimezone: 'Bad/Zone' },
    { businessDayStartsAt: '24:00' },
    { expectedPolicyVersion: -1 },
    { expectedPolicyVersion: Number.MAX_SAFE_INTEGER },
  ])('rejects invalid time settings or unsafe version without persistence', async (patch) => {
    const { service, outbox } = setup();
    await expect(
      service.upsert(input({ ...settings, ...patch }), 'tenant-a', actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(outbox.withTransaction).not.toHaveBeenCalled();
  });

  it('rejects stale edits without changing the site or writing an outbox event', async () => {
    const { service, siteModel, outbox } = setup({
      id: 'site-a',
      tenantId: 'tenant-a',
      name: 'Site A',
      reportingTimePolicy: oldPolicy,
    });
    await expect(service.upsert(input(), 'tenant-a', actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(siteModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(outbox.appendSiteUpsert).not.toHaveBeenCalled();
  });

  it('rejects a concurrent compare-and-set loss instead of inserting another policy', async () => {
    const { service, siteModel, outbox } = setup({
      id: 'site-a',
      tenantId: 'tenant-a',
      name: 'Site A',
      reportingTimePolicy: oldPolicy,
    });
    siteModel.findOneAndUpdate.mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(
      service.upsert(input({ ...settings, expectedPolicyVersion: 4 }), 'tenant-a', actor),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(siteModel.findOneAndUpdate.mock.calls[0][0]['reportingTimePolicy.version']).toBe(4);
    expect(outbox.appendSiteUpsert).not.toHaveBeenCalled();
  });

  it('maps a competing first-create unique-key failure to a conflict', async () => {
    const { service, siteModel } = setup();
    siteModel.findOneAndUpdate.mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockRejectedValue({ code: 11000 }),
    });
    await expect(service.upsert(input(), 'tenant-a', actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('does not upsert an absent PUT target or accept a different body id', async () => {
    const { service, siteModel } = setup();
    await expect(service.upsert(input(), 'tenant-a', actor, 'missing-site')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.upsert(input(), 'tenant-a', actor, 'site-a')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(siteModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects body tenant or stored policy scope substitution', async () => {
    const { service, siteModel } = setup({
      id: 'site-a',
      tenantId: 'tenant-a',
      name: 'Site A',
      reportingTimePolicy: { ...oldPolicy, tenantId: 'tenant-b' },
    });
    await expect(
      service.upsert({ ...input(), tenantId: 'tenant-b' }, 'tenant-a', actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.upsert(input({ ...settings, expectedPolicyVersion: 4 }), 'tenant-a', actor),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(siteModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('requires a transaction and does not return success when outbox commit fails', async () => {
    const { service, outbox, siteModel } = setup();
    outbox.withTransaction.mockImplementationOnce((_label, action) => action(null));
    await expect(service.upsert(input(), 'tenant-a', actor)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(siteModel.findOneAndUpdate).not.toHaveBeenCalled();
    outbox.appendSiteUpsert.mockRejectedValueOnce(new Error('outbox failure'));
    await expect(service.upsert(input(), 'tenant-a', actor)).rejects.toThrow('outbox failure');
  });
});
