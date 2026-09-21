import { BadRequestException, GoneException, NotFoundException } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { SiteOperatorFactConfigurationInput } from '@veyviz/contracts/dist/operator-facts';
import type { CameraEntity } from '../models/camera.model';
import type { SiteOperatorFactConfigurationEntity } from '../models/site-operator-fact-configuration.model';
import type { SiteEntity } from '../models/site.model';
import type { DerivedMeasurementConfigurationService } from './derived-measurement-configuration.service';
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
      { read: jest.fn().mockResolvedValue({ areas: [], boundarySets: [] }) } as unknown as DerivedMeasurementConfigurationService,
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

  it('retires manual counting writes without modifying legacy history', async () => {
    const f = setup(stored());
    await expect(f.service.save('tenant-a', 'site-a', input(), actor)).rejects.toBeInstanceOf(GoneException);
    expect(f.configurationModel.create).not.toHaveBeenCalled();
    expect((await f.service.ownerSnapshot('tenant-a', 'site-a')).authority.areas).toEqual([]);
    expect((await f.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toEqual([]);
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
