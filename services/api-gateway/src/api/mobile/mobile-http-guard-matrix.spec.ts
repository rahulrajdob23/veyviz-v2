import { ForbiddenException, type INestApplication } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { LegalService } from '../legal/legal.service';
import { MobileAuthController } from './mobile-auth.controller';
import { MobileAuthService } from './mobile-auth.service';
import { MobileAnalyticsSummaryService } from './mobile-analytics-summary.service';
import { MobileCameraGroupsService } from './mobile-camera-groups.service';
import { MobileCoreController } from './mobile-core.controller';
import { MobileCoreService } from './mobile-core.service';
import { MobileDevicesController } from './mobile-devices.controller';
import { MobileDevicesService } from './mobile-devices.service';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';
import { MobileOperationsController } from './mobile-operations.controller';
import { MobileOperationsService } from './mobile-operations.service';
import { MobileRecordingExportsService } from './mobile-recording-exports.service';
import { MobileRecordingPlaybackService } from './mobile-recording-playback.service';
import { MobileStreamTokenService } from './mobile-stream-token.service';
import { MobileWhepProxyService } from './mobile-whep-proxy.service';
import { LegalAcceptanceGuard } from '../../auth/legal-acceptance.guard';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { RevocationsResolverService } from '../../auth/revocations-resolver.service';
import { RolesGuard } from '../../auth/roles.guard';
import { ProblemDetailsFilter } from '../../common/problem.filter';
import { SecurityAuditInterceptor } from '../../common/security-audit.interceptor';
import { AppI18nService } from '../../i18n/app-i18n.service';
import { JwtAssertionVerifierService } from '../../security/jwt-assertion-verifier.service';

type HttpRoute = {
  method: 'delete' | 'get' | 'patch' | 'post';
  url: string;
  permission?: string;
  body?: Record<string, unknown>;
};

type AuditMobileMutationRoute = HttpRoute & {
  expectedServiceKey:
    | 'mobileAuth.logout'
    | 'mobileAuth.logoutAll'
    | 'mobileCore.selectedSite'
    | 'mobileCore.updatePreferences'
    | 'mobileCore.upsertPin'
    | 'mobileCore.deletePin'
    | 'mobileDevices.registerDevice'
    | 'mobileDevices.unregisterDevice'
    | 'mobileDevices.markNotificationsRead'
    | 'mobileDevices.resolveNotification'
    | 'mobileOperations.acknowledgeAlert'
    | 'mobileOperations.plateHistory'
    | 'mobileOperations.triageLnprHit'
    | 'mobileRecordingPlayback.issuePlaybackToken'
    | 'mobileRecordingExports.issueDownloadToken'
    | 'mobileRecordingExports.requestExport'
    | 'mobileStreamTokens.issue'
    | 'mobileWhepProxy.proxy';
  forbiddenAuditValues: string[];
};

const auditMobileMutationRoutes: AuditMobileMutationRoute[] = [
  {
    method: 'post',
    url: '/api/mobile/v1/auth/logout',
    body: {
      tenantId: 'tenant-a',
      sessionId: 'sid-1',
      deviceId: 'device-1',
      refreshToken: 'raw-logout-refresh-token',
    },
    expectedServiceKey: 'mobileAuth.logout',
    forbiddenAuditValues: ['raw-logout-refresh-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/auth/logout-all',
    body: {
      tenantId: 'tenant-a',
      exceptCurrent: true,
      accessToken: 'raw-logout-all-token',
    },
    expectedServiceKey: 'mobileAuth.logoutAll',
    forbiddenAuditValues: ['raw-logout-all-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/devices/register',
    permission: 'topology.sites.read',
    body: {
      deviceId: 'device-1',
      platform: 'ios',
      appVersion: '1.0.0',
      pushToken: 'raw-push-token',
    },
    expectedServiceKey: 'mobileDevices.registerDevice',
    forbiddenAuditValues: ['raw-push-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/sites/select?siteId=site-1',
    permission: 'topology.sites.read',
    body: {
      selectedSiteId: 'site-1',
      bearerToken: 'body-token-should-redact',
    },
    expectedServiceKey: 'mobileCore.selectedSite',
    forbiddenAuditValues: ['body-token-should-redact'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/preferences',
    permission: 'topology.sites.read',
    body: {
      selectedSiteId: 'site-1',
      notificationPrefs: {
        criticalOnly: true,
        pushToken: 'raw-preference-push-token',
      },
    },
    expectedServiceKey: 'mobileCore.updatePreferences',
    forbiddenAuditValues: ['raw-preference-push-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/pins',
    permission: 'topology.sites.read',
    body: {
      targetType: 'camera',
      targetId: 'camera-1',
      streamUrl: 'rtsp://camera.internal/pinned',
    },
    expectedServiceKey: 'mobileCore.upsertPin',
    forbiddenAuditValues: ['rtsp://camera.internal/pinned'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/pins/delete',
    permission: 'topology.sites.read',
    body: {
      targetType: 'camera',
      targetId: 'camera-1',
      bearerToken: 'pin-delete-token',
    },
    expectedServiceKey: 'mobileCore.deletePin',
    forbiddenAuditValues: ['pin-delete-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/alerts/alert-1/acknowledge',
    permission: 'alerts.alerts.write',
    body: {
      idempotencyKey: 'ack-1',
      note: 'token=raw-alert-token',
    },
    expectedServiceKey: 'mobileOperations.acknowledgeAlert',
    forbiddenAuditValues: ['raw-alert-token'],
  },
  {
    method: 'delete',
    url: '/api/mobile/v1/devices/device-1',
    permission: 'topology.sites.read',
    body: {
      deviceId: 'device-1',
      pushToken: 'raw-delete-device-push-token',
    },
    expectedServiceKey: 'mobileDevices.unregisterDevice',
    forbiddenAuditValues: ['raw-delete-device-push-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/notifications/read',
    permission: 'alerts.alerts.read',
    body: {
      notificationIds: ['notification-1'],
      pushToken: 'raw-push-token',
    },
    expectedServiceKey: 'mobileDevices.markNotificationsRead',
    forbiddenAuditValues: ['raw-push-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/notifications/resolve',
    permission: 'alerts.alerts.read',
    body: {
      notificationId: 'notification-1',
      mediaUrl: 'https://storage.googleapis.com/private/clip.mp4',
    },
    expectedServiceKey: 'mobileDevices.resolveNotification',
    forbiddenAuditValues: ['storage.googleapis.com'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/lnpr/hits/hit-1/triage',
    permission: 'lpr.visits.annotate',
    body: {
      decision: 'acknowledged',
      plateText: 'KA01AB1234',
    },
    expectedServiceKey: 'mobileOperations.triageLnprHit',
    forbiddenAuditValues: ['KA01AB1234'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/cameras/camera-1/whep',
    permission: 'camera.streams.read',
    body: {
      streamToken: 'raw-whep-offer-token',
      offer: 'v=0\r\ns=private-offer',
    },
    expectedServiceKey: 'mobileWhepProxy.proxy',
    forbiddenAuditValues: ['raw-whep-offer-token'],
  },
  {
    method: 'patch',
    url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
    permission: 'camera.streams.read',
    body: {
      streamToken: 'raw-whep-patch-token',
      candidate: 'candidate private-host 10.0.0.5',
    },
    expectedServiceKey: 'mobileWhepProxy.proxy',
    forbiddenAuditValues: ['raw-whep-patch-token'],
  },
  {
    method: 'delete',
    url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
    permission: 'camera.streams.read',
    body: {
      streamToken: 'raw-whep-delete-token',
    },
    expectedServiceKey: 'mobileWhepProxy.proxy',
    forbiddenAuditValues: ['raw-whep-delete-token'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/recordings/recording-1/export',
    permission: 'recording.signed_urls.export',
    body: {
      idempotencyKey: 'export-1',
      signedUrl:
        'https://storage.googleapis.com/private/recording.mp4?X-Goog-Signature=abc123',
    },
    expectedServiceKey: 'mobileRecordingExports.requestExport',
    forbiddenAuditValues: ['storage.googleapis.com', 'abc123'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/recordings/recording-1/playback-token',
    permission: 'recording.files.read',
    body: {
      playbackVariant: 'mp4-proxy',
      debugStorageRef: 'gs://tenant-a/recordings/recording-1.mp4',
    },
    expectedServiceKey: 'mobileRecordingPlayback.issuePlaybackToken',
    forbiddenAuditValues: ['gs://tenant-a/recordings/recording-1.mp4'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/recordings/recording-1/exports/job-1/download-token',
    permission: 'recording.signed_urls.export',
    body: {
      storageObjectRef: {
        bucket: 'private-recording-exports',
        objectKey: 'tenants/tenant-a/recordings/recording-1/exports/job-1.mp4',
      },
      downloadUrl:
        'https://storage.googleapis.com/private/job-1.mp4?Signature=abc123',
    },
    expectedServiceKey: 'mobileRecordingExports.issueDownloadToken',
    forbiddenAuditValues: [
      'private-recording-exports',
      'tenants/tenant-a/recordings/recording-1/exports/job-1.mp4',
      'storage.googleapis.com',
      'abc123',
    ],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/lnpr/plates/history',
    permission: 'analytics.lnpr.read',
    body: { plateText: 'KA01AB1234' },
    expectedServiceKey: 'mobileOperations.plateHistory',
    forbiddenAuditValues: ['KA01AB1234'],
  },
  {
    method: 'post',
    url: '/api/mobile/v1/cameras/camera-1/stream-token',
    permission: 'camera.streams.read',
    body: {
      quality: 'auto',
      debugStream: 'rtsp://camera.internal/live',
    },
    expectedServiceKey: 'mobileStreamTokens.issue',
    forbiddenAuditValues: ['rtsp://camera.internal/live'],
  },
];

const protectedRoutes: HttpRoute[] = [
  {
    method: 'post',
    url: '/api/mobile/v1/auth/logout',
    body: { tenantId: 'tenant-b', sessionId: 'session-1' },
  },
  {
    method: 'post',
    url: '/api/mobile/v1/auth/logout-all',
    body: { tenantId: 'tenant-b' },
  },
  { method: 'get', url: '/api/mobile/v1/me' },
  {
    method: 'get',
    url: '/api/mobile/v1/sites',
    permission: 'topology.sites.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/sites/selected?siteId=site-1',
    permission: 'topology.sites.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/sites/select?siteId=site-1',
    permission: 'topology.sites.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/preferences',
    permission: 'topology.sites.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/preferences',
    permission: 'topology.sites.read',
    body: { selectedSiteId: 'site-1' },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/pins?targetType=camera',
    permission: 'topology.sites.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/pins',
    permission: 'topology.sites.read',
    body: { targetType: 'camera', targetId: 'camera-1' },
  },
  {
    method: 'post',
    url: '/api/mobile/v1/pins/delete',
    permission: 'topology.sites.read',
    body: { targetType: 'camera', targetId: 'camera-1' },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/dashboard/summary',
    permission: 'dashboard.snapshots.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/dashboard',
    permission: 'dashboard.snapshots.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/devices/register',
    permission: 'topology.sites.read',
    body: {
      deviceId: 'device-1',
      platform: 'ios',
      appVersion: '1.0.0',
      pushToken: 'push-token',
    },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/devices',
    permission: 'topology.sites.read',
  },
  {
    method: 'delete',
    url: '/api/mobile/v1/devices/device-1',
    permission: 'topology.sites.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/notifications',
    permission: 'alerts.alerts.read',
  },

  {
    method: 'post',
    url: '/api/mobile/v1/notifications/read',
    permission: 'alerts.alerts.read',
    body: { notificationIds: ['notification-1'] },
  },
  {
    method: 'post',
    url: '/api/mobile/v1/notifications/resolve',
    permission: 'alerts.alerts.read',
    body: { notificationId: 'notification-1' },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/alerts',
    permission: 'alerts.alerts.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/alerts/alert-1',
    permission: 'alerts.alerts.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/alerts/alert-1/acknowledge',
    permission: 'alerts.alerts.write',
    body: { idempotencyKey: 'ack-1' },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/cameras',
    permission: 'camera.registry.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/live/groups',
    permission: 'camera.registry.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/cameras/camera-1',
    permission: 'camera.registry.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/cameras/camera-1/stream-token',
    permission: 'camera.streams.read',
    body: { quality: 'auto' },
  },
  {
    method: 'post',
    url: '/api/mobile/v1/cameras/camera-1/whep',
    permission: 'camera.streams.read',
  },
  {
    method: 'patch',
    url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
    permission: 'camera.streams.read',
  },
  {
    method: 'delete',
    url: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
    permission: 'camera.streams.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/recordings',
    permission: 'recording.files.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/recordings/recording-1',
    permission: 'recording.files.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/recordings/recording-1/playback-token',
    permission: 'recording.files.read',
    body: { playbackVariant: 'mp4-proxy' },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/recordings/recording-1/playback/clip',
    permission: 'recording.files.read',
  },

  {
    method: 'post',
    url: '/api/mobile/v1/recordings/recording-1/export',
    permission: 'recording.signed_urls.export',
    body: { idempotencyKey: 'export-1' },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/recordings/recording-1/exports/job-1',
    permission: 'recording.signed_urls.export',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/recordings/recording-1/exports/job-1/download-token',
    permission: 'recording.signed_urls.export',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/recordings/recording-1/exports/job-1/download',
    permission: 'recording.signed_urls.export',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/lnpr/visits',
    permission: 'analytics.lnpr.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/lnpr/visits/visit-1',
    permission: 'analytics.lnpr.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/lnpr/plates/history',
    permission: 'analytics.lnpr.read',
    body: { plateText: 'KA01AB1234' },
  },
  {
    method: 'get',
    url: '/api/mobile/v1/occupancy/summary',
    permission: 'analytics.floor_traffic.read',
  },
  {
    method: 'get',
    url: '/api/mobile/v1/analytics/overview',
    permission: 'analytics.infrastructure.read',
  },
  {
    method: 'post',
    url: '/api/mobile/v1/lnpr/hits/hit-1/triage',
    permission: 'lpr.visits.annotate',
    body: { decision: 'acknowledged' },
  },
];

describe('Mobile API v1 HTTP guard matrix', () => {
  const originalEnv = { ...process.env };
  let app: INestApplication;
  let mobileAuth: Record<string, jest.Mock>;
  let mobileCore: Record<string, jest.Mock>;
  let mobileDevices: Record<string, jest.Mock>;
  let mobileOperations: Record<string, jest.Mock>;
  let mobileCameraGroups: Record<string, jest.Mock>;
  let mobileStreamTokens: Record<string, jest.Mock>;
  let mobileRecordingExports: Record<string, jest.Mock>;
  let mobileRecordingPlayback: Record<string, jest.Mock>;
  let mobileWhepProxy: Record<string, jest.Mock>;
  let mobileAnalytics: Record<string, jest.Mock>;
  let permissions: jest.Mocked<
    Pick<
      PermissionsResolverService,
      | 'resolvePermissions'
      | 'hasAnyScopedPermission'
      | 'recordPolicyDecision'
      | 'recordAuditEvent'
    >
  >;

  beforeEach(async () => {
    process.env = {
      ...originalEnv,
      BFF_ENFORCE_BROWSER_ONLY: 'false',
      IAM_ADMIN_PERMISSION_BYPASS: 'false',
      IAM_ALLOW_ADMIN_IAM_BOOTSTRAP: 'false',
      KEYCLOAK_ALLOWED_TENANTS: 'tenant-a,tenant-b',
      KEYCLOAK_CLIENT_ID_API: 'hub-api',
      KEYCLOAK_ISSUER: 'https://issuer.example/realms/tenant-a',
      KEYCLOAK_JWKS_URL:
        'https://issuer.example/realms/tenant-a/protocol/openid-connect/certs',
      MOBILE_API_V1_ALLOWED_TENANTS: 'tenant-a',
      MOBILE_API_V1_ENABLED: 'true',
      MOBILE_LNPR_ENABLED: 'true',
      MOBILE_RECORDING_EXPORT_ENABLED: 'true',
      MOBILE_STREAM_TOKEN_ENABLED: 'true',
      WS_TICKET_SECRET: 'test-ws-ticket-secret',
    };
    mobileAuth = {
      login: jest.fn().mockResolvedValue(envelope({ token: 'access' })),
      logout: jest.fn().mockResolvedValue(envelope({ loggedOut: true })),
      logoutAll: jest.fn().mockResolvedValue(envelope({ loggedOut: true })),
      refresh: jest.fn().mockResolvedValue(envelope({ token: 'access' })),
    };
    mobileCore = {
      dashboardSummary: jest.fn().mockResolvedValue(
        envelope({ sections: [] }),
      ),
      listSites: jest.fn().mockResolvedValue(envelope({ items: [] })),
      me: jest.fn().mockReturnValue(envelope({ userId: 'operator-1' })),
      preferences: jest.fn().mockResolvedValue(envelope({ selectedSiteId: 'site-1' })),
      selectedSite: jest.fn().mockResolvedValue(envelope({ siteId: 'site-1' })),
      listPins: jest.fn().mockResolvedValue(envelope({ items: [] })),
      updatePreferences: jest.fn().mockResolvedValue(envelope({ selectedSiteId: 'site-1' })),
      upsertPin: jest.fn().mockResolvedValue(envelope({ targetId: 'camera-1' })),
      deletePin: jest.fn().mockResolvedValue(envelope({ deleted: true })),
    };
    mobileDevices = {
      listDevices: jest.fn().mockResolvedValue(envelope({ items: [] })),
      listNotifications: jest.fn().mockResolvedValue(envelope({ items: [] })),
      markNotificationsRead: jest.fn().mockResolvedValue(envelope({ read: 1 })),
      registerDevice: jest.fn().mockResolvedValue(envelope({ deviceId: 'device-1' })),
      resolveNotification: jest.fn().mockResolvedValue(envelope({ notificationId: 'notification-1' })),
      unregisterDevice: jest.fn().mockResolvedValue(envelope({ deviceId: 'device-1' })),
    };
    mobileOperations = {
      acknowledgeAlert: jest.fn().mockResolvedValue(envelope({ acknowledged: true })),
      alertDetail: jest.fn().mockResolvedValue(envelope({ id: 'alert-1' })),
      cameraDetail: jest.fn().mockResolvedValue(envelope({ id: 'camera-1' })),
      exportRecording: jest.fn().mockReturnValue(envelope({ queued: false })),
      listAlerts: jest.fn().mockResolvedValue(envelope({ items: [] })),
      listCameras: jest.fn().mockResolvedValue(envelope({ items: [] })),
      listLnprVisits: jest.fn().mockResolvedValue(envelope({ items: [] })),
      listRecordings: jest.fn().mockResolvedValue(envelope({ items: [] })),
      lnprVisitDetail: jest.fn().mockResolvedValue(envelope({ id: 'visit-1' })),
      plateHistory: jest.fn().mockResolvedValue(envelope({ items: [] })),
      recordingDetail: jest.fn().mockResolvedValue(envelope({ id: 'recording-1' })),
      triageLnprHit: jest.fn().mockResolvedValue(envelope({ id: 'hit-1' })),
    };
    mobileCameraGroups = {
      liveGroups: jest.fn().mockResolvedValue(envelope({ groups: [] })),
    };
    mobileStreamTokens = {
      issue: jest.fn().mockResolvedValue(envelope({ token: 'stream-token' })),
    };
    mobileRecordingExports = {
      requestExport: jest.fn().mockResolvedValue(envelope({ jobId: 'export-1' })),
      getExportStatus: jest.fn().mockResolvedValue(envelope({ jobId: 'job-1' })),
      issueDownloadToken: jest.fn().mockResolvedValue(envelope({ token: 'export-token' })),
      streamCompletedExport: jest.fn().mockResolvedValue({
        statusCode: 200,
        contentType: 'video/mp4',
        contentDisposition: 'attachment; filename="recording-1-job-1.mp4"',
        contentLength: 4,
        headers: { 'cache-control': 'private, no-store' },
        stream: { pipe: jest.fn() },
      }),
    };
    mobileRecordingPlayback = {
      issuePlaybackToken: jest.fn().mockResolvedValue(envelope({ token: 'playback-token' })),
      streamPlaybackClip: jest.fn().mockResolvedValue({
        statusCode: 200,
        contentType: 'video/mp4',
        contentDisposition: 'inline; filename="recording-1.mp4"',
        contentLength: 4,
        headers: { 'cache-control': 'private, no-store' },
        stream: { pipe: jest.fn() },
      }),
    };
    mobileWhepProxy = {
      proxy: jest.fn().mockResolvedValue({
        statusCode: 201,
        headers: { 'cache-control': 'no-store', 'content-type': 'application/sdp' },
        body: Buffer.from('answer-sdp'),
      }),
    };
    mobileAnalytics = {
      occupancySummary: jest.fn().mockResolvedValue(envelope({ zones: [] })),
      operationsOverview: jest.fn().mockResolvedValue(envelope({ cards: [] })),
    };
    permissions = {
      resolvePermissions: jest.fn().mockResolvedValue([]),
      hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
      recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
      recordAuditEvent: jest.fn().mockResolvedValue(undefined),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [
        MobileAuthController,
        MobileCoreController,
        MobileDevicesController,
        MobileOperationsController,
      ],
      providers: [
        MobileFeatureFlagsService,
        ProblemDetailsFilter,
        {
          provide: AppI18nService,
          useValue: {
            formatZodIssues: (issues: unknown) => issues,
            localeFromRequest: () => 'en',
            t: (key: string) => key,
            translateMessage: (message?: string) => message,
          },
        },
        {
          provide: LegalService,
          useValue: {
            hasAcceptedAllRequiredDocuments: jest.fn().mockResolvedValue(true),
          },
        },
        {
          provide: MobileAuthService,
          useValue: mobileAuth,
        },
        {
          provide: MobileAnalyticsSummaryService,
          useValue: mobileAnalytics,
        },
        {
          provide: MobileCameraGroupsService,
          useValue: mobileCameraGroups,
        },
        {
          provide: MobileCoreService,
          useValue: mobileCore,
        },
        {
          provide: MobileDevicesService,
          useValue: mobileDevices,
        },
        {
          provide: PermissionsResolverService,
          useValue: permissions,
        },
        {
          provide: MobileOperationsService,
          useValue: mobileOperations,
        },
        {
          provide: MobileRecordingExportsService,
          useValue: mobileRecordingExports,
        },
        {
          provide: MobileRecordingPlaybackService,
          useValue: mobileRecordingPlayback,
        },
        {
          provide: MobileStreamTokenService,
          useValue: mobileStreamTokens,
        },
        {
          provide: MobileWhepProxyService,
          useValue: mobileWhepProxy,
        },
        {
          provide: RevocationsResolverService,
          useValue: {
            isRevoked: jest.fn().mockResolvedValue(false),
          },
        },
        {
          provide: JwtAssertionVerifierService,
          useValue: {
            verifyAssertion: jest.fn().mockImplementation(async ({ token }) => ({
              ok: true,
              payload: decodeTokenPayload(token),
              protectedHeaderAlg: 'RS256',
            })),
          },
        },
        {
          provide: APP_GUARD,
          useClass: (require('../../auth/oidc.guard') as typeof import('../../auth/oidc.guard'))
            .OidcGuard,
        },
        {
          provide: APP_GUARD,
          useClass: LegalAcceptanceGuard,
        },
        {
          provide: APP_GUARD,
          useClass: RolesGuard,
        },
        {
          provide: APP_GUARD,
          useClass: PermissionsGuard,
        },
        {
          provide: APP_INTERCEPTOR,
          useClass: SecurityAuditInterceptor,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(moduleRef.get(ProblemDetailsFilter));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  it.each(protectedRoutes)(
    'returns the mobile error envelope for unauthenticated $method $url',
    async (route) => {
      await httpRequest(route)
        .set('x-request-id', requestIdFor('missing-auth', route))
        .expect(401)
        .expect('content-type', /json/)
        .expect(({ body }) => {
          expect(body).toEqual({
            error: {
              code: 'MOBILE_UNAUTHENTICATED',
              message: 'Authentication is required.',
              requestId: requestIdFor('missing-auth', route),
              retryable: false,
            },
          });
        });
      expectNoMobileBackendCalls();
    },
  );

  it.each(protectedRoutes)(
    'denies authenticated mobile-disallowed tenant before backend calls for $method $url',
    async (route) => {
      await httpRequest(route)
        .set('x-request-id', requestIdFor('tenant-denied', route))
        .set(
          'authorization',
          `Bearer ${bearerToken({
            permissions: route.permission ? [route.permission] : [],
            roles: route.permission ? ['viewer'] : [],
            tenantId: 'tenant-b',
          })}`,
        )
        .expect(403)
        .expect(({ body }) => {
          expect(body.error).toMatchObject({
            code: 'MOBILE_PERMISSION_DENIED',
            requestId: requestIdFor('tenant-denied', route),
            retryable: false,
          });
        });
      expectNoMobileBackendCalls();
    },
  );

  it.each(protectedRoutes.filter((route) => Boolean(route.permission)))(
    'denies authenticated users missing route permission before backend calls for $method $url',
    async (route) => {
      await httpRequest(route)
        .set('x-request-id', requestIdFor('permission-denied', route))
        .set(
          'authorization',
          `Bearer ${bearerToken({
            permissions: ['unrelated.permission'],
            roles: ['viewer'],
            tenantId: 'tenant-a',
          })}`,
        )
        .expect(403)
        .expect(({ body }) => {
          expect(body.error).toMatchObject({
            code: 'MOBILE_PERMISSION_DENIED',
            requestId: requestIdFor('permission-denied', route),
            retryable: false,
          });
        });
      expectNoMobileBackendCalls();
    },
  );

  it('returns the mobile error envelope for unauthenticated protected routes', async () => {
    await request(app.getHttpServer())
      .get('/api/mobile/v1/dashboard')
      .set('x-request-id', 'req-mobile-http-missing-auth')
      .expect(401)
      .expect('content-type', /json/)
      .expect(({ body }) => {
        expect(body).toEqual({
          error: {
            code: 'MOBILE_UNAUTHENTICATED',
            message: 'Authentication is required.',
            requestId: 'req-mobile-http-missing-auth',
            retryable: false,
          },
        });
      });
    expect(mobileCore.dashboardSummary).not.toHaveBeenCalled();
  });

  it('denies authenticated users when the mobile tenant allowlist excludes their tenant', async () => {
    await request(app.getHttpServer())
      .get('/api/mobile/v1/dashboard')
      .set('x-request-id', 'req-mobile-http-tenant-denied')
      .set(
        'authorization',
        `Bearer ${bearerToken({
          permissions: ['dashboard.snapshots.read'],
          roles: ['viewer'],
          tenantId: 'tenant-b',
        })}`,
      )
      .expect(403)
      .expect(({ body }) => {
        expect(body.error).toMatchObject({
          code: 'MOBILE_PERMISSION_DENIED',
          requestId: 'req-mobile-http-tenant-denied',
          retryable: false,
        });
      });
    expect(mobileCore.dashboardSummary).not.toHaveBeenCalled();
  });

  it('allows a permitted tenant user through HTTP guards and preserves no-store', async () => {
    await request(app.getHttpServer())
      .get('/api/mobile/v1/dashboard')
      .set('x-request-id', 'req-mobile-http-allowed')
      .set(
        'authorization',
        `Bearer ${bearerToken({
          permissions: ['dashboard.snapshots.read'],
          roles: ['viewer'],
          tenantId: 'tenant-a',
        })}`,
      )
      .expect(200)
      .expect('cache-control', 'no-store')
      .expect(({ body }) => {
        expect(body.data).toEqual({ sections: [] });
        expect(body.meta.requestId).toBe('req-mobile-http-allowed');
      });
    expect(mobileCore.dashboardSummary).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({
        sub: 'operator-1',
        tenantId: 'tenant-a',
        roles: ['viewer'],
      }),
      expect.any(String),
    );
    expect(permissions.recordPolicyDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: 'allow',
        tenantId: 'tenant-a',
      }),
    );
  });

  it.each([
    ['get', '/api/mobile/v1/sites/selected?siteId=site-inaccessible'],
    ['post', '/api/mobile/v1/sites/select?siteId=site-inaccessible'],
  ] as const)(
    'returns MOBILE_PERMISSION_DENIED when an explicit site is inaccessible for %s %s',
    async (method, url) => {
      mobileCore.selectedSite.mockRejectedValueOnce(
        new ForbiddenException('requested mobile site is not accessible'),
      );

      await request(app.getHttpServer())
        [method](url)
        .set('x-request-id', `req-explicit-site-denied-${method}`)
        .set(
          'authorization',
          `Bearer ${bearerToken({
            permissions: ['topology.sites.read'],
            roles: ['viewer'],
            tenantId: 'tenant-a',
          })}`,
        )
        .expect(403)
        .expect(({ body }) => {
          expect(body.error).toEqual({
            code: 'MOBILE_PERMISSION_DENIED',
            message: 'You do not have access to this resource.',
            requestId: `req-explicit-site-denied-${method}`,
            retryable: false,
          });
        });
    },
  );

  it.each(auditMobileMutationRoutes)(
    'records redacted HTTP mutation audit context for $method $url',
    async (route) => {
      await httpRequest(route)
        .set('x-request-id', requestIdFor('audit', route))
        .set('user-agent', 'VeyvizMobile/1.0')
        .set('x-forwarded-for', '203.0.113.20')
        .set(
          'authorization',
          `Bearer ${bearerToken({
            permissions: route.permission ? [route.permission] : [],
            roles: route.permission ? ['viewer'] : [],
            tenantId: 'tenant-a',
          })}`,
        )
        .expect((res) => {
          expect([200, 201]).toContain(res.status);
        });

      await flushPromises();

      expect(expectedAuditRouteService(route)).toHaveBeenCalled();
      const auditCall = permissions.recordAuditEvent.mock.calls
        .map(([input]) => input)
        .find(
          (input) =>
            input.action === 'http.mutation.execute' &&
            input.requestId === requestIdFor('audit', route),
        );
      expect(auditCall).toEqual(
        expect.objectContaining({
          action: 'http.mutation.execute',
          actorId: 'operator-1',
          decision: 'allow',
          reason: 'mutation_request_succeeded',
          requestId: requestIdFor('audit', route),
          tenantId: 'tenant-a',
          userAgent: 'VeyvizMobile/1.0',
        }),
      );
      const serializedContext = JSON.stringify(auditCall?.context);
      expect(serializedContext).toContain(route.url.split('?')[0]);
      expect(serializedContext).toContain('"body"');
      for (const forbidden of route.forbiddenAuditValues) {
        expect(serializedContext).not.toContain(forbidden);
      }
    },
  );

  function httpRequest(route: HttpRoute) {
    const call = request(app.getHttpServer())[route.method](route.url);
    if (route.body) {
      call.send(route.body);
    }
    return call;
  }

  function expectNoMobileBackendCalls() {
    for (const service of [
      mobileAuth,
      mobileCore,
      mobileDevices,
      mobileOperations,
      mobileCameraGroups,
      mobileStreamTokens,
      mobileRecordingExports,
      mobileRecordingPlayback,
      mobileWhepProxy,
      mobileAnalytics,
    ]) {
      for (const mock of Object.values(service)) {
        expect(mock).not.toHaveBeenCalled();
      }
    }
  }

  function expectedAuditRouteService(route: AuditMobileMutationRoute) {
    if (route.expectedServiceKey === 'mobileAuth.logout') {
      return mobileAuth.logout;
    }
    if (route.expectedServiceKey === 'mobileAuth.logoutAll') {
      return mobileAuth.logoutAll;
    }
    if (route.expectedServiceKey === 'mobileCore.selectedSite') {
      return mobileCore.selectedSite;
    }
    if (route.expectedServiceKey === 'mobileCore.updatePreferences') {
      return mobileCore.updatePreferences;
    }
    if (route.expectedServiceKey === 'mobileCore.upsertPin') {
      return mobileCore.upsertPin;
    }
    if (route.expectedServiceKey === 'mobileCore.deletePin') {
      return mobileCore.deletePin;
    }
    if (route.expectedServiceKey === 'mobileDevices.registerDevice') {
      return mobileDevices.registerDevice;
    }
    if (route.expectedServiceKey === 'mobileDevices.unregisterDevice') {
      return mobileDevices.unregisterDevice;
    }
    if (route.expectedServiceKey === 'mobileDevices.markNotificationsRead') {
      return mobileDevices.markNotificationsRead;
    }
    if (route.expectedServiceKey === 'mobileDevices.resolveNotification') {
      return mobileDevices.resolveNotification;
    }
    if (route.expectedServiceKey === 'mobileOperations.acknowledgeAlert') {
      return mobileOperations.acknowledgeAlert;
    }
    if (route.expectedServiceKey === 'mobileOperations.plateHistory') {
      return mobileOperations.plateHistory;
    }
    if (route.expectedServiceKey === 'mobileOperations.triageLnprHit') {
      return mobileOperations.triageLnprHit;
    }
    if (route.expectedServiceKey === 'mobileRecordingExports.requestExport') {
      return mobileRecordingExports.requestExport;
    }
    if (route.expectedServiceKey === 'mobileRecordingExports.issueDownloadToken') {
      return mobileRecordingExports.issueDownloadToken;
    }
    if (route.expectedServiceKey === 'mobileRecordingPlayback.issuePlaybackToken') {
      return mobileRecordingPlayback.issuePlaybackToken;
    }
    if (route.expectedServiceKey === 'mobileWhepProxy.proxy') {
      return mobileWhepProxy.proxy;
    }
    return mobileStreamTokens.issue;
  }
});

function envelope<T>(data: T) {
  return { data, meta: {} };
}

function requestIdFor(prefix: string, route: HttpRoute) {
  return `req-${prefix}-${route.method}-${route.url.replace(/[^a-z0-9]+/gi, '-')}`;
}

function bearerToken(input: {
  permissions: string[];
  roles: string[];
  tenantId: string;
}) {
  const payload = {
    iss: `https://issuer.example/realms/${input.tenantId}`,
    aud: 'hub-api',
    sub: 'operator-1',
    tenant_id: input.tenantId,
    realm_access: { roles: input.roles },
    permissions: input.permissions,
    sid: 'sid-1',
    jti: 'jti-1',
  };
  return `${encodeBase64Url({ alg: 'RS256', typ: 'JWT' })}.${encodeBase64Url(
    payload,
  )}.signature`;
}

function decodeTokenPayload(token: string) {
  const payload = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

function encodeBase64Url(value: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function flushPromises() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}
