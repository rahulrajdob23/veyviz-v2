import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  HEADERS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { MobileAuthController } from './mobile-auth.controller';
import { MobileCoreController } from './mobile-core.controller';
import { MobileDevicesController } from './mobile-devices.controller';
import { MobileOperationsController } from './mobile-operations.controller';

type RouteContract = {
  controller: object;
  controllerPath: string;
  methodName: string;
  method: RequestMethod;
  path: string;
  auth: 'public' | 'authenticated' | 'role_permission';
  roles?: string[];
  permissions?: string[];
  noStore?: boolean;
};

const routeContracts: RouteContract[] = [
  {
    controller: MobileAuthController,
    controllerPath: 'api/mobile/v1/auth',
    methodName: 'login',
    method: RequestMethod.POST,
    path: 'login',
    auth: 'public',
    noStore: true,
  },
  {
    controller: MobileAuthController,
    controllerPath: 'api/mobile/v1/auth',
    methodName: 'refresh',
    method: RequestMethod.POST,
    path: 'refresh',
    auth: 'public',
    noStore: true,
  },
  {
    controller: MobileAuthController,
    controllerPath: 'api/mobile/v1/auth',
    methodName: 'logout',
    method: RequestMethod.POST,
    path: 'logout',
    auth: 'authenticated',
    noStore: true,
  },
  {
    controller: MobileAuthController,
    controllerPath: 'api/mobile/v1/auth',
    methodName: 'logoutAll',
    method: RequestMethod.POST,
    path: 'logout-all',
    auth: 'authenticated',
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'appConfig',
    method: RequestMethod.GET,
    path: 'app/config',
    auth: 'public',
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'me',
    method: RequestMethod.GET,
    path: 'me',
    auth: 'authenticated',
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'sites',
    method: RequestMethod.GET,
    path: 'sites',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'selectedSite',
    method: RequestMethod.GET,
    path: 'sites/selected',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'selectSite',
    method: RequestMethod.POST,
    path: 'sites/select',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'preferences',
    method: RequestMethod.GET,
    path: 'preferences',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'updatePreferences',
    method: RequestMethod.POST,
    path: 'preferences',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'pins',
    method: RequestMethod.GET,
    path: 'pins',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'upsertPin',
    method: RequestMethod.POST,
    path: 'pins',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'deletePin',
    method: RequestMethod.POST,
    path: 'pins/delete',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'dashboardSummary',
    method: RequestMethod.GET,
    path: 'dashboard/summary',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['dashboard.snapshots.read'],
    noStore: true,
  },
  {
    controller: MobileCoreController,
    controllerPath: 'api/mobile/v1',
    methodName: 'dashboard',
    method: RequestMethod.GET,
    path: 'dashboard',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['dashboard.snapshots.read'],
    noStore: true,
  },
  {
    controller: MobileDevicesController,
    controllerPath: 'api/mobile/v1',
    methodName: 'register',
    method: RequestMethod.POST,
    path: 'devices/register',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileDevicesController,
    controllerPath: 'api/mobile/v1',
    methodName: 'list',
    method: RequestMethod.GET,
    path: 'devices',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileDevicesController,
    controllerPath: 'api/mobile/v1',
    methodName: 'unregister',
    method: RequestMethod.DELETE,
    path: 'devices/:deviceId',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['topology.sites.read'],
    noStore: true,
  },
  {
    controller: MobileDevicesController,
    controllerPath: 'api/mobile/v1',
    methodName: 'notifications',
    method: RequestMethod.GET,
    path: 'notifications',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['alerts.alerts.read'],
    noStore: true,
  },
  {
    controller: MobileDevicesController,
    controllerPath: 'api/mobile/v1',
    methodName: 'readNotifications',
    method: RequestMethod.POST,
    path: 'notifications/read',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['alerts.alerts.read'],
    noStore: true,
  },
  {
    controller: MobileDevicesController,
    controllerPath: 'api/mobile/v1',
    methodName: 'resolveNotification',
    method: RequestMethod.POST,
    path: 'notifications/resolve',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['alerts.alerts.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'alerts',
    method: RequestMethod.GET,
    path: 'alerts',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['alerts.alerts.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'alert',
    method: RequestMethod.GET,
    path: 'alerts/:id',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['alerts.alerts.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'acknowledgeAlert',
    method: RequestMethod.POST,
    path: 'alerts/:id/acknowledge',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['alerts.alerts.write'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'cameras',
    method: RequestMethod.GET,
    path: 'cameras',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['camera.registry.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'liveGroups',
    method: RequestMethod.GET,
    path: 'live/groups',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['camera.registry.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'camera',
    method: RequestMethod.GET,
    path: 'cameras/:id',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['camera.registry.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'streamToken',
    method: RequestMethod.POST,
    path: 'cameras/:id/stream-token',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['camera.streams.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'mobileWhepOffer',
    method: RequestMethod.POST,
    path: 'cameras/:id/whep',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['camera.streams.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'mobileWhepOptions',
    method: RequestMethod.OPTIONS,
    path: 'cameras/:id/whep',
    auth: 'public',
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'mobileWhepSessionPatch',
    method: RequestMethod.PATCH,
    path: 'cameras/:id/whep/sessions/:sessionId',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['camera.streams.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'mobileWhepSessionDelete',
    method: RequestMethod.DELETE,
    path: 'cameras/:id/whep/sessions/:sessionId',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['camera.streams.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'recordings',
    method: RequestMethod.GET,
    path: 'recordings',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.files.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'recording',
    method: RequestMethod.GET,
    path: 'recordings/:id',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.files.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'recordingPlaybackToken',
    method: RequestMethod.POST,
    path: 'recordings/:id/playback-token',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.files.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'recordingPlaybackClip',
    method: RequestMethod.GET,
    path: 'recordings/:id/playback/clip',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.files.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'exportRecording',
    method: RequestMethod.POST,
    path: 'recordings/:id/export',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.signed_urls.export'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'recordingExportStatus',
    method: RequestMethod.GET,
    path: 'recordings/:id/exports/:jobId',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.signed_urls.export'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'recordingExportDownloadToken',
    method: RequestMethod.POST,
    path: 'recordings/:id/exports/:jobId/download-token',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.signed_urls.export'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'recordingExportDownload',
    method: RequestMethod.GET,
    path: 'recordings/:id/exports/:jobId/download',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['recording.signed_urls.export'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'lnprVisits',
    method: RequestMethod.GET,
    path: 'lnpr/visits',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['analytics.lnpr.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'lnprVisit',
    method: RequestMethod.GET,
    path: 'lnpr/visits/:id',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['analytics.lnpr.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'plateHistoryByBody',
    method: RequestMethod.POST,
    path: 'lnpr/plates/history',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['analytics.lnpr.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'occupancySummary',
    method: RequestMethod.GET,
    path: 'occupancy/summary',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['analytics.floor_traffic.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'analyticsOverview',
    method: RequestMethod.GET,
    path: 'analytics/overview',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['analytics.infrastructure.read'],
    noStore: true,
  },
  {
    controller: MobileOperationsController,
    controllerPath: 'api/mobile/v1',
    methodName: 'triageLnprHit',
    method: RequestMethod.POST,
    path: 'lnpr/hits/:id/triage',
    auth: 'role_permission',
    roles: ['admin', 'viewer'],
    permissions: ['lpr.visits.annotate'],
    noStore: true,
  },
];

describe('Mobile API v1 route security matrix', () => {
  it('pins every mobile controller route path and method in the matrix', () => {
    for (const contract of routeContracts) {
      const controllerPath = Reflect.getMetadata(PATH_METADATA, contract.controller);
      const handler = handlerFor(contract);

      expect(controllerPath).toBe(contract.controllerPath);
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(contract.path);
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(contract.method);
    }
  });

  it('requires role and permission metadata on protected resource routes', () => {
    for (const contract of routeContracts.filter(
      (route) => route.auth === 'role_permission',
    )) {
      const handler = handlerFor(contract);

      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(contract.roles);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(
        contract.permissions,
      );
    }
  });

  it('keeps only mobile auth login, refresh, config, and profile routes outside role-permission gates', () => {
    const nonRolePermissionRoutes = routeContracts
      .filter((route) => route.auth !== 'role_permission')
      .map((route) => `${route.controllerPath}/${route.path}`);

    expect(nonRolePermissionRoutes).toEqual([
      'api/mobile/v1/auth/login',
      'api/mobile/v1/auth/refresh',
      'api/mobile/v1/auth/logout',
      'api/mobile/v1/auth/logout-all',
      'api/mobile/v1/app/config',
      'api/mobile/v1/me',
      'api/mobile/v1/cameras/:id/whep',
    ]);
  });

  it('marks sensitive mobile routes as no-store', () => {
    for (const contract of routeContracts.filter((route) => route.noStore)) {
      const headers = Reflect.getMetadata(HEADERS_METADATA, handlerFor(contract));

      expect(headers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'Cache-Control',
            value: 'no-store',
          }),
        ]),
      );
    }
  });
});

function handlerFor(contract: RouteContract) {
  return (contract.controller as { prototype: Record<string, object> }).prototype[
    contract.methodName
  ];
}
