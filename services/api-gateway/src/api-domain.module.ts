import { RecordingExportsController } from './api/recordings/recording-exports.controller';
import { ForensicsEvidenceDisposalInternalController } from './api/forensics/forensics-evidence-disposal.internal.controller';
import { ForensicsEvidenceDisposalService } from './api/forensics/forensics-evidence-disposal.service';
import { HistoricalDeviceSessionsController } from './api/recordings/historical/historical-device-sessions.controller';
import { HistoricalDeviceSessionsService } from './api/recordings/historical/historical-device-sessions.service';
import { GatewayRecordingCatalogController } from './api/recordings/catalog/recording-catalog.controller';
import { GatewayRecordingCatalogService } from './api/recordings/catalog/recording-catalog.service';
import { HistoricalSessionsController } from './api/recordings/historical/historical-sessions.controller';
import { HistoricalSessionsService, HISTORICAL_GRANT_ISSUER } from './api/recordings/historical/historical-sessions.service';
import {PolicyCoverageObservationController,PolicyCoverageObservationGuard} from './api/live/policy-coverage-observation.controller';
import {PolicyCoverageObservationService} from './api/live/policy-coverage-observation.service';
import {ResponsePolicySourcesController} from './api/alerts/response-policy-sources.controller';
import {ResponsePolicyFollowUpController} from './api/alerts/response-policy-follow-up.controller';
import {ResponsePolicyFollowUpChoicesService} from './api/alerts/response-policy-follow-up.service';
import { ReportGenerationAuthorityInternalController } from './api/reports/report-generation-authority.internal.controller';
import { Module, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthController } from './api/health/health.controller';
import { AgentsController } from './api/agents/agents.controller';
import { AgentsService } from './api/agents/agents.service';
import { CamerasController } from './api/cameras/cameras.controller';
import { CamerasService } from './api/cameras/cameras.service';
import { AiHdClientAccessService } from './api/cameras/ai-hd-client-access.service';
import { RecordingsController } from './api/recordings/recordings.controller';
import { RecordingsService } from './api/recordings/recordings.service';
import { AlertsController } from './api/alerts/alerts.controller';
import { ResponsePolicyController } from './api/alerts/response-policy.controller';
import { MetaWebhookController } from './api/alerts/meta-webhook.controller';
import { AlertsService } from './api/alerts/alerts.service';
import { AlertTypesController } from './api/alert-types/alert-types.controller';
import { AlertTypesGatewayContract } from './api/alert-types/alert-types.service-contract';
import { AlertTypesService } from './services/alert-types.service';
import { HeartbeatsController } from './api/heartbeats/heartbeats.controller';
import { HeartbeatsService } from './api/heartbeats/heartbeats.service';
import { SitesController } from './api/sites/sites.controller';
import { SitesService } from './api/sites/sites.service';
import { LiveController } from './api/live/live.controller';
import { LiveControlClient } from './api/live/live-control.client';
import { ReportCameraHealthInternalController } from './api/internal/report-camera-health.controller';
import { LiveHdLeaseService } from './api/live/live-hd-lease.service';
import { LiveSdTranscodeLeaseService } from './api/live/live-sd-transcode-lease.service';
import { LiveService } from './api/live/live.service';
import { LiveStateController } from './api/live/live-state.controller';
import { ZonesController } from './api/zones/zones.controller';
import { ZonesService } from './api/zones/zones.service';
import { WatchlistController } from './api/watchlist/watchlist.controller';
import { WatchlistService } from './api/watchlist/watchlist.service';
import { ForensicsController } from './api/forensics/forensics.controller';
import { ForensicsReportSummaryInternalController } from './api/forensics/forensics-report-summary.internal.controller';
import { ForensicsService } from './api/forensics/forensics.service';
import { AiJobsController } from './api/ai-jobs/ai-jobs.controller';
import { AiJobsService } from './api/ai-jobs/ai-jobs.service';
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
import { CommandTowerCoreController } from './api/operations-ledger/command-tower-core.controller';
import { CommandTowerTopologyScope, commandTowerCoreAuthorityProvider } from './api/operations-ledger/command-tower-core-authority.provider';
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
import { DashboardStatsAuthorizer } from './ws/dashboard-stats-authorizer';
import { DashboardStatsSubscriptions } from './ws/dashboard-stats-subscriptions';
import { AnalyticsService } from './api/analytics/analytics.service';
import { WsTicketController } from './api/ws/ws-ticket.controller';
import { WsTicketService } from './api/ws/ws-ticket.service';
import { IamController } from './api/iam/iam.controller';
import { IamService } from './api/iam/iam.service';
import { LegalController } from './api/legal/legal.controller';
import { LegalService } from './api/legal/legal.service';
import { RevocationsResolverService } from './auth/revocations-resolver.service';
import { PermissionsResolverService } from './auth/permissions-resolver.service';
import { IamAuthorizationRevocationSubscriber } from './auth/iam-authorization-revocation-subscriber.service';
import { MtlsCertificateStatusService } from './auth/mtls-certificate-status.service';
import { DeviceMtlsGuard } from './auth/device-mtls.guard';
import { InternalOrServiceClientMediaIngestGuard } from './auth/internal-or-service-client-media-ingest.guard';
import { ServiceClientPrincipalGuard } from './auth/service-client-principal.guard';
import { DeviceController } from './api/device/device.controller';
import { DeviceService } from './api/device/device.service';
import { ServiceClientsController } from './api/service-clients/service-clients.controller';
import { ForensicsAiConfigController } from './api/service-clients/forensics-ai-config.controller';
import { ServiceClientsService } from './api/service-clients/service-clients.service';
import { RedisPublishersController } from './api/redis-publishers/redis-publishers.controller';
import { RedisPublishersService } from './api/redis-publishers/redis-publishers.service';
import { IntegrationsController } from './api/integrations/integrations.controller';
import { TopologySyncController } from './api/topology/topology-sync.controller';
import { TopologySyncService } from './api/topology/topology-sync.service';
import { SupervisionConfigurationController } from './api/topology/supervision-configuration.controller';
import { SupervisionConfigurationService } from './api/topology/supervision-configuration.service';
import { PolicyLocationGatewayController } from './api/topology/policy-location.controller';
import { PolicyLocationGatewayService } from './api/topology/policy-location.service';
import { CameraCalibrationsController } from './api/topology/camera-calibrations.controller';
import { CameraCalibrationsService } from './api/topology/camera-calibrations.service';
import { CameraCalibrationFramesController } from './api/topology/camera-calibration-frames.controller';
import { CameraCalibrationFramesService } from './api/topology/camera-calibration-frames.service';
import { CameraCalibrationReadinessController } from './api/topology/camera-calibration-readiness.controller';
import { CameraCalibrationReadinessService } from './api/topology/camera-calibration-readiness.service';
import { AiRuleCriteriaController } from './api/topology/ai-rule-criteria.controller';
import { AiRuleCriteriaService } from './api/topology/ai-rule-criteria.service';
import { DrawingRevisionsController } from './api/topology/drawing-revisions.controller';
import { DrawingRevisionsService } from './api/topology/drawing-revisions.service';
import { AiRuleMeasurementsController } from './api/topology/ai-rule-measurements.controller';
import { AiRuleMeasurementsService } from './api/topology/ai-rule-measurements.service';
import { MeasurementWorkGatewayClient } from './api/topology/measurement-work-gateway.client';
import { AiSyncController } from './api/topology/ai-sync.controller';
import { AiSyncService } from './api/topology/ai-sync.service';
import { InternalAuditController } from './api/internal/audit.controller';
import { InternalIamBootstrapController } from './api/internal/iam-bootstrap.controller';
import { LiveTranscoderInternalController } from './api/internal/live-transcoder.controller';
import { LivePreviewInternalController } from './api/internal/live-preview.controller';
import { AiSessionInternalController } from './api/internal/ai-session.controller';
import { InternalMediaProofController } from './api/internal/media-proof.controller';
import { RtspAuthInternalController } from './api/internal/rtsp-auth.controller';
import { RtspAuthService } from './services/rtsp-auth.service';
import { AppI18nService } from './i18n/app-i18n.service';
import { StorageService } from './services/storage.service';
import { MobileReadController } from './api/mobile/mobile-read.controller';
import { MobileMediaController } from './api/mobile/mobile-media.controller';
import { MobileReadService } from './api/mobile/mobile-read.service';
import { MobileExperienceClient } from './api/mobile/mobile-experience.client';
import { MobileRecordingExportProxyService } from './api/mobile/mobile-recording-export-proxy.service';
import { MobileAuthController } from './api/mobile/mobile-auth.controller';
import { MobileAuthService } from './api/mobile/mobile-auth.service';
import { MobileAvailabilityGuard } from './api/mobile/mobile-availability.guard';
import { MobileLiveController } from './api/mobile/mobile-live.controller';
import { MOBILE_LIVE_PREVIEW_TICKET_ISSUER } from './api/mobile/mobile-live-preview-ticket.contract';
import { MobileLiveService } from './api/mobile/mobile-live.service';
import { PlatformOperatorsController } from './api/platform/platform-operators.controller';
import { PlatformOperatorsService } from './api/platform/platform-operators.service';
import { PlatformTenantsController } from './api/platform/platform-tenants.controller';
import { PlatformTenantsService } from './api/platform/platform-tenants.service';
import { JwtAssertionVerifierService } from './security/jwt-assertion-verifier.service';

type RouteGroup =
  | 'core'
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
    PolicyCoverageObservationController,
    DashboardController,
    CommandTowerCoreController,
    LegalController,
    WsTicketController,
    InternalAuditController,
    LiveTranscoderInternalController,
    LivePreviewInternalController,
    ReportCameraHealthInternalController,
    AiSessionInternalController,
    InternalMediaProofController,
    ForensicsEvidenceDisposalInternalController,
    RtspAuthInternalController,
    RecordingExportsController,
    MobileReadController,
    HistoricalSessionsController,
    MobileMediaController,
    MobileAuthController,
    MobileLiveController,
    // Core, not a domain group: `core` is the one group every cell's
    // api-gateway-core always carries (see veyviz-hub.apiGatewayCoreRouteGroups),
    // and the operator console must not depend on which capabilities a cell
    // happens to license.
    PlatformTenantsController,
    PlatformOperatorsController,
  ],
  providers: [
    ForensicsEvidenceDisposalService,
    DashboardService,
    RealtimeWsService,
    DashboardStatsAuthorizer,
    PolicyCoverageObservationService,
    PolicyCoverageObservationGuard,
    DashboardStatsSubscriptions,
    WsTicketService,
    LiveService,
    LiveControlClient,
    LiveHdLeaseService,
    LiveSdTranscodeLeaseService,
    RtspAuthService,
    CamerasService,
    RecordingsService,
    HistoricalSessionsService,
    MobileReadService,
    MobileExperienceClient,
    MobileRecordingExportProxyService,
    MobileAuthService,
    MobileAvailabilityGuard,
    MobileLiveService,
    PlatformTenantsService,
    PlatformOperatorsService,
    MediaService,
    StorageService,
    JwtAssertionVerifierService,
    IamService,
  ],
};

const ALERTS_BUNDLE: RouteBundle = {
  controllers: [
    MetaWebhookController,
    ResponsePolicyController,
    ResponsePolicySourcesController,
    ResponsePolicyFollowUpController,
    AlertsController,
    AlertTypesController,
    MediaController,
    HeartbeatsController,
  ],
  providers: [
    AlertsService,
    ResponsePolicyFollowUpChoicesService,
    OperationsLedgerApiService,
    OperationsLedgerObjectAuth,
    IamService,
    AlertTypesService,
    // pack-14 §2.1: deleting an alert type an active drawing rule stands on is a 409, and only
    // Topology knows the rules. Registered here as well as in the topology bundle so an
    // alerts-only gateway still refuses that delete rather than failing to construct its own
    // controller. `dedupe` in `buildRouteBundle` makes the double registration a no-op when both
    // bundles are on, which is every deployed shape today.
    DrawingRevisionsService,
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
    SupervisionConfigurationController,
    PolicyLocationGatewayController,
    CameraCalibrationsController,
    CameraCalibrationFramesController,
    CameraCalibrationReadinessController,
    AiRuleCriteriaController,
    DrawingRevisionsController,
    AiRuleMeasurementsController,
    AiSyncController,
  ],
  providers: [
    AgentsService,
    HeartbeatsService,
    CamerasService,
    AiHdClientAccessService,
    LiveService,
    LiveControlClient,
    LiveHdLeaseService,
    LiveSdTranscodeLeaseService,
    LiveStateService,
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
    SupervisionConfigurationService,
    PolicyLocationGatewayService,
    CameraCalibrationsService,
    CameraCalibrationFramesService,
    CameraCalibrationReadinessService,
    AiRuleCriteriaService,
    DrawingRevisionsService,
    // Its dependency: a drawing rule mapped to an alert type may not activate until the type has
    // been resolved from its owner (pack-14 §2.1).
    AlertTypesService,
    AiRuleMeasurementsService,
    MeasurementWorkGatewayClient,
    AiSyncService,
    RtspAuthService,
  ],
};

const RECORDINGS_BUNDLE: RouteBundle = {
  controllers: [RecordingsController, RecordingExportsController, GatewayRecordingCatalogController, HistoricalSessionsController, HistoricalDeviceSessionsController, MediaController],
  providers: [RecordingsService, MobileRecordingExportProxyService, GatewayRecordingCatalogService, HistoricalSessionsService, HistoricalDeviceSessionsService, MediaService, StorageService, RtspAuthService],
};

const WATCHLIST_BUNDLE: RouteBundle = {
  controllers: [WatchlistController],
  providers: [WatchlistService, AlertTypesService],
};

const FORENSICS_BUNDLE: RouteBundle = {
  controllers: [
    MediaController,
    ForensicsController,
    ForensicsReportSummaryInternalController,
    AiJobsController,
    ForensicsAiConfigController,
  ],
  providers: [
    ForensicsService,
    MediaService,
    StorageService,
    ServiceClientsService,
    AiJobsService,
    ForensicsClientPrincipalGuard,
    RealtimeWsService,
  ],
};

const REPORTS_BUNDLE: RouteBundle = {
  controllers: [ReportsController, ReportGenerationAuthorityInternalController],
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
      'API_GATEWAY_ROUTE_GROUPS is required. Use one of: core, alerts, recordings, watchlist, forensics, reports, topology, analytics, all.',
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
      'API_GATEWAY_ROUTE_GROUPS must include at least one valid group: core, alerts, recordings, watchlist, forensics, reports, topology, analytics, all.',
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

export function buildMobileLivePreviewTicketProviders(
  groups: readonly string[],
) {
  return groups.includes('core')
    ? [
        {
          provide: MOBILE_LIVE_PREVIEW_TICKET_ISSUER,
          useExisting: WsTicketService,
        },
      ]
    : [];
}

export function buildHistoricalGrantIssuerProviders(groups: readonly string[]) {
  return groups.some(group => group === 'core' || group === 'recordings')
    ? [{ provide: HISTORICAL_GRANT_ISSUER, useExisting: RtspAuthService }]
    : [];
}

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: ROUTE_BUNDLE.controllers,
  providers: dedupe([
    ...ROUTE_BUNDLE.providers,
    LegalService,
    {
      provide: AlertTypesGatewayContract,
      useExisting: AlertTypesService,
    },
    ...buildMobileLivePreviewTicketProviders(ROUTE_GROUPS),
    ...buildHistoricalGrantIssuerProviders(ROUTE_GROUPS),
    ...(ROUTE_GROUPS.includes('core') ? [CommandTowerTopologyScope, commandTowerCoreAuthorityProvider] : []),
    PermissionsResolverService,
    IamAuthorizationRevocationSubscriber,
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
