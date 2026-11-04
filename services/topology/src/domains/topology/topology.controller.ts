import { DRAWING_PRESENTATION_LIST } from '@veyviz/shared/dist/domain/drawing-presentation';
import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TopologyDomainService } from './topology.service';

type TopologyPayload<K extends keyof TopologyDomainService> = TopologyDomainService[K] extends (
  payload: infer P,
) => unknown
  ? P
  : never;
type TopologySyncSnapshotPayload = Parameters<TopologyDomainService['topologySyncSnapshot']>[0];
type TopologySyncChangesPayload = Parameters<TopologyDomainService['topologySyncChanges']>[0];
type AgentsListPayload = Parameters<TopologyDomainService['agentsList']>[0];
type CamerasListPayload = Parameters<TopologyDomainService['camerasList']>[0];
type CamerasRegistryPayload = Parameters<TopologyDomainService['camerasRegistry']>[0];
type SitesListPayload = Parameters<TopologyDomainService['sitesList']>[0];
type ZonesListPayload = Parameters<TopologyDomainService['zonesList']>[0];
type FeaturesListPayload = Parameters<TopologyDomainService['featuresList']>[0];
type FeaturesCreatePayload = Parameters<TopologyDomainService['featuresCreate']>[0];
type FeaturesDeletePayload = Parameters<TopologyDomainService['featuresDelete']>[0];
type PolygonsListPayload = Parameters<TopologyDomainService['polygonsList']>[0];
type PolygonsReplacePayload = Parameters<TopologyDomainService['polygonsReplace']>[0];
type PolygonsUpsertPayload = Parameters<TopologyDomainService['polygonsUpsert']>[0];
type PolygonsDeletePayload = Parameters<TopologyDomainService['polygonsDelete']>[0];
type CameraCalibrationGetPayload = Parameters<TopologyDomainService['cameraCalibrationGet']>[0];
type CameraCalibrationSaveDraftPayload = Parameters<
  TopologyDomainService['cameraCalibrationSaveDraft']
>[0];
type CameraCalibrationPublishPayload = Parameters<
  TopologyDomainService['cameraCalibrationPublish']
>[0];
type CameraCalibrationDeletePayload = Parameters<
  TopologyDomainService['cameraCalibrationDelete']
>[0];
type CameraCalibrationFrameCreatePayload = Parameters<
  TopologyDomainService['cameraCalibrationFrameCreate']
>[0];
type CameraCalibrationFrameGetPayload = Parameters<
  TopologyDomainService['cameraCalibrationFrameGet']
>[0];
type CameraCalibrationFrameImagePayload = Parameters<
  TopologyDomainService['cameraCalibrationFrameImage']
>[0];
type CameraCalibrationReadinessIngestPayload = Parameters<
  TopologyDomainService['cameraCalibrationReadinessIngest']
>[0];
type CameraCalibrationReadinessGetPayload = Parameters<
  TopologyDomainService['cameraCalibrationReadinessGet']
>[0];
type AiRuleCriteriaListPayload = Parameters<TopologyDomainService['aiRuleCriteriaList']>[0];
type AiRuleCriteriaActivatePayload = Parameters<TopologyDomainService['aiRuleCriteriaActivate']>[0];
type AiRuleCriteriaActiveForCalibrationPayload = Parameters<
  TopologyDomainService['aiRuleCriteriaActiveForCalibration']
>[0];
type AiRuleMeasurementsValidatePayload = Parameters<
  TopologyDomainService['aiRuleMeasurementsValidate']
>[0];
type DrawingRevisionPayload = Parameters<TopologyDomainService['drawingRuleActivate']>[0];
type TenantPurgePayload = Parameters<TopologyDomainService['tenantPurge']>[0];
@Controller()
export class TopologyDomainController {
  constructor(private readonly topologyService: TopologyDomainService) {}

  @MessagePattern({ cmd: 'agents.list' })
  agentsList(@Payload() payload: AgentsListPayload) {
    return this.topologyService.agentsList(payload);
  }

  @MessagePattern({ cmd: 'agents.create' })
  agentsCreate(@Payload() payload: TopologyPayload<'agentsCreate'>) {
    return this.topologyService.agentsCreate(payload);
  }

  @MessagePattern({ cmd: 'agents.delete' })
  agentsDelete(@Payload() payload: TopologyPayload<'agentsDelete'>) {
    return this.topologyService.agentsDelete(payload);
  }

  @MessagePattern({ cmd: 'agents.reference.touch' })
  agentsReferenceTouch(@Payload() payload: TopologyPayload<'agentsReferenceTouch'>) {
    return this.topologyService.agentsReferenceTouch(payload);
  }

  @MessagePattern({ cmd: 'cameras.list' })
  camerasList(@Payload() payload: CamerasListPayload) {
    return this.topologyService.camerasList(payload);
  }

  @MessagePattern({ cmd: 'cameras.registry' })
  camerasRegistry(@Payload() payload: CamerasRegistryPayload) {
    return this.topologyService.camerasRegistry(payload);
  }

  @MessagePattern({ cmd: 'cameras.upsert' })
  camerasUpsert(@Payload() payload: TopologyPayload<'camerasUpsert'>) {
    return this.topologyService.camerasUpsert(payload);
  }

  @MessagePattern({ cmd: 'cameras.delete' })
  camerasDelete(@Payload() payload: TopologyPayload<'camerasDelete'>) {
    return this.topologyService.camerasDelete(payload);
  }

  @MessagePattern({ cmd: 'topology.floors.read.v1' })
  floorIdentityRead(@Payload() payload: TopologyPayload<'floorIdentityRead'>) {
    return this.topologyService.floorIdentityRead(payload);
  }

  @MessagePattern({ cmd: 'topology.floors.create.v1' })
  floorIdentityCreate(@Payload() payload: TopologyPayload<'floorIdentityCreate'>) {
    return this.topologyService.floorIdentityCreate(payload);
  }

  @MessagePattern({ cmd: 'sites.list' })
  sitesList(@Payload() payload: SitesListPayload) {
    return this.topologyService.sitesList(payload);
  }

  @MessagePattern({ cmd: 'sites.upsert' })
  sitesUpsert(@Payload() payload: TopologyPayload<'sitesUpsert'>) {
    return this.topologyService.sitesUpsert(payload);
  }

  @MessagePattern({ cmd: 'sites.delete' })
  sitesDelete(@Payload() payload: TopologyPayload<'sitesDelete'>) {
    return this.topologyService.sitesDelete(payload);
  }

  @MessagePattern({ cmd: 'zones.list' })
  zonesList(@Payload() payload: ZonesListPayload) {
    return this.topologyService.zonesList(payload);
  }

  @MessagePattern({ cmd: 'zones.upsert' })
  zonesUpsert(@Payload() payload: TopologyPayload<'zonesUpsert'>) {
    return this.topologyService.zonesUpsert(payload);
  }

  @MessagePattern({ cmd: 'zones.delete' })
  zonesDelete(@Payload() payload: TopologyPayload<'zonesDelete'>) {
    return this.topologyService.zonesDelete(payload);
  }

  @MessagePattern({ cmd: 'topology.sync.snapshot' })
  topologySyncSnapshot(@Payload() payload: TopologySyncSnapshotPayload) {
    return this.topologyService.topologySyncSnapshot(payload);
  }

  @MessagePattern({ cmd: 'topology.sync.changes' })
  topologySyncChanges(@Payload() payload: TopologySyncChangesPayload) {
    return this.topologyService.topologySyncChanges(payload);
  }

  @MessagePattern({ cmd: 'polygons.list' })
  polygonsList(@Payload() payload: PolygonsListPayload) {
    return this.topologyService.polygonsList(payload);
  }

  @MessagePattern({ cmd: 'polygons.replace' })
  polygonsReplace(@Payload() payload: PolygonsReplacePayload) {
    return this.topologyService.polygonsReplace(payload);
  }

  @MessagePattern({ cmd: 'polygons.upsert' })
  polygonsUpsert(@Payload() payload: PolygonsUpsertPayload) {
    return this.topologyService.polygonsUpsert(payload);
  }

  @MessagePattern({ cmd: 'polygons.delete' })
  polygonsDelete(@Payload() payload: PolygonsDeletePayload) {
    return this.topologyService.polygonsDelete(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration.get' })
  cameraCalibrationGet(@Payload() payload: CameraCalibrationGetPayload) {
    return this.topologyService.cameraCalibrationGet(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration.draft.save' })
  cameraCalibrationSaveDraft(@Payload() payload: CameraCalibrationSaveDraftPayload) {
    return this.topologyService.cameraCalibrationSaveDraft(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration.publish' })
  cameraCalibrationPublish(@Payload() payload: CameraCalibrationPublishPayload) {
    return this.topologyService.cameraCalibrationPublish(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration.delete' })
  cameraCalibrationDelete(@Payload() payload: CameraCalibrationDeletePayload) {
    return this.topologyService.cameraCalibrationDelete(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration-frame.create' })
  cameraCalibrationFrameCreate(@Payload() payload: CameraCalibrationFrameCreatePayload) {
    return this.topologyService.cameraCalibrationFrameCreate(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration-frame.get' })
  cameraCalibrationFrameGet(@Payload() payload: CameraCalibrationFrameGetPayload) {
    return this.topologyService.cameraCalibrationFrameGet(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration-frame.image' })
  cameraCalibrationFrameImage(@Payload() payload: CameraCalibrationFrameImagePayload) {
    return this.topologyService.cameraCalibrationFrameImage(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration-readiness.ingest' })
  cameraCalibrationReadinessIngest(@Payload() payload: CameraCalibrationReadinessIngestPayload) {
    return this.topologyService.cameraCalibrationReadinessIngest(payload);
  }

  @MessagePattern({ cmd: 'camera-calibration-readiness.get' })
  cameraCalibrationReadinessGet(@Payload() payload: CameraCalibrationReadinessGetPayload) {
    return this.topologyService.cameraCalibrationReadinessGet(payload);
  }

  @MessagePattern({ cmd: 'ai-rule-criteria.list' })
  aiRuleCriteriaList(@Payload() payload: AiRuleCriteriaListPayload) {
    return this.topologyService.aiRuleCriteriaList(payload);
  }

  @MessagePattern({ cmd: 'ai-rule-criteria.activate' })
  aiRuleCriteriaActivate(@Payload() payload: AiRuleCriteriaActivatePayload) {
    return this.topologyService.aiRuleCriteriaActivate(payload);
  }

  @MessagePattern({ cmd: 'ai-rule-criteria.active-for-calibration' })
  aiRuleCriteriaActiveForCalibration(
    @Payload() payload: AiRuleCriteriaActiveForCalibrationPayload,
  ) {
    return this.topologyService.aiRuleCriteriaActiveForCalibration(payload);
  }

  @MessagePattern({ cmd: 'ai-rule-measurements.validate' })
  aiRuleMeasurementsValidate(@Payload() payload: AiRuleMeasurementsValidatePayload) {
    return this.topologyService.aiRuleMeasurementsValidate(payload);
  }

  // pack-14 Phase B. One payload type across all eleven: the domain service takes the same
  // envelope for every one of them, and a per-command alias here would only restate that.

  @MessagePattern({ cmd: 'drawing-geometry.list' })
  drawingGeometryList(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingGeometryList(payload);
  }

  @MessagePattern({ cmd: 'drawing-geometry.activate' })
  drawingGeometryActivate(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingGeometryActivate(payload);
  }

  @MessagePattern({ cmd: 'measurement-binding.list' })
  measurementBindingList(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.measurementBindingList(payload);
  }

  @MessagePattern({ cmd: 'measurement-binding.activate' })
  measurementBindingActivate(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.measurementBindingActivate(payload);
  }

  @MessagePattern({ cmd: 'measurement-binding.deactivate' })
  measurementBindingDeactivate(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.measurementBindingDeactivate(payload);
  }

  @MessagePattern({ cmd: DRAWING_PRESENTATION_LIST })
  drawingPresentationList(@Payload() payload: TopologyPayload<'drawingPresentationList'>) {
    return this.topologyService.drawingPresentationList(payload);
  }

  @MessagePattern({ cmd: 'drawing-rule.list' })
  drawingRuleList(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingRuleList(payload);
  }

  @MessagePattern({ cmd: 'drawing-rule.revisions' })
  drawingRuleRevisionList(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingRuleRevisionList(payload);
  }

  @MessagePattern({ cmd: 'drawing-rule.activate' })
  drawingRuleActivate(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingRuleActivate(payload);
  }

  @MessagePattern({ cmd: 'drawing-rule.deactivate' })
  drawingRuleDeactivate(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingRuleDeactivate(payload);
  }

  @MessagePattern({ cmd: 'drawing-rule.delete' })
  drawingRuleDelete(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingRuleDelete(payload);
  }

  @MessagePattern({ cmd: 'drawing-rule.alert-type-references' })
  drawingRuleAlertTypeReferences(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.drawingRuleAlertTypeReferences(payload);
  }

  @MessagePattern({ cmd: 'taxonomy.mutation.reserve' })
  taxonomyMutationReserve(@Payload() payload: TopologyPayload<'taxonomyMutationReserve'>) {
    return this.topologyService.taxonomyMutationReserve(payload);
  }

  @MessagePattern({ cmd: 'taxonomy.mutation.finish' })
  taxonomyMutationFinish(@Payload() payload: TopologyPayload<'taxonomyMutationFinish'>) {
    return this.topologyService.taxonomyMutationFinish(payload);
  }

  @MessagePattern({ cmd: 'measurement-config-projection.read' })
  measurementConfigProjectionRead(@Payload() payload: DrawingRevisionPayload) {
    return this.topologyService.measurementConfigProjectionRead(payload);
  }

  @MessagePattern({ cmd: 'features.list' })
  featuresList(@Payload() payload: FeaturesListPayload) {
    return this.topologyService.featuresList(payload);
  }

  @MessagePattern({ cmd: 'features.create' })
  featuresCreate(@Payload() payload: FeaturesCreatePayload) {
    return this.topologyService.featuresCreate(payload);
  }

  @MessagePattern({ cmd: 'features.delete' })
  featuresDelete(@Payload() payload: FeaturesDeletePayload) {
    return this.topologyService.featuresDelete(payload);
  }

  @MessagePattern({ cmd: 'cameras.live-reference.resolve' })
  cameraLiveReferenceResolve(@Payload() payload: TopologyPayload<'cameraLiveReferenceResolve'>) {
    return this.topologyService.cameraLiveReferenceResolve(payload);
  }

  @MessagePattern({ cmd: 'topology.iam-camera-references.list' })
  topologyIamCameraReferencesList(
    @Payload() payload: TopologyPayload<'topologyIamCameraReferencesList'>,
  ) {
    return this.topologyService.topologyIamCameraReferencesList(payload);
  }

  @MessagePattern({ cmd: 'device-identity.references.validate' })
  deviceIdentityReferencesValidate(
    @Payload() payload: TopologyPayload<'deviceIdentityReferencesValidate'>,
  ) {
    return this.topologyService.deviceIdentityReferencesValidate(payload);
  }

  @MessagePattern({ cmd: 'runtime-config.acl.device-identity-projection' })
  runtimeConfigAclDeviceIdentityProjection(
    @Payload() payload: TopologyPayload<'runtimeConfigAclDeviceIdentityProjection'>,
  ) {
    return this.topologyService.runtimeConfigAclDeviceIdentityProjection(payload);
  }

  @MessagePattern({ cmd: 'topology.tenant.purge' })
  tenantPurge(@Payload() payload: TenantPurgePayload) {
    return this.topologyService.tenantPurge(payload);
  }
}
