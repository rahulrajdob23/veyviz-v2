import { MongooseModule } from '@nestjs/mongoose';
import { SupervisionConfigurationHead, SupervisionConfigurationHeadSchema, SupervisionConfigurationRevision, SupervisionConfigurationRevisionSchema } from '../models/supervision-configuration.model';
import { SupervisionConfigurationService } from '../services/supervision-configuration.service';
import { SupervisionConfigurationController } from '../domains/topology/supervision-configuration.controller';
import { Module } from '@nestjs/common';
import { PolicyLocationModule } from './policy-location.module';
import { TaxonomyFenceService } from '../services/taxonomy-fence.service';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { TopologyDomainController } from '../domains/topology/topology.controller';
import { AiSyncReportController } from '../domains/topology/ai-sync-report.controller';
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
import { DrawingRevisionsService } from '../services/drawing-revisions.service';
import { MeasurementConfigDeliveryService } from '../services/measurement-config-delivery.service';
import { TenantPurgeService } from '../services/tenant-purge.service';
import { FeaturesService } from '../services/features.service';
import { AiCameraRegistryService } from '../services/ai-camera-registry.service';
import { IamAuthorizationClient } from '../services/iam-authorization.client';
import { TopologySyncService } from '../services/topology-sync.service';
import { TopologySyncOutboxService } from '../services/topology-sync-outbox.service';
import { DayOneTopologyBootstrapService } from '../services/day-one-topology-bootstrap';
import { TopologyHealthController } from '../health/topology-health.controller';
import { PolicyAuditBoundaryModule } from './policy-audit-boundary.module';
import { RuntimeConfigBoundaryModule } from './runtime-config-boundary.module';
import { TopologyReferenceValidationService } from '../services/topology-reference-validation.service';
import { AiSyncReportService } from '../services/ai-sync-report.service';
import { SiteOperatorFactConfigurationModule } from './site-operator-fact-configuration.module';
import { SiteOperatorFactConfigurationController } from '../domains/topology/site-operator-fact-configuration.controller';

@Module({
  imports: [
    ...DOMAIN_BASE_IMPORTS,
    MongooseModule.forFeature([{ name: SupervisionConfigurationHead.name, schema: SupervisionConfigurationHeadSchema }, { name: SupervisionConfigurationRevision.name, schema: SupervisionConfigurationRevisionSchema }]),
    PolicyAuditBoundaryModule,
    RuntimeConfigBoundaryModule,
    SiteOperatorFactConfigurationModule,
    PolicyLocationModule,
  ],
  controllers: [
    TopologyDomainController,
    SupervisionConfigurationController,
    AiSyncReportController,
    SiteOperatorFactConfigurationController,
    TopologyHealthController,
  ],
  providers: [
    TaxonomyFenceService,
    SupervisionConfigurationService,
    AgentsService,
    CamerasService,
    SitesService,
    ZonesService,
    PolygonsService,
    CameraCalibrationsService,
    CameraCalibrationFramesService,
    CameraCalibrationReadinessService,
    AiRuleCriteriaService,
    DrawingRevisionsService,
    MeasurementConfigDeliveryService,
    TenantPurgeService,
    FeaturesService,
    AiCameraRegistryService,
    IamAuthorizationClient,
    TopologySyncService,
    TopologySyncOutboxService,
    DayOneTopologyBootstrapService,
    TopologyReferenceValidationService,
    AiSyncReportService,
    TopologyDomainService,
  ],
})
export class TopologyModule {}
