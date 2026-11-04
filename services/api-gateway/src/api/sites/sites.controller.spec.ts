import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { of } from 'rxjs';
import { RolesGuard } from '../../auth/roles.guard';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { SiteUpsertSchema } from '../../dto/common';
import { SiteOperatorFactConfigurationInputSchema } from '@veyviz/contracts/dist/operator-facts';
import { SitesController } from './sites.controller';
import { SitesService } from './sites.service';
import { FloorIdentityCreateBodySchema } from '@veyviz/contracts/dist/floor-identity-v1';

jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

describe('Site reporting-time gateway boundary', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const user: RequestUser = {
    sub: 'admin-a',
    tenantId: 'tenant-a',
    roles: ['admin'],
    permissions: ['topology.sites.write'],
    raw: {},
    principalType: 'user',
  };
  const settings = {
    ianaTimezone: 'Asia/Kolkata',
    businessDayStartsAt: '07:00',
    boundaryDisambiguation: 'reject' as const,
    expectedPolicyVersion: 0,
  };
  const body = { name: 'Site A', reportingTime: settings };
  const operatorFactBody = {
    expectedConfigurationRevision: 0,
    expectedTimePolicyVersion: 1,
    directAreas: [
      { cameraId: 'cam-food', areaId: 'food-court', label: 'Food Court' },
    ],
    boundarySets: [
      {
        id: 'main-door',
        label: 'Main Door',
        assignments: [{ cameraId: 'cam-door', boundaryId: 'main-door-line' }],
        completeExteriorCoverage: true as const,
        nonOverlapping: true as const,
        openingBaseline: { value: 228, asOf: '2026-09-08T01:30:00.000Z' },
      },
    ],
  };
  let send: jest.Mock;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    send = jest.fn().mockReturnValue(of({ id: 'site-a' }));
    jest
      .mocked(createInternalTcpClient)
      .mockReturnValue({ send } as unknown as ReturnType<
        typeof createInternalTcpClient
      >);
  });

  it('archives only with the genuine tenant user and forwards the site-delete permission context', async () => {
    const controller = new SitesController(new SitesService());
    const req = { user, ip: '198.51.100.20', headers: {} } as unknown as Request & { user: RequestUser };
    await controller.remove('site-a', 'tenant-a', req);
    expect(send).toHaveBeenCalledWith({ cmd: 'sites.delete' }, expect.objectContaining({
      tenantId: 'tenant-a', id: 'site-a', actor: { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' },
      authContext: { principalType: 'user', principalIds: ['admin-a'], permissionId: 'topology.sites.delete', sourceIp: '198.51.100.20' },
    }));
    send.mockClear();
    await expect(new SitesService().remove('site-a', 'tenant-a', { ...user, tenantId: 'tenant-b' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(new SitesService().remove('site-a', 'tenant-a', { ...user, principalType: 'client' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
  });
  afterEach(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    jest.clearAllMocks();
  });

  it('forwards floor access with the authenticated actor and rejects forged creation fields', async () => {
    const controller = new SitesController(new SitesService());
    const req = { user, ip: '198.51.100.20', headers: {} } as unknown as Request & { user: RequestUser };
    const body = { name: 'Ground', expectedRevision: 0, commandId: '642b6cca-2db1-4b16-96d4-21e9f062a016' };
    await controller.readFloors('site-a', 'tenant-a', req);
    await controller.createFloor('site-a', body, 'tenant-a', req);
    expect(send).toHaveBeenNthCalledWith(1, { cmd: 'topology.floors.read.v1' }, expect.objectContaining({
      tenantId: 'tenant-a', siteId: 'site-a', authContext: expect.objectContaining({ permissionId: 'topology.sites.read' }),
    }));
    expect(send).toHaveBeenNthCalledWith(2, { cmd: 'topology.floors.create.v1' }, expect.objectContaining({
      body, actor: { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' },
      authContext: expect.objectContaining({ permissionId: 'topology.sites.write' }),
    }));
    expect(FloorIdentityCreateBodySchema.safeParse({ ...body, tenantId: 'tenant-b' }).success).toBe(false);
    expect(FloorIdentityCreateBodySchema.safeParse({ ...body, id: 'attacker' }).success).toBe(false);
    send.mockClear();
    await expect(new SitesService().readFloors('site-a', 'tenant-a', { ...user, tenantId: 'tenant-b' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
  });

  it('classifies floor read and creation with their existing site permissions', () => {
    const reflector = new Reflector();
    expect(reflector.get(PERMISSIONS_KEY, SitesController.prototype.readFloors)).toEqual(['topology.sites.read']);
    expect(reflector.get(PERMISSIONS_KEY, SitesController.prototype.createFloor)).toEqual(['topology.sites.write']);
    const roles = new RolesGuard(reflector);
    const context = {
      getHandler: () => SitesController.prototype.createFloor,
      getClass: () => SitesController,
      switchToHttp: () => ({ getRequest: () => ({ user: { ...user, roles: ['viewer'] } }) }),
    } as unknown as ExecutionContext;
    expect(() => roles.canActivate(context)).toThrow(ForbiddenException);
  });

  it('forwards POST/PUT settings with an actor derived from the authenticated principal and retains the PUT path id', async () => {
    const controller = new SitesController(new SitesService());
    const req = {
      user: { ...user, principalIds: ['admin-a', 'user-alias'] },
      ip: '198.51.100.20',
      headers: { 'x-forwarded-for': '203.0.113.99' },
    } as unknown as Request & { user: RequestUser };
    await controller.upsert(body, 'tenant-a', req);
    await controller.update('site-a', body, 'tenant-a', req);
    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'sites.upsert' },
      {
        tenantId: 'tenant-a',
        id: undefined,
        body,
        actor: { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' },
        authContext: {
          principalType: 'user',
          principalIds: ['admin-a', 'user-alias'],
          permissionId: 'topology.sites.write',
          sourceIp: '198.51.100.20',
        },
        internalToken: 'test-token',
      },
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'sites.upsert' },
      expect.objectContaining({
        id: 'site-a',
        body,
        actor: { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' },
        authContext: expect.objectContaining({
          principalIds: ['admin-a', 'user-alias'],
          permissionId: 'topology.sites.write',
          sourceIp: '198.51.100.20',
        }),
      }),
    );
  });

  it('preserves legacy edits without adding a reporting-time authorization context', async () => {
    await new SitesService().upsert({ name: 'Renamed' }, 'tenant-a', 'site-a');
    expect(send).toHaveBeenCalledWith(
      { cmd: 'sites.upsert' },
      expect.objectContaining({
        body: { name: 'Renamed' },
        id: 'site-a',
        tenantId: 'tenant-a',
      }),
    );
    expect(send.mock.calls[0][1]).not.toHaveProperty('authContext');
  });

  it.each([
    undefined,
    { ...user, sub: '' },
    { ...user, tenantId: 'tenant-b' },
    { ...user, principalType: 'client' as const },
  ])(
    'refuses policy edits without a matching human principal',
    async (candidate) => {
      await expect(
        new SitesService().upsert(body, 'tenant-a', 'site-a', candidate),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('keeps viewers denied on both existing write routes, even when they carry a write permission', () => {
    const reflector = new Reflector();
    const roles = new RolesGuard(reflector);
    for (const handler of [
      SitesController.prototype.upsert,
      SitesController.prototype.update,
    ]) {
      const context = {
        getHandler: () => handler,
        getClass: () => SitesController,
        switchToHttp: () => ({
          getRequest: () => ({ user: { ...user, roles: ['viewer'] } }),
        }),
      } as unknown as ExecutionContext;
      expect(() => roles.canActivate(context)).toThrow(ForbiddenException);
      expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual([
        'topology.sites.write',
      ]);
    }
  });

  it('reads and saves people-count meanings with the authenticated administrator as approver', async () => {
    const controller = new SitesController(new SitesService());
    const req = {
      user: { ...user, principalIds: ['admin-a', 'user-alias'] },
      ip: '198.51.100.20',
    } as unknown as Request & { user: RequestUser };

    await controller.getOperatorFacts('site-a', 'tenant-a', req);
    await controller.saveOperatorFacts(
      'site-a',
      operatorFactBody,
      'tenant-a',
      req,
    );

    const envelope = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      actor: { id: 'admin-a', tenantId: 'tenant-a', principalType: 'user' },
      authContext: {
        principalType: 'user',
        principalIds: ['admin-a', 'user-alias'],
        permissionId: 'topology.sites.write',
        sourceIp: '198.51.100.20',
      },
      internalToken: 'test-token',
    };
    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'topology.operator_facts.configuration.admin.get' },
      envelope,
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'topology.operator_facts.configuration.admin.save' },
      { ...envelope, body: operatorFactBody },
    );
  });

  it('keeps viewers out of people-count setup and rejects client-supplied approval fields', () => {
    const reflector = new Reflector();
    const roles = new RolesGuard(reflector);
    for (const handler of [
      SitesController.prototype.getOperatorFacts,
      SitesController.prototype.saveOperatorFacts,
    ]) {
      const context = {
        getHandler: () => handler,
        getClass: () => SitesController,
        switchToHttp: () => ({
          getRequest: () => ({ user: { ...user, roles: ['viewer'] } }),
        }),
      } as unknown as ExecutionContext;
      expect(() => roles.canActivate(context)).toThrow(ForbiddenException);
      expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual([
        'topology.sites.write',
      ]);
    }

    expect(
      SiteOperatorFactConfigurationInputSchema.parse(operatorFactBody),
    ).toEqual(operatorFactBody);
    for (const forged of [
      { ...operatorFactBody, tenantId: 'tenant-b' },
      { ...operatorFactBody, confirmedBy: 'attacker' },
      { ...operatorFactBody, configurationRevision: 99 },
    ]) {
      expect(
        SiteOperatorFactConfigurationInputSchema.safeParse(forged).success,
      ).toBe(false);
    }
  });

  it('rejects client attribution, output policy and invalid clock settings at DTO validation', () => {
    expect(SiteUpsertSchema.parse(body)).toEqual(body);
    for (const field of [
      'confirmedBy',
      'effectiveFrom',
      'version',
      'source',
      'tenantId',
      'siteId',
    ]) {
      expect(
        SiteUpsertSchema.safeParse({
          ...body,
          reportingTime: { ...settings, [field]: 'forged' },
        }).success,
      ).toBe(false);
    }
    for (const field of [
      'actor',
      'reportingTimePolicy',
      'confirmedBy',
      'tenantId',
    ]) {
      expect(
        SiteUpsertSchema.safeParse({ ...body, [field]: 'forged' }).success,
      ).toBe(false);
    }
    expect(
      SiteUpsertSchema.safeParse({
        ...body,
        reportingTime: { ...settings, ianaTimezone: 'Bad/Zone' },
      }).success,
    ).toBe(false);
    expect(
      SiteUpsertSchema.safeParse({
        ...body,
        reportingTime: { ...settings, businessDayStartsAt: '24:00' },
      }).success,
    ).toBe(false);
    expect(
      SiteUpsertSchema.safeParse({ ...body, reportingTime: null }).success,
    ).toBe(false);
    expect(SiteUpsertSchema.parse({ name: 'Renamed' })).toEqual({
      name: 'Renamed',
    });
  });
});
