import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { TopologyDomainController } from '../domains/topology/topology.controller';
import { TopologyDomainService } from '../domains/topology/topology.service';
import { AgentsService } from '../services/agents.service';
import { CamerasService } from '../services/cameras.service';
import { SitesService } from '../services/sites.service';
import { ZonesService } from '../services/zones.service';
import { PolygonsService } from '../services/polygons.service';
import { CameraCalibrationsService } from '../services/camera-calibrations.service';
import { CameraCalibrationFramesService } from '../services/camera-calibration-frames.service';
import { CameraCalibrationReadinessService } from '../services/camera-calibration-readiness.service';
import { AiRuleCriteriaService } from '../services/ai-rule-criteria.service';
import { FeaturesService } from '../services/features.service';
import { DashboardService } from '../services/dashboard.service';
import { LiveStateService } from '../services/live-state.service';
import { OccupancyService } from '../services/occupancy.service';
import { RealtimeWsService } from '../ws/realtime-ws.service';
import { AiCameraRegistryService } from '../services/ai-camera-registry.service';
import { IamService } from '../services/iam.service';
import { SessionRevocationsService } from '../services/session-revocations.service';
import { TopologySyncService } from '../services/topology-sync.service';
import { TopologySyncOutboxService } from '../services/topology-sync-outbox.service';
import { RedisPublisherAccessDomainController } from '../domains/topology/redis-publisher-access.controller';
import { RedisPublisherAccessService } from '../services/redis-publisher-access.service';
import { DayOneTopologyBootstrapService } from '../services/day-one-topology-bootstrap';
import { TopologyHealthController } from '../health/topology-health.controller';
import { DeviceIdentityBoundaryModule } from './device-identity-boundary.module';
import { LegalBoundaryModule } from './legal-boundary.module';
import { PolicyAuditBoundaryModule } from './policy-audit-boundary.module';
import { RuntimeConfigBoundaryModule } from './runtime-config-boundary.module';
import { MobileSessionsService } from '../services/mobile-sessions.service';

@Module({
  imports: [
    ...DOMAIN_BASE_IMPORTS,
    LegalBoundaryModule,
    PolicyAuditBoundaryModule,
    DeviceIdentityBoundaryModule,
    RuntimeConfigBoundaryModule,
  ],
  controllers: [
    TopologyDomainController,
    RedisPublisherAccessDomainController,
    TopologyHealthController,
  ],
  providers: [
    AgentsService,
    CamerasService,
    SitesService,
    ZonesService,
    PolygonsService,
    CameraCalibrationsService,
    CameraCalibrationFramesService,
    CameraCalibrationReadinessService,
    AiRuleCriteriaService,
    FeaturesService,
    DashboardService,
    LiveStateService,
    OccupancyService,
    RealtimeWsService,
    AiCameraRegistryService,
    IamService,
    SessionRevocationsService,
    TopologySyncService,
    TopologySyncOutboxService,
    RedisPublisherAccessService,
    MobileSessionsService,
    DayOneTopologyBootstrapService,
    TopologyDomainService,
  ],
})
export class TopologyModule {}
