import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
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
const version = 'a'.repeat(64);
const derivedSet = {
  id: 'site:site-a', label: 'Site occupancy',
  scope: { kind: 'site' as const, id: 'site-a', label: 'Site occupancy' },
  assignments: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
  configurationVersion: version,
};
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
  directAreas: [],
  boundarySets: [
    {
      id: derivedSet.id,
      label: derivedSet.label,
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
    sourceConfigurationVersion: version,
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
    { id: 'door-camera', cameraId: 'canonical-camera-a', tenantId: 'tenant-a', siteId: 'site-a' },
  ]);
  const siteModel = { findOne: jest.fn().mockReturnValue(siteRead) };
  const configurationModel = {
    findOne: jest.fn().mockReturnValue(configurationRead),
    create: jest.fn().mockResolvedValue({}),
  };
  const cameraExists = { exec: jest.fn().mockResolvedValue({ _id: 'camera-a' }) };
  const cameraModel = { find: jest.fn().mockReturnValue(cameraRead), exists: jest.fn().mockReturnValue(cameraExists) };
  const derived = { readWithCurrentAssignments: jest.fn().mockResolvedValue({ areas: [], boundarySets: [derivedSet] }) };
  return {
    service: new SiteOperatorFactConfigurationService(
      configurationModel as unknown as Model<SiteOperatorFactConfigurationEntity>,
      siteModel as unknown as Model<SiteEntity>,
      cameraModel as unknown as Model<CameraEntity>,
      derived as unknown as DerivedMeasurementConfigurationService,
    ),
    siteModel,
    siteRead,
    configurationModel,
    configurationRead,
    cameraModel,
    cameraRead,
    cameraExists,
    derived,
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
        boundarySets: [derivedSet],
      },
      approvals: [],
    });
  });

  it('keeps trusted internal reads compatible without inventing a camera scope', async () => {
    const f = setup();
    await f.service.ownerSnapshot('tenant-a', 'site-a');
    expect(f.cameraModel.exists).not.toHaveBeenCalled();
    expect(f.derived.readWithCurrentAssignments).toHaveBeenCalledWith('tenant-a', 'site-a');
  });

  it.each([['canonical-camera-a'], ['door-camera'], ['door-camera', 'canonical-camera-a']])('admits saved IAM registry/canonical scope without Drawing: %j', async (...scope: string[]) => {
    const f = setup();
    f.derived.readWithCurrentAssignments.mockResolvedValue({ areas: [], boundarySets: [] });
    await expect(f.service.ownerSnapshot('tenant-a', 'site-a', scope)).resolves.toMatchObject({
      authority: { tenantId: 'tenant-a', siteId: 'site-a', areas: [], boundarySets: [] },
      approvals: [],
    });
    expect(f.cameraModel.exists).toHaveBeenCalledWith({
      tenantId: 'tenant-a', siteId: 'site-a', $or: [{ id: { $in: scope } }, { cameraId: { $in: scope } }],
    });
  });

  it.each([{ scope: [] }, { scope: ['other-site-camera'] }, { scope: ['foreign-tenant-camera'] }, { scope: ['guessed-other-registry'] }])(
    'refuses empty or nonmatching tenant/site saved-camera scope before reading metadata: %j', async ({ scope }) => {
      const f = setup();
      f.cameraExists.exec.mockResolvedValue(null);
      await expect(f.service.ownerSnapshot('tenant-a', 'site-a', scope)).rejects.toBeInstanceOf(ForbiddenException);
      expect(f.derived.readWithCurrentAssignments).not.toHaveBeenCalled();
      expect(f.configurationModel.create).not.toHaveBeenCalled();
      if (!scope.length) expect(f.cameraModel.exists).not.toHaveBeenCalled();
      else expect(f.cameraModel.exists).toHaveBeenCalledWith({
        tenantId: 'tenant-a', siteId: 'site-a', $or: [{ id: { $in: scope } }, { cameraId: { $in: scope } }],
      });
    },
  );

  it.each([null, 'camera-a', [''], [' camera-a'], ['camera-a', 'camera-a'], [undefined], ['x'.repeat(257)]].map((scope) => ({ scope })))(
    'rejects malformed scope %j without reading owner metadata', async ({ scope }) => {
      const f = setup();
      await expect(f.service.ownerSnapshot('tenant-a', 'site-a', scope as unknown as string[])).rejects.toBeInstanceOf(BadRequestException);
      expect(f.siteModel.findOne).not.toHaveBeenCalled();
      expect(f.cameraModel.exists).not.toHaveBeenCalled();
      expect(f.derived.readWithCurrentAssignments).not.toHaveBeenCalled();
    },
  );

  it('preserves missing-site 404 and fails closed if camera authority cannot be read', async () => {
    const f = setup();
    f.siteRead.exec.mockResolvedValueOnce(null);
    await expect(f.service.ownerSnapshot('tenant-a', 'missing-site', [])).rejects.toBeInstanceOf(NotFoundException);
    expect(f.cameraModel.exists).not.toHaveBeenCalled();
    f.cameraExists.exec.mockRejectedValueOnce(new Error('camera owner unavailable'));
    await expect(f.service.ownerSnapshot('tenant-a', 'site-a', ['canonical-camera-a'])).rejects.toThrow('camera owner unavailable');
    expect(f.derived.readWithCurrentAssignments).not.toHaveBeenCalled();
  });

  it('saves an immutable approval pinned to the derived site boundary version', async () => {
    const f = setup();
    await expect(f.service.save('tenant-a', 'site-a', input(), actor, 'request-a')).resolves.toMatchObject({
      data: { status: 'configured', configurationRevision: 1 },
    });
    expect(f.configurationModel.create).toHaveBeenCalledWith(expect.objectContaining({
      sourceConfigurationVersion: version,
      directAreas: [],
      approvedBy: 'admin-a',
      approvalRequestId: 'request-a',
    }));
    f.configurationRead.exec.mockResolvedValue(f.configurationModel.create.mock.calls[0][0]);
    expect((await f.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toMatchObject([{
      boundarySetId: 'site:site-a', completeExteriorCoverage: true, nonOverlapping: true,
      openingBaseline: { value: 0, asOf: opening },
    }]);
    f.derived.readWithCurrentAssignments.mockResolvedValue({ areas: [], boundarySets: [{ ...derivedSet, configurationVersion: 'b'.repeat(64) }] });
    expect((await f.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toEqual([]);
  });

  it('rejects manual sources, internal sets, mismatched geometry, and stale revision', async () => {
    const f = setup();
    await expect(f.service.save('tenant-a', 'site-a', input({ directAreas: [{ cameraId: 'x', areaId: 'x', label: 'x' }] }), actor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(f.service.save('tenant-a', 'site-a', input({ boundarySets: [{ ...input().boundarySets[0], id: 'floor:f1' }] }), actor)).rejects.toBeInstanceOf(ConflictException);
    await expect(f.service.save('tenant-a', 'site-a', input({ boundarySets: [{ ...input().boundarySets[0], assignments: [{ cameraId: 'door-camera', boundaryId: 'invented' }] }] }), actor)).rejects.toBeInstanceOf(ConflictException);
    await expect(f.service.save('tenant-a', 'site-a', input({ expectedConfigurationRevision: 1 }), actor)).rejects.toBeInstanceOf(ConflictException);
    expect(f.configurationModel.create).not.toHaveBeenCalled();
  });

  it('requires a matching human actor and a baseline within the policy window', async () => {
    const f = setup();
    await expect(f.service.save('tenant-a', 'site-a', input(), { ...actor, tenantId: 'other' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(f.service.save('tenant-a', 'site-a', input({ boundarySets: [{ ...input().boundarySets[0], openingBaseline: { value: 0, asOf: '2026-08-31T00:00:00.000Z' } }] }), actor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(f.service.save('tenant-a', 'site-a', input({ expectedTimePolicyVersion: 2 }), actor)).rejects.toBeInstanceOf(ConflictException);
    expect(f.configurationModel.create).not.toHaveBeenCalled();
  });

  it('keeps mappings readable but withholds approval after the time policy changes', async () => {
    const stalePolicy = setup(stored({ timePolicyVersion: 2 }));
    expect((await stalePolicy.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toEqual([]);
  });

  it('makes a saved setup unavailable if a referenced camera later leaves the site', async () => {
    const f = setup(stored());
    f.derived.readWithCurrentAssignments.mockResolvedValue({ areas: [], boundarySets: [] });
    await expect(f.service.readAdmin('tenant-a', 'site-a')).resolves.toMatchObject({
      data: {
        status: 'unavailable',
        configurationRevision: 1,
        reason: 'operator_fact_configuration_invalid',
      },
    });
    expect((await f.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toEqual([]);
  });

  it('does not recognize historical approval without a source version', async () => {
    const f = setup(stored({ sourceConfigurationVersion: undefined as unknown as string }));
    expect((await f.service.ownerSnapshot('tenant-a', 'site-a')).approvals).toEqual([]);
    await expect(f.service.readAdmin('tenant-a', 'site-a')).resolves.toMatchObject({
      data: { status: 'unavailable', reason: 'operator_fact_configuration_invalid' },
    });
  });

  it('fails malformed stored approval safely instead of exposing plausible counts', async () => {
    const f = setup(stored({ approvedBy: '' }));
    await expect(f.service.readAdmin('tenant-a', 'site-a')).resolves.toMatchObject({
      data: { status: 'unavailable', reason: 'operator_fact_configuration_invalid' },
    });
    const owner = await f.service.ownerSnapshot('tenant-a', 'site-a');
    expect(owner.authority.areas).toEqual([]);
    expect(owner.authority.boundarySets).toEqual([derivedSet]);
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
