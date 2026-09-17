import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { SiteOperatorFactConfigurationInput } from '@veyviz/contracts/dist/operator-facts';
import type { CameraEntity } from '../models/camera.model';
import type { SiteOperatorFactConfigurationEntity } from '../models/site-operator-fact-configuration.model';
import type { SiteEntity } from '../models/site.model';
import { SiteOperatorFactConfigurationService } from './site-operator-fact-configuration.service';

const now = '2026-09-05T02:00:00.000Z';
const opening = '2026-09-05T01:30:00.000Z';
const actor = { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' as const };
const policy = {
  contractVersion: 'site.business-time.v1' as const,
  tenantId: 'tenant-a',
  siteId: 'site-a',
  version: 3,
  ianaTimezone: 'Asia/Kolkata',
  businessDayStartsAt: '07:00',
  boundaryDisambiguation: 'reject' as const,
  source: 'admin_confirmed' as const,
  effectiveFrom: '2026-09-01T01:30:00.000Z',
  confirmedBy: 'admin-a',
};
const site: SiteEntity = {
  id: 'site-a',
  tenantId: 'tenant-a',
  name: 'Example Mall',
  reportingTimePolicy: policy,
};
const input = (
  patch: Partial<SiteOperatorFactConfigurationInput> = {},
): SiteOperatorFactConfigurationInput => ({
  expectedConfigurationRevision: 0,
  expectedTimePolicyVersion: 3,
  directAreas: [
    { cameraId: 'food-camera', areaId: 'food-court', label: 'Food Court' },
    { cameraId: 'atrium-camera', areaId: 'atrium', label: 'Atrium' },
  ],
  boundarySets: [
    {
      id: 'exterior-doors',
      label: 'Exterior doors',
      assignments: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
      completeExteriorCoverage: true,
      nonOverlapping: true,
      openingBaseline: { value: 0, asOf: opening },
    },
  ],
  ...patch,
});

function stored(
  patch: Partial<SiteOperatorFactConfigurationEntity> = {},
): SiteOperatorFactConfigurationEntity {
  const body = input();
  return {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    configurationRevision: 1,
    supersedesRevision: null,
    timePolicyVersion: 3,
    directAreas: body.directAreas,
    boundarySets: body.boundarySets.map((set) => ({
      ...set,
      openingBaseline: { ...set.openingBaseline, asOf: new Date(set.openingBaseline.asOf) },
    })),
    approvedBy: 'admin-a',
    approvedAt: new Date(now),
    approvalRequestId: 'request-a',
    ...patch,
  };
}

function readQuery<T>(value: T, sortable = false) {
  const query = {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
  if (!sortable) delete (query as Partial<typeof query>).sort;
  return query;
}

function setup(configuration: SiteOperatorFactConfigurationEntity | null = null) {
  const siteRead = readQuery(site);
  const configurationRead = readQuery(configuration, true);
  const cameraRead = readQuery([
    { id: 'food-camera', tenantId: 'tenant-a', siteId: 'site-a' },
    { id: 'atrium-camera', tenantId: 'tenant-a', siteId: 'site-a' },
    { id: 'door-camera', tenantId: 'tenant-a', siteId: 'site-a' },
  ]);
  const siteModel = { findOne: jest.fn().mockReturnValue(siteRead) };
  const configurationModel = {
    findOne: jest.fn().mockReturnValue(configurationRead),
    create: jest.fn().mockResolvedValue({}),
  };
  const cameraModel = { find: jest.fn().mockReturnValue(cameraRead) };
  return {
    service: new SiteOperatorFactConfigurationService(
      configurationModel as unknown as Model<SiteOperatorFactConfigurationEntity>,
      siteModel as unknown as Model<SiteEntity>,
      cameraModel as unknown as Model<CameraEntity>,
    ),
    siteModel,
    siteRead,
    configurationModel,
    configurationRead,
    cameraModel,
    cameraRead,
  };
}

describe('SiteOperatorFactConfigurationService', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(now)));
  afterEach(() => jest.useRealTimers());

  it('returns missing setup as unavailable without inventing areas, doors or a baseline', async () => {
    const f = setup();
    await expect(f.service.readAdmin('tenant-a', 'site-a')).resolves.toEqual({
      data: {
        status: 'unavailable',
        tenantId: 'tenant-a',
        siteId: 'site-a',
        siteLabel: 'Example Mall',
        configurationRevision: 0,
        timePolicyVersion: 3,
        directAreas: [],
        boundarySets: [],
        reason: 'operator_fact_configuration_missing',
      },
    });
    await expect(f.service.ownerSnapshot('tenant-a', 'site-a')).resolves.toEqual({
      authority: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        siteLabel: 'Example Mall',
        policy,
        areas: [],
        boundarySets: [],
      },
      approvals: [],
    });
  });

  it('saves a zero opening baseline as an immutable first approval and reads the owner shape', async () => {
    const f = setup();
    const result = await f.service.save('tenant-a', 'site-a', input(), actor, 'request-a');
    expect(result).toEqual({
      data: {
        status: 'configured',
        tenantId: 'tenant-a',
        siteId: 'site-a',
        siteLabel: 'Example Mall',
        configurationRevision: 1,
        timePolicyVersion: 3,
        directAreas: input().directAreas,
        boundarySets: input().boundarySets,
        approval: {
          source: 'operator_confirmed',
          confirmedBy: 'admin-a',
          confirmedAt: now,
          requestId: 'request-a',
        },
      },
    });
    expect(f.configurationModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        configurationRevision: 1,
        supersedesRevision: null,
        timePolicyVersion: 3,
        approvedBy: 'admin-a',
        approvedAt: new Date(now),
        boundarySets: [
          expect.objectContaining({
            completeExteriorCoverage: true,
            nonOverlapping: true,
            openingBaseline: { value: 0, asOf: new Date(opening) },
          }),
        ],
      }),
    );
    expect(f.cameraModel.find).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        id: { $in: ['food-camera', 'atrium-camera', 'door-camera'] },
      },
      { _id: 0, id: 1, tenantId: 1, siteId: 1 },
    );

    const owner = setup(stored());
    await expect(owner.service.ownerSnapshot('tenant-a', 'site-a')).resolves.toEqual({
      authority: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        siteLabel: 'Example Mall',
        policy,
        areas: input().directAreas,
        boundarySets: [
          {
            id: 'exterior-doors',
            label: 'Exterior doors',
            assignments: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
          },
        ],
      },
      approvals: [
        {
          tenantId: 'tenant-a',
          siteId: 'site-a',
          source: 'operator_confirmed',
          confirmedBy: 'admin-a',
          confirmedAt: now,
          timePolicyVersion: 3,
          boundarySetId: 'exterior-doors',
          assignments: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
          completeExteriorCoverage: true,
          nonOverlapping: true,
          openingBaseline: { value: 0, asOf: opening },
        },
      ],
    });
  });

  it('creates the next revision only from the version the administrator reviewed', async () => {
    const current = stored({ configurationRevision: 4, supersedesRevision: 3 });
    const f = setup(current);
    await expect(
      f.service.save('tenant-a', 'site-a', input({ expectedConfigurationRevision: 3 }), actor),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.configurationModel.create).not.toHaveBeenCalled();

    await f.service.save('tenant-a', 'site-a', input({ expectedConfigurationRevision: 4 }), actor);
    expect(f.configurationModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ configurationRevision: 5, supersedesRevision: 4 }),
    );
  });

  it('maps a concurrent same-revision insert to a reload conflict', async () => {
    const f = setup();
    f.configurationModel.create.mockRejectedValue({ code: 11000 });
    await expect(f.service.save('tenant-a', 'site-a', input(), actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rejects baselines outside the active reporting-time policy and the wrong reviewed version', async () => {
    const f = setup();
    await expect(
      f.service.save(
        'tenant-a',
        'site-a',
        input({
          boundarySets: [
            {
              ...input().boundarySets[0],
              openingBaseline: { value: 0, asOf: '2026-09-05T02:00:01.000Z' },
            },
          ],
        }),
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      f.service.save(
        'tenant-a',
        'site-a',
        input({
          boundarySets: [
            {
              ...input().boundarySets[0],
              openingBaseline: { value: 0, asOf: '2026-08-31T01:30:00.000Z' },
            },
          ],
        }),
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      f.service.save('tenant-a', 'site-a', input({ expectedTimePolicyVersion: 2 }), actor),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.configurationModel.create).not.toHaveBeenCalled();
  });

  it('requires every direct and boundary camera to exist in the exact customer site', async () => {
    const f = setup();
    f.cameraRead.exec.mockResolvedValue([
      { id: 'food-camera', tenantId: 'tenant-a', siteId: 'site-a' },
      { id: 'door-camera', tenantId: 'tenant-a', siteId: 'site-a' },
    ]);
    await expect(f.service.save('tenant-a', 'site-a', input(), actor)).rejects.toThrow(
      'Every configured camera',
    );
    expect(f.cameraModel.find.mock.calls[0][0]).toMatchObject({
      tenantId: 'tenant-a',
      siteId: 'site-a',
    });
    expect(f.configurationModel.create).not.toHaveBeenCalled();
  });

  it('keeps a confirmed 228 baseline approved after the next 07:00 reporting boundary', async () => {
    const rollover = setup(
      stored({
        boundarySets: stored().boundarySets.map((set) => ({
          ...set,
          openingBaseline: { value: 228, asOf: new Date(opening) },
        })),
      }),
    );
    jest.setSystemTime(new Date('2026-09-06T02:00:00.000Z'));
    const result = await rollover.service.ownerSnapshot('tenant-a', 'site-a');
    expect(result.authority.areas).toEqual(input().directAreas);
    expect(result.authority.boundarySets).toHaveLength(1);
    expect(result.approvals).toHaveLength(1);
    expect(result.approvals[0].openingBaseline).toEqual({ value: 228, asOf: opening });
  });

  it('keeps mappings readable but withholds approval after the time policy changes', async () => {
    const stalePolicy = setup(stored({ timePolicyVersion: 2 }));
    expect((await stalePolicy.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toEqual([]);
  });

  it('makes a saved setup unavailable if a referenced camera later leaves the site', async () => {
    const f = setup(stored());
    f.cameraRead.exec.mockResolvedValue([
      { id: 'food-camera', tenantId: 'tenant-a', siteId: 'site-a' },
      { id: 'atrium-camera', tenantId: 'tenant-a', siteId: 'site-a' },
    ]);
    await expect(f.service.readAdmin('tenant-a', 'site-a')).resolves.toMatchObject({
      data: {
        status: 'unavailable',
        configurationRevision: 1,
        reason: 'operator_fact_configuration_invalid',
      },
    });
    const owner = await f.service.ownerSnapshot('tenant-a', 'site-a');
    expect(owner.authority.areas).toEqual([]);
    expect(owner.authority.boundarySets).toEqual([]);
    expect(owner.approvals).toEqual([]);
  });

  it('fails malformed stored approval safely instead of exposing plausible counts', async () => {
    const f = setup(stored({ approvedBy: '' }));
    await expect(f.service.readAdmin('tenant-a', 'site-a')).resolves.toMatchObject({
      data: { status: 'unavailable', reason: 'operator_fact_configuration_invalid' },
    });
    const owner = await f.service.ownerSnapshot('tenant-a', 'site-a');
    expect(owner.authority.areas).toEqual([]);
    expect(owner.authority.boundarySets).toEqual([]);
    expect(owner.approvals).toEqual([]);
  });

  it('rejects approval timestamps from the future as invalid stored evidence', async () => {
    const f = setup(stored({ approvedAt: new Date('2026-09-05T02:00:01.000Z') }));
    await expect(f.service.readAdmin('tenant-a', 'site-a')).resolves.toMatchObject({
      data: { status: 'unavailable', reason: 'operator_fact_configuration_invalid' },
    });
    expect((await f.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toEqual([]);
  });

  it('uses exact tenant and site filters and never borrows another site', async () => {
    const f = setup();
    await f.service.readAdmin('tenant-a', 'site-a');
    expect(f.siteModel.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'site-a' });
    expect(f.configurationModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      siteId: 'site-a',
    });
    expect(f.configurationRead.sort).toHaveBeenCalledWith({ configurationRevision: -1 });
    await expect(f.service.readAdmin('tenant-a', ' site-a')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    f.siteRead.exec.mockResolvedValue(null);
    await expect(f.service.readAdmin('tenant-a', 'site-a')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
