import 'reflect-metadata';
import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from '../../auth/tenant-capability-access';

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import type { RequestUser } from '../../auth/types';
import {
  MobileV1NotificationListQuerySchema,
  MobileV1NotificationResolveSchema,
  MobileV1NotificationsReadAllSchema,
  MobileV1NotificationsReadSchema,
  MobileV1LprQuerySchema,
  MobileV1LprSearchSchema,
  MobileV1LprPlateHistorySchema,
  MobileV1LprTriageSchema,
} from '@veyviz/contracts';
import { MobileReadController } from './mobile-read.controller';

const user: RequestUser = {
  sub: 'user-a',
  principalType: 'user',
  tenantId: 'tenant-a',
  roles: ['viewer'],
  permissions: ['camera.registry.read', 'alerts.alerts.read'],
  raw: {},
};

function requestContext(request: Record<string, unknown>) {
  return {
    getHandler: () => MobileReadController.prototype.cameras,
    getClass: () => MobileReadController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as never;
}

describe('mobile read security and contract surface', () => {
  it('pins protected mobile roles and permissions', () => {
    const expected: Record<string, string> = {
      sites: 'topology.sites.read',
      dashboard: 'dashboard.snapshots.read',
      cameras: 'camera.registry.read',
      alerts: 'alerts.alerts.read',
      alertDetail: 'alerts.alerts.read',
      notifications: 'alerts.alerts.read',
      markNotificationsRead: 'alerts.alerts.read',
      markAllNotificationsRead: 'alerts.alerts.read',
      resolveNotification: 'alerts.alerts.read',
      acknowledgeAlert: 'alerts.alerts.write',
      recordings: 'recording.files.read',
      requestRecordingExport: 'recording.signed_urls.export',
      recordingExport: 'recording.signed_urls.export',
      lprVisits: 'analytics.lnpr.read',
      lprVisit: 'analytics.lnpr.read',
      lprVisitHistory: 'analytics.lnpr.read',
      lprSearch: 'analytics.lnpr.read',
      lprPlateHistory: 'analytics.lnpr.read',
      lprTriage: 'lpr.visits.annotate',
      devices: 'alerts.alerts.read',
      registerDevice: 'alerts.alerts.read',
      unregisterDevice: 'alerts.alerts.read',
    };

    for (const [methodName, permission] of Object.entries(expected)) {
      const handler = (
        MobileReadController.prototype as unknown as Record<string, unknown>
      )[methodName] as object;
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
        'admin',
        'viewer',
      ]);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
        permission,
      ]);
    }
  });

  it('denies missing or wrong roles and permissions', async () => {
    const roles = new RolesGuard(new Reflector());
    const permissionsResolver = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    };
    const permissions = new PermissionsGuard(
      new Reflector(),
      permissionsResolver as never,
    );

    expect(() =>
      roles.canActivate(requestContext({ url: '/api/mobile/v1/cameras' })),
    ).toThrow(UnauthorizedException);
    expect(() =>
      roles.canActivate(
        requestContext({
          url: '/api/mobile/v1/cameras',
          user: { ...user, roles: ['auditor'] },
        }),
      ),
    ).toThrow(ForbiddenException);
    await expect(
      permissions.canActivate(
        requestContext({
          url: '/api/mobile/v1/cameras?cameraId=camera-b',
          method: 'GET',
          user: { ...user, permissions: [] },
          query: { cameraId: 'camera-b' },
          headers: {},
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('marks authoritative access responses private and no-store', () => {
    expect(
      Reflect.getMetadata(HEADERS_METADATA, MobileReadController.prototype.me),
    ).toEqual([
      { name: 'Cache-Control', value: 'private, no-store, max-age=0' },
    ]);
  });

  it('marks acknowledgement and export responses no-store', () => {
    for (const handler of [
      MobileReadController.prototype.acknowledgeAlert,
      MobileReadController.prototype.requestRecordingExport,
      MobileReadController.prototype.recordingExport,
      MobileReadController.prototype.devices,
      MobileReadController.prototype.registerDevice,
      MobileReadController.prototype.unregisterDevice,
      MobileReadController.prototype.notifications,
      MobileReadController.prototype.markNotificationsRead,
      MobileReadController.prototype.markAllNotificationsRead,
      MobileReadController.prototype.resolveNotification,
      MobileReadController.prototype.lprTriage,
    ]) {
      expect(Reflect.getMetadata(HEADERS_METADATA, handler)).toEqual([
        { name: 'Cache-Control', value: 'no-store' },
      ]);
    }
  });

  it('keeps sensitive LNPR search values out of GET queries and validates triage strictly', () => {
    expect(
      MobileV1LprQuerySchema.safeParse({
        page: '1',
        limit: '20',
        plateText: 'KA01AB1234',
      }).success,
    ).toBe(false);
    expect(
      MobileV1LprSearchSchema.parse({
        page: 1,
        limit: 20,
        siteId: 'kgf-studio-site',
        plateText: 'KA01AB1234',
      }),
    ).toEqual(
      expect.objectContaining({
        page: 1,
        limit: 20,
        plateText: 'KA01AB1234',
        order: 'occurredAt_desc',
      }),
    );
    expect(
      MobileV1LprPlateHistorySchema.safeParse({
        page: 1,
        limit: 20,
        plateText: 'KA01AB1234',
        tenantId: 'pukalakkatt-builders',
      }).success,
    ).toBe(false);
    expect(
      MobileV1LprTriageSchema.safeParse({
        decision: 'escalated',
        idempotencyKey: 'short',
      }).success,
    ).toBe(false);
    expect(
      MobileV1LprTriageSchema.safeParse({
        decision: 'escalated',
        idempotencyKey: 'mobile-lpr-key-0001',
        principalId: 'attacker-controlled',
      }).success,
    ).toBe(false);
  });
  it('rejects unknown notification query/body fields and bounded-input violations', () => {
    expect(
      MobileV1NotificationListQuerySchema.safeParse({
        limit: '20',
        unreadOnly: 'true',
        unexpected: 'value',
      }).success,
    ).toBe(false);
    expect(
      MobileV1NotificationListQuerySchema.parse({
        limit: '20',
        unreadOnly: 'false',
        cursor: 'opaque_cursor',
      }),
    ).toEqual({ limit: 20, unreadOnly: false, cursor: 'opaque_cursor' });
    expect(
      MobileV1NotificationsReadSchema.safeParse({
        notificationIds: Array.from(
          { length: 101 },
          (_, index) => 'notification-' + index,
        ),
      }).success,
    ).toBe(false);
    expect(
      MobileV1NotificationResolveSchema.safeParse({
        notificationId: 'notification-1',
        tenantId: 'tenant-b',
      }).success,
    ).toBe(false);
    expect(
      MobileV1NotificationsReadAllSchema.parse({
        cutoff: '2026-07-17T10:00:05.000Z',
      }),
    ).toEqual({ cutoff: '2026-07-17T10:00:05.000Z' });
    expect(MobileV1NotificationsReadAllSchema.parse({})).toEqual({});
    expect(
      MobileV1NotificationsReadAllSchema.safeParse({
        cutoff: 'not-an-iso-date',
      }).success,
    ).toBe(false);
    expect(
      MobileV1NotificationsReadAllSchema.safeParse({ tenantId: 'tenant-b' })
        .success,
    ).toBe(false);
  });
});

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
