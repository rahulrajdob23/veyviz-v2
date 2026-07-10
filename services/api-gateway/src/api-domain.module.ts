import { Module, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthController } from './api/health/health.controller';
import { AgentsController } from './api/agents/agents.controller';
import { AgentsService } from './api/agents/agents.service';
import { CamerasController } from './api/cameras/cameras.controller';
import { CamerasService } from './api/cameras/cameras.service';
import { RecordingsController } from './api/recordings/recordings.controller';
import { RecordingsService } from './api/recordings/recordings.service';
import { AlertsController } from './api/alerts/alerts.controller';
import { AlertsService } from './api/alerts/alerts.service';
import { AlertTypesController } from './api/alert-types/alert-types.controller';
import { AlertTypesGatewayContract } from './api/alert-types/alert-types.service-contract';
import { AlertTypesService } from './services/alert-types.service';
import { HeartbeatsController } from './api/heartbeats/heartbeats.controller';
import { HeartbeatsService } from './api/heartbeats/heartbeats.service';
import { SitesController } from './api/sites/sites.controller';
import { SitesService } from './api/sites/sites.service';
import { LiveController } from './api/live/live.controller';
import { LiveHdLeaseService } from './api/live/live-hd-lease.service';
import { LIVE_HD_LEASE_STORE } from './api/live/live-hd-lease.types';
import { LiveSdTranscodeLeaseService } from './api/live/live-sd-transcode-lease.service';
import { LIVE_SD_TRANSCODE_LEASE_STORE } from './api/live/live-sd-transcode-lease.types';
import { LiveService } from './api/live/live.service';
import { LiveStateController } from './api/live/live-state.controller';
import { ZonesController } from './api/zones/zones.controller';
import { ZonesService } from './api/zones/zones.service';
import { WatchlistController } from './api/watchlist/watchlist.controller';
import { WatchlistService } from './api/watchlist/watchlist.service';
import { ForensicsController } from './api/forensics/forensics.controller';
import { ForensicsService } from './api/forensics/forensics.service';
import { ForensicsClientPrincipalGuard } from './api/forensics/client-principal.guard';
import { MediaController } from './api/media/media.controller';
import { MediaService } from './api/media/media.service';
import { ReportsService } from './services/reports.service';
import { ReportsController } from './api/reports/reports.controller';
import { ReportSettingsService } from './services/report-settings.service';
import { AnalyticsController } from './api/analytics/analytics.controller';
import { LprController } from './api/lpr/lpr.controller';
import { LprAuthorityRoutingService } from './api/lpr/lpr-authority-routing.service';
import { OperationsLedgerController } from './api/operations-ledger/operations-ledger.controller';
import { OperationsLedgerObjectAuth } from './api/operations-ledger/operations-ledger.object-auth';
import { OperationsLedgerService as OperationsLedgerApiService } from './api/operations-ledger/operations-ledger.service';
import { FeaturesController } from './api/features/features.controller';
import { FeaturesService } from './api/features/features.service';
import { PolygonsController } from './api/polygons/polygons.controller';
import { PolygonsService } from './api/polygons/polygons.service';
import { DashboardController } from './api/dashboard/dashboard.controller';
import { DashboardService } from './api/dashboard/dashboard.service';
import { LiveStateService } from './api/live/live-state.service';
import { RealtimeWsService } from './ws/realtime-ws.service';
import { AnalyticsService } from './api/analytics/analytics.service';
import { WsTicketController } from './api/ws/ws-ticket.controller';
import { WsTicketService } from './api/ws/ws-ticket.service';
import { IamController } from './api/iam/iam.controller';
import { IamService } from './api/iam/iam.service';
import { LegalController } from './api/legal/legal.controller';
import { LegalService } from './api/legal/legal.service';
import { RevocationsResolverService } from './auth/revocations-resolver.service';
import { PermissionsResolverService } from './auth/permissions-resolver.service';
import { MtlsCertificateStatusService } from './auth/mtls-certificate-status.service';
import { DeviceMtlsGuard } from './auth/device-mtls.guard';
import { InternalOrServiceClientMediaIngestGuard } from './auth/internal-or-service-client-media-ingest.guard';
import { ServiceClientPrincipalGuard } from './auth/service-client-principal.guard';
import { DeviceController } from './api/device/device.controller';
import { DeviceService } from './api/device/device.service';
import { ServiceClientsController } from './api/service-clients/service-clients.controller';
import { ServiceClientsService } from './api/service-clients/service-clients.service';
import { RedisPublishersController } from './api/redis-publishers/redis-publishers.controller';
import { RedisPublishersService } from './api/redis-publishers/redis-publishers.service';
import { IntegrationsController } from './api/integrations/integrations.controller';
import { TopologySyncController } from './api/topology/topology-sync.controller';
import { TopologySyncService } from './api/topology/topology-sync.service';
import { CameraCalibrationsController } from './api/topology/camera-calibrations.controller';
import { CameraCalibrationsService } from './api/topology/camera-calibrations.service';
import { CameraCalibrationFramesController } from './api/topology/camera-calibration-frames.controller';
import { CameraCalibrationFramesService } from './api/topology/camera-calibration-frames.service';
import { CameraCalibrationReadinessController } from './api/topology/camera-calibration-readiness.controller';
import { CameraCalibrationReadinessService } from './api/topology/camera-calibration-readiness.service';
import { AiRuleCriteriaController } from './api/topology/ai-rule-criteria.controller';
import { AiRuleCriteriaService } from './api/topology/ai-rule-criteria.service';
import { AiRuleMeasurementsController } from './api/topology/ai-rule-measurements.controller';
import { AiRuleMeasurementsService } from './api/topology/ai-rule-measurements.service';
import { InternalAuditController } from './api/internal/audit.controller';
import { InternalIamBootstrapController } from './api/internal/iam-bootstrap.controller';
import { LiveTranscoderInternalController } from './api/internal/live-transcoder.controller';
import { InternalMediaProofController } from './api/internal/media-proof.controller';
import { RtspAuthInternalController } from './api/internal/rtsp-auth.controller';
import { RtspAuthService } from './services/rtsp-auth.service';
import { RedisLiveHdLeaseStore } from './services/live-hd-lease-redis.store';
import { RedisLiveSdTranscodeLeaseStore } from './services/live-sd-transcode-lease-redis.store';
import { AppI18nService } from './i18n/app-i18n.service';
import { StorageService } from './services/storage.service';
import { MobileAuthController } from './api/mobile/mobile-auth.controller';
import { MobileAuthService } from './api/mobile/mobile-auth.service';
import { MobileCoreController } from './api/mobile/mobile-core.controller';
import { MobileCoreService } from './api/mobile/mobile-core.service';
import { MobileOperationsController } from './api/mobile/mobile-operations.controller';
import { MobileOperationsService } from './api/mobile/mobile-operations.service';
import { MobileDevicesController } from './api/mobile/mobile-devices.controller';
import { MobileDevicesService } from './api/mobile/mobile-devices.service';
import { MobileFeatureFlagsService } from './api/mobile/mobile-feature-flags.service';
import { MobilePriorityService } from './api/mobile/mobile-priority.service';
import { MobileCameraGroupsService } from './api/mobile/mobile-camera-groups.service';
import { MobileDashboardComposerService } from './api/mobile/mobile-dashboard-composer.service';
import { MobileStreamTokenService } from './api/mobile/mobile-stream-token.service';
import { MobileWhepProxyService } from './api/mobile/mobile-whep-proxy.service';
import { MobileRecordingPlaybackService } from './api/mobile/mobile-recording-playback.service';
import { MobileRecordingExportsService } from './api/mobile/mobile-recording-exports.service';
import { MobileAnalyticsSummaryService } from './api/mobile/mobile-analytics-summary.service';
import { MobilePushFanoutService } from './api/mobile/mobile-push-fanout.service';
import { MobilePushDeliveryWorkerService } from './api/mobile/mobile-push-delivery-worker.service';

type RouteGroup =
  | 'core'
  | 'mobile'
  | 'alerts'
  | 'recordings'
  | 'watchlist'
  | 'forensics'
  | 'reports'
  | 'topology'
  | 'analytics'
  | 'all';

type RouteBundle = {
  controllers: Type<unknown>[];
  providers: Type<unknown>[];
};

const KNOWN_GROUPS: RouteGroup[] = [
  'core',
  'mobile',
  'alerts',
  'recordings',
  'watchlist',
  'forensics',
  'reports',
  'topology',
  'analytics',
];

const CORE_BUNDLE: RouteBundle = {
  controllers: [
    HealthController,
    DashboardController,
    LegalController,
    WsTicketController,
    InternalAuditController,
    LiveTranscoderInternalController,
    InternalMediaProofController,
    RtspAuthInternalController,
  ],
  providers: [
    DashboardService,
    RealtimeWsService,
    WsTicketService,
    LiveService,
    LiveHdLeaseService,
    LiveSdTranscodeLeaseService,
    RedisLiveHdLeaseStore,
    RedisLiveSdTranscodeLeaseStore,
    RtspAuthService,
  ],
};

const MOBILE_BUNDLE: RouteBundle = {
  controllers: [
    MobileAuthController,
    MobileCoreController,
    MobileOperationsController,
    MobileDevicesController,
  ],
  providers: [
    MobileAuthService,
    MobileCoreService,
    MobileOperationsService,
    MobileDevicesService,
    MobileFeatureFlagsService,
    MobilePriorityService,
    MobileCameraGroupsService,
    MobileDashboardComposerService,
    MobileStreamTokenService,
    MobileWhepProxyService,
    MobileRecordingPlaybackService,
    MobileRecordingExportsService,
    MobileAnalyticsSummaryService,
    MobilePushFanoutService,
    MobilePushDeliveryWorkerService,
    SitesService,
    DashboardService,
    AlertsService,
    CamerasService,
    RecordingsService,
    LiveService,
    MediaService,
    StorageService,
    RtspAuthService,
    LprAuthorityRoutingService,
    AnalyticsService,
    PermissionsResolverService,
    AlertTypesService,
    AppI18nService,
  ],
};

const ALERTS_BUNDLE: RouteBundle = {
  controllers: [
    AlertsController,
    AlertTypesController,
    MediaController,
    HeartbeatsController,
  ],
  providers: [
    AlertsService,
    AlertTypesService,
    MediaService,
    HeartbeatsService,
    StorageService,
  ],
};

const TOPOLOGY_BUNDLE: RouteBundle = {
  controllers: [
    AgentsController,
    HeartbeatsController,
    CamerasController,
    LiveController,
    LiveStateController,
    SitesController,
    ZonesController,
    FeaturesController,
    PolygonsController,
    IamController,
    InternalIamBootstrapController,
    DeviceController,
    ServiceClientsController,
    RedisPublishersController,
    IntegrationsController,
    TopologySyncController,
    CameraCalibrationsController,
    CameraCalibrationFramesController,
    CameraCalibrationReadinessController,
    AiRuleCriteriaController,
    AiRuleMeasurementsController,
  ],
  providers: [
    AgentsService,
    HeartbeatsService,
    CamerasService,
    LiveService,
    LiveHdLeaseService,
    LiveSdTranscodeLeaseService,
    LiveStateService,
    RedisLiveHdLeaseStore,
    RedisLiveSdTranscodeLeaseStore,
    SitesService,
    ZonesService,
    FeaturesService,
    PolygonsService,
    IamService,
    DeviceMtlsGuard,
    DeviceService,
    ServiceClientPrincipalGuard,
    InternalOrServiceClientMediaIngestGuard,
    ServiceClientsService,
    RedisPublishersService,
    TopologySyncService,
    CameraCalibrationsService,
    CameraCalibrationFramesService,
    CameraCalibrationReadinessService,
    AiRuleCriteriaService,
    AiRuleMeasurementsService,
    RtspAuthService,
  ],
};

const RECORDINGS_BUNDLE: RouteBundle = {
  controllers: [RecordingsController, MediaController],
  providers: [RecordingsService, MediaService, StorageService],
};

const WATCHLIST_BUNDLE: RouteBundle = {
  controllers: [WatchlistController],
  providers: [WatchlistService, AlertTypesService],
};

const FORENSICS_BUNDLE: RouteBundle = {
  controllers: [ForensicsController],
  providers: [
    ForensicsService,
    ForensicsClientPrincipalGuard,
    RealtimeWsService,
  ],
};

const REPORTS_BUNDLE: RouteBundle = {
  controllers: [ReportsController],
  providers: [ReportsService, ReportSettingsService],
};

const ANALYTICS_BUNDLE: RouteBundle = {
  controllers: [AnalyticsController, LprController, OperationsLedgerController],
  providers: [
    AnalyticsService,
    LprAuthorityRoutingService,
    OperationsLedgerApiService,
    OperationsLedgerObjectAuth,
  ],
};

function dedupe<T>(values: T[]): T[] {
  const seen = new Set<T>();
  return values.filter((value) => {
    if (seen.has(value)) {
      return false;
    }
    seen.add(value);
    return true;
  });
}

function parseRouteGroups(): RouteGroup[] {
  const raw = process.env.API_GATEWAY_ROUTE_GROUPS?.trim();
  if (!raw) {
    throw new Error(
      `API_GATEWAY_ROUTE_GROUPS is required. Use one of: ${KNOWN_GROUPS.join(', ')}, all.`,
    );
  }

  const normalized = raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  const unique = dedupe(normalized);
  if (unique.some((item) => item === 'all')) {
    return [...KNOWN_GROUPS];
  }

  if (!unique.length) {
    throw new Error(
      `API_GATEWAY_ROUTE_GROUPS must include at least one valid group: ${KNOWN_GROUPS.join(', ')}, all.`,
    );
  }

  const invalid = unique.filter(
    (item) => !KNOWN_GROUPS.includes(item as RouteGroup),
  );
  if (invalid.length) {
    throw new Error(
      `Invalid API_GATEWAY_ROUTE_GROUPS value(s): ${invalid.join(', ')}. Allowed: ${KNOWN_GROUPS.join(', ')}, all`,
    );
  }

  return unique as RouteGroup[];
}

export function buildRouteBundle(groups: RouteGroup[]): RouteBundle {
  const selectedControllers: Type<unknown>[] = [HealthController];
  const selectedProviders: Type<unknown>[] = [];

  const includeCore = groups.includes('core');
  const includeMobile = groups.includes('mobile');
  const includeAlerts = groups.includes('alerts');
  const includeRecordings = groups.includes('recordings');
  const includeWatchlist = groups.includes('watchlist');
  const includeForensics = groups.includes('forensics');
  const includeReports = groups.includes('reports');
  const includeTopology = groups.includes('topology');
  const includeAnalytics = groups.includes('analytics');

  if (includeCore) {
    selectedControllers.push(...CORE_BUNDLE.controllers);
    selectedProviders.push(...CORE_BUNDLE.providers);
  }
  if (includeMobile) {
    selectedControllers.push(...MOBILE_BUNDLE.controllers);
    selectedProviders.push(...MOBILE_BUNDLE.providers);
  }
  if (includeAlerts) {
    selectedControllers.push(...ALERTS_BUNDLE.controllers);
    selectedProviders.push(...ALERTS_BUNDLE.providers);
  }
  if (includeTopology) {
    selectedControllers.push(...TOPOLOGY_BUNDLE.controllers);
    selectedProviders.push(...TOPOLOGY_BUNDLE.providers);
  }
  if (includeRecordings) {
    selectedControllers.push(...RECORDINGS_BUNDLE.controllers);
    selectedProviders.push(...RECORDINGS_BUNDLE.providers);
  }
  if (includeWatchlist) {
    selectedControllers.push(...WATCHLIST_BUNDLE.controllers);
    selectedProviders.push(...WATCHLIST_BUNDLE.providers);
  }
  if (includeForensics) {
    selectedControllers.push(...FORENSICS_BUNDLE.controllers);
    selectedProviders.push(...FORENSICS_BUNDLE.providers);
  }
  if (includeReports) {
    selectedControllers.push(...REPORTS_BUNDLE.controllers);
    selectedProviders.push(...REPORTS_BUNDLE.providers);
  }
  if (includeAnalytics) {
    selectedControllers.push(...ANALYTICS_BUNDLE.controllers);
    selectedProviders.push(...ANALYTICS_BUNDLE.providers);
  }

  return {
    controllers: dedupe(selectedControllers),
    providers: dedupe(selectedProviders),
  };
}

const ROUTE_GROUPS = parseRouteGroups();
const ROUTE_BUNDLE = buildRouteBundle(ROUTE_GROUPS);

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: ROUTE_BUNDLE.controllers,
  providers: dedupe([
    ...ROUTE_BUNDLE.providers,
    LegalService,
    RedisLiveHdLeaseStore,
    RedisLiveSdTranscodeLeaseStore,
    {
      provide: AlertTypesGatewayContract,
      useExisting: AlertTypesService,
    },
    {
      provide: LIVE_HD_LEASE_STORE,
      useExisting: RedisLiveHdLeaseStore,
    },
    {
      provide: LIVE_SD_TRANSCODE_LEASE_STORE,
      useExisting: RedisLiveSdTranscodeLeaseStore,
    },
    PermissionsResolverService,
    MtlsCertificateStatusService,
    RevocationsResolverService,
    AppI18nService,
  ]),
  exports: [
    PermissionsResolverService,
    MtlsCertificateStatusService,
    RevocationsResolverService,
    LegalService,
    AppI18nService,
  ],
})
export class ApiDomainModule {}
