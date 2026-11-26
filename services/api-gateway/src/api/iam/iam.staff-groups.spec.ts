import 'reflect-metadata';
import {
  ConflictException, type ExecutionContext, ForbiddenException, NotFoundException, RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ClientProxyFactory } from '@nestjs/microservices';
import type { Request } from 'express';
import { of, throwError } from 'rxjs';
import { ZodError } from 'zod';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { tenantCapabilityAccess } from '../../auth/tenant-capability-access';
import type { RequestUser } from '../../auth/types';
import { IamController } from './iam.controller';
import { IamService } from './iam.service';

jest.mock('@nestjs/microservices', () => ({
  ClientProxyFactory: { create: jest.fn(() => ({ send: jest.fn() })) },
  Transport: { TCP: 'TCP' },
}));

const tenantId = 'tenant-a';
const groupId = 'staff-group-a';
const group = {
  tenantId, groupId, rev: 2, archived: false, name: 'Site responders',
  siteIds: ['site-a'], areaIds: [], memberPrincipalIds: ['staff-a'],
  leadPrincipalId: 'staff-a', escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 },
};
const user: RequestUser = {
  tenantId, sub: 'operator-a', principalType: 'user', authnMethod: 'bearer',
  sid: 'browser-session', jti: 'token-id', raw: { sub: 'operator-a', session_version: 2, auth_time: 3, iat: 4 },
  roles: [], permissions: [],
};

function request(actor: Partial<RequestUser> = {}) {
  return { user: { ...user, ...actor }, ip: '203.0.113.10', headers: {} } as Request & { user: RequestUser };
}

describe('IAM Staff Groups Gateway', () => {
  const originalEnv = process.env;
  let controller: IamController;
  let send: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv, IAM_INTERNAL_SERVICE_TOKEN: 'iam-test-token',
      INTERNAL_SERVICE_TOKEN: 'unrelated-test-token', TICKETING_GROUP_ROUTING_ENABLED: 'true',
      TICKETING_STAFF_GROUPS_TENANT_ID: tenantId,
    };
    controller = new IamController(new IamService(), {} as never);
    send = (ClientProxyFactory.create as jest.Mock).mock.results[0].value.send;
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('publishes only the four Staff Groups CRUD routes with owner-aligned permission metadata', () => {
    const routes = Object.getOwnPropertyNames(IamController.prototype)
      .map(key => Object.getOwnPropertyDescriptor(IamController.prototype, key)?.value)
      .filter(handler => typeof handler === 'function')
      .map(handler => ({
        path: Reflect.getMetadata(PATH_METADATA, handler),
        method: Reflect.getMetadata(METHOD_METADATA, handler),
        permissions: Reflect.getMetadata(PERMISSIONS_KEY, handler),
      }))
      .filter(route => typeof route.path === 'string' && route.path.startsWith('staff-groups'));
    expect(routes).toEqual([
      { path: 'staff-groups', method: RequestMethod.GET, permissions: ['iam.bindings.read'] },
      { path: 'staff-groups/:groupId', method: RequestMethod.GET, permissions: ['iam.bindings.read'] },
      { path: 'staff-groups', method: RequestMethod.POST, permissions: ['iam.roles.write'] },
      { path: 'staff-groups/:groupId/archive', method: RequestMethod.POST, permissions: ['iam.roles.write'] },
    ]);
  });

  it('sends the exact four CRUD commands and preserves the verified IAM owner carrier', async () => {
    send.mockReturnValueOnce(of({ groups: [group], nextCursor: groupId }))
      .mockReturnValueOnce(of(group)).mockReturnValueOnce(of(group))
      .mockReturnValueOnce(of({ ...group, archived: true, rev: 3 }));
    const change = {
      groupId, expectedRev: 1, commandId: 'upsert-command', name: group.name,
      siteIds: group.siteIds, areaIds: [], memberPrincipalIds: group.memberPrincipalIds,
      leadPrincipalId: group.leadPrincipalId, escalationPolicy: group.escalationPolicy,
    };
    const archive = { expectedRev: 2, commandId: 'archive-command' };
    await expect(controller.listStaffGroups(tenantId, request(), { limit: '20', siteId: 'site-a' }))
      .resolves.toEqual({ groups: [group], nextCursor: groupId });
    await expect(controller.readStaffGroup(tenantId, request(), groupId)).resolves.toEqual(group);
    await expect(controller.upsertStaffGroup(tenantId, request(), change)).resolves.toEqual(group);
    await expect(controller.archiveStaffGroup(tenantId, request(), groupId, archive))
      .resolves.toEqual({ ...group, archived: true, rev: 3 });

    const carrier = {
      tenantId, actorId: 'operator-a', principalType: 'user', sourceIp: '203.0.113.10',
      authorizationContext: { sessionId: 'browser-session', sessionKind: 'sid', sessionVersion: 2 },
      internalToken: 'iam-test-token',
    };
    expect(send.mock.calls).toEqual([
      [{ cmd: 'iam.staff-groups.list.v1' }, { ...carrier, body: { limit: 20, siteId: 'site-a' } }],
      [{ cmd: 'iam.staff-groups.read.v1' }, { ...carrier, body: { groupId } }],
      [{ cmd: 'iam.staff-groups.upsert.v1' }, { ...carrier, body: change }],
      [{ cmd: 'iam.staff-groups.archive.v1' }, { ...carrier, body: { ...archive, groupId } }],
    ]);
  });

  it('keeps every Staff Groups owner command inactive unless explicitly enabled', async () => {
    delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
    await expect(controller.listStaffGroups(tenantId, request(), {})).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.readStaffGroup(tenantId, request(), groupId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.upsertStaffGroup(tenantId, request(), {})).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.archiveStaffGroup(tenantId, request(), groupId, {})).rejects.toBeInstanceOf(NotFoundException);
    expect(send).not.toHaveBeenCalled();
  });

  it('holds every Staff Groups owner command unless the authenticated tenant is configured', async () => {
    for (const configured of [undefined, 'tenant-b']) {
      if (configured === undefined) delete process.env.TICKETING_STAFF_GROUPS_TENANT_ID;
      else process.env.TICKETING_STAFF_GROUPS_TENANT_ID = configured;
      await expect(controller.listStaffGroups(tenantId, request(), {})).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.readStaffGroup(tenantId, request(), groupId)).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.upsertStaffGroup(tenantId, request(), {})).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.archiveStaffGroup(tenantId, request(), groupId, {})).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('requires the current write grant even with administrator role and token permission', async () => {
    process.env.IAM_ADMIN_PERMISSION_BYPASS = 'true';
    process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'true';
    jest.spyOn(tenantCapabilityAccess, 'filterPermissions').mockResolvedValue(['iam.roles.write']);
    const resolvePermissions = jest.fn().mockResolvedValue([]);
    const guard = new PermissionsGuard(new Reflector(), {
      resolvePermissions, recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    } as never);
    const req = request({ roles: ['admin'], permissions: ['iam.roles.write'] });
    const context = {
      getClass: () => IamController,
      getHandler: () => IamController.prototype.upsertStaffGroup,
      switchToHttp: () => ({
        getRequest: () => ({ ...req, method: 'POST', path: '/api/iam/staff-groups' }),
      }),
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolvePermissions).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects foreign scope, machine principals and incomplete human session claims before IAM', async () => {
    await expect(controller.listStaffGroups('tenant-b', request(), {})).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.listStaffGroups(tenantId, request({ principalType: 'client', authnMethod: 'service-client-mtls' }), {}))
      .rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.listStaffGroups(tenantId, request({ authnMethod: 'dashboard-ticket' }), {}))
      .rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.listStaffGroups(tenantId, request({ raw: { sub: user.sub } }), {})).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.listStaffGroups(tenantId, request({ raw: { iat: 4 } }), {})).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.listStaffGroups(tenantId, request({ sid: undefined, jti: undefined }), {}))
      .rejects.toBeInstanceOf(UnauthorizedException);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects client-supplied actor and scope, including an archive body group override', async () => {
    await expect(controller.listStaffGroups(tenantId, request(), { tenantId: 'tenant-b' })).rejects.toBeInstanceOf(ZodError);
    await expect(controller.listStaffGroups(tenantId, request(), { limit: '101' })).rejects.toBeInstanceOf(ZodError);
    await expect(controller.upsertStaffGroup(tenantId, request(), { ...group, actorId: 'other' })).rejects.toBeInstanceOf(ZodError);
    await expect(controller.archiveStaffGroup(tenantId, request(), groupId, { groupId: 'other', expectedRev: 2, commandId: 'a' }))
      .rejects.toBeInstanceOf(ZodError);
    expect(send).not.toHaveBeenCalled();
  });

  it('accepts the verified jti and iat fallback and passes owner denial and write conflicts through', async () => {
    send.mockReturnValueOnce(throwError(() => ({ statusCode: 403 })))
      .mockReturnValueOnce(throwError(() => ({ statusCode: 409 })));
    await expect(controller.readStaffGroup(tenantId, request({ sid: undefined, raw: { sub: user.sub, iat: 4 } }), groupId))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(send.mock.calls[0][1].authorizationContext).toEqual({ sessionId: 'token-id', sessionKind: 'jti', sessionVersion: 4 });
    await expect(controller.archiveStaffGroup(tenantId, request(), groupId, { expectedRev: 2, commandId: 'a' }))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('keeps a cross-tenant owner payload out of the Gateway response', async () => {
    const foreign = { ...group, tenantId: 'tenant-b' };
    send.mockReturnValueOnce(of(foreign)).mockReturnValueOnce(of({ groups: [group, foreign] }));
    await expect(controller.readStaffGroup(tenantId, request(), groupId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.listStaffGroups(tenantId, request(), {})).rejects.toBeInstanceOf(NotFoundException);
  });
});
