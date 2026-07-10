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
type DashboardSnapshotPayload = Parameters<TopologyDomainService['dashboardSnapshot']>[0];
type DashboardHistoryPayload = Parameters<TopologyDomainService['dashboardHistory']>[0];
type DashboardEventsPayload = Parameters<TopologyDomainService['dashboardEvents']>[0];
type LiveCamerasPayload = Parameters<TopologyDomainService['liveCameras']>[0];
type AgentsListPayload = Parameters<TopologyDomainService['agentsList']>[0];
type AgentsHealthPayload = Parameters<TopologyDomainService['agentsHealth']>[0];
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
type LegalDocumentsCurrentPayload = Parameters<TopologyDomainService['legalDocumentsCurrent']>[0];
type LegalAcceptanceStatusPayload = Parameters<TopologyDomainService['legalAcceptanceStatus']>[0];
type LegalAcceptanceAcceptPayload = Parameters<TopologyDomainService['legalAcceptanceAccept']>[0];
type LegalAcceptanceAuditListPayload = Parameters<
  TopologyDomainService['legalAcceptanceAuditList']
>[0];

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

  @MessagePattern({ cmd: 'agents.health' })
  agentsHealth(@Payload() payload: AgentsHealthPayload) {
    return this.topologyService.agentsHealth(payload);
  }

  @MessagePattern({ cmd: 'agents.heartbeats.ingest' })
  agentsHeartbeatIngest(@Payload() payload: TopologyPayload<'agentsHeartbeatIngest'>) {
    return this.topologyService.agentsHeartbeatIngest(payload);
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

  @MessagePattern({ cmd: 'cameras.stream-policy.set' })
  camerasStreamPolicySet(@Payload() payload: TopologyPayload<'camerasStreamPolicySet'>) {
    return this.topologyService.camerasStreamPolicySet(payload);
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

  @MessagePattern({ cmd: 'service-client.registry.list' })
  serviceClientRegistryList(@Payload() payload: TopologyPayload<'serviceClientRegistryList'>) {
    return this.topologyService.serviceClientRegistryList(payload);
  }

  @MessagePattern({ cmd: 'service-client.registry.get' })
  serviceClientRegistryGet(@Payload() payload: TopologyPayload<'serviceClientRegistryGet'>) {
    return this.topologyService.serviceClientRegistryGet(payload);
  }

  @MessagePattern({ cmd: 'service-client.registry.create' })
  serviceClientRegistryCreate(@Payload() payload: TopologyPayload<'serviceClientRegistryCreate'>) {
    return this.topologyService.serviceClientRegistryCreate(payload);
  }

  @MessagePattern({ cmd: 'service-client.registry.update' })
  serviceClientRegistryUpdate(@Payload() payload: TopologyPayload<'serviceClientRegistryUpdate'>) {
    return this.topologyService.serviceClientRegistryUpdate(payload);
  }

  @MessagePattern({ cmd: 'service-client.certificates.list' })
  serviceClientCertificatesList(
    @Payload() payload: TopologyPayload<'serviceClientCertificatesList'>,
  ) {
    return this.topologyService.serviceClientCertificatesList(payload);
  }

  @MessagePattern({ cmd: 'service-client.certificate.revoke-active' })
  serviceClientCertificateRevokeActive(
    @Payload() payload: TopologyPayload<'serviceClientCertificateRevokeActive'>,
  ) {
    return this.topologyService.serviceClientCertificateRevokeActive(payload);
  }

  @MessagePattern({ cmd: 'topology.sync.snapshot' })
  topologySyncSnapshot(@Payload() payload: TopologySyncSnapshotPayload) {
    return this.topologyService.topologySyncSnapshot(payload);
  }

  @MessagePattern({ cmd: 'topology.sync.changes' })
  topologySyncChanges(@Payload() payload: TopologySyncChangesPayload) {
    return this.topologyService.topologySyncChanges(payload);
  }

  @MessagePattern({ cmd: 'integration.subscription.get' })
  integrationSubscriptionGet(@Payload() payload: TopologyPayload<'integrationSubscriptionGet'>) {
    return this.topologyService.integrationSubscriptionGet(payload);
  }

  @MessagePattern({ cmd: 'integration.subscription.active' })
  integrationSubscriptionActive(
    @Payload() payload: TopologyPayload<'integrationSubscriptionActive'>,
  ) {
    return this.topologyService.integrationSubscriptionActive(payload);
  }

  @MessagePattern({ cmd: 'integration.subscription.upsert' })
  integrationSubscriptionUpsert(
    @Payload() payload: TopologyPayload<'integrationSubscriptionUpsert'>,
  ) {
    return this.topologyService.integrationSubscriptionUpsert(payload);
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

  @MessagePattern({ cmd: 'dashboard.snapshot' })
  dashboardSnapshot(@Payload() payload: DashboardSnapshotPayload) {
    return this.topologyService.dashboardSnapshot(payload);
  }

  @MessagePattern({ cmd: 'dashboard.history' })
  dashboardHistory(@Payload() payload: DashboardHistoryPayload) {
    return this.topologyService.dashboardHistory(payload);
  }

  @MessagePattern({ cmd: 'dashboard.events' })
  dashboardEvents(@Payload() payload: DashboardEventsPayload) {
    return this.topologyService.dashboardEvents(payload);
  }

  @MessagePattern({ cmd: 'live.cameras' })
  liveCameras(@Payload() payload: LiveCamerasPayload) {
    return this.topologyService.liveCameras(payload);
  }

  @MessagePattern({ cmd: 'live.hd' })
  liveHd(@Payload() payload: TopologyPayload<'liveHd'>) {
    return this.topologyService.liveHd(payload);
  }

  @MessagePattern({ cmd: 'live_state.upsert' })
  liveStateUpsert(@Payload() payload: TopologyPayload<'liveStateUpsert'>) {
    return this.topologyService.liveStateUpsert(payload);
  }

  @MessagePattern({ cmd: 'iam.permissions.list' })
  iamPermissionsList(@Payload() payload: TopologyPayload<'iamPermissionsList'>) {
    return this.topologyService.iamPermissionsList(payload);
  }

  @MessagePattern({ cmd: 'iam.permissions.upsert' })
  iamPermissionsUpsert(@Payload() payload: TopologyPayload<'iamPermissionsUpsert'>) {
    return this.topologyService.iamPermissionsUpsert(payload);
  }

  @MessagePattern({ cmd: 'iam.permissions.delete' })
  iamPermissionsDelete(@Payload() payload: TopologyPayload<'iamPermissionsDelete'>) {
    return this.topologyService.iamPermissionsDelete(payload);
  }

  @MessagePattern({ cmd: 'iam.permissions.resolve' })
  iamPermissionsResolve(@Payload() payload: TopologyPayload<'iamPermissionsResolve'>) {
    return this.topologyService.iamPermissionsResolve(payload);
  }

  @MessagePattern({ cmd: 'iam.permissions.resolve_any_scope' })
  iamPermissionsResolveAnyScope(
    @Payload() payload: TopologyPayload<'iamPermissionsResolveAnyScope'>,
  ) {
    return this.topologyService.iamPermissionsResolveAnyScope(payload);
  }

  @MessagePattern({ cmd: 'iam.permissions.resolve_allowed_in_any_scope' })
  iamPermissionsResolveAllowedInAnyScope(
    @Payload() payload: TopologyPayload<'iamPermissionsResolveAllowedInAnyScope'>,
  ) {
    return this.topologyService.iamPermissionsResolveAllowedInAnyScope(payload);
  }

  @MessagePattern({ cmd: 'iam.allowed_cameras.resolve' })
  iamAllowedCamerasResolve(@Payload() payload: TopologyPayload<'iamAllowedCamerasResolve'>) {
    return this.topologyService.iamAllowedCamerasResolve(payload);
  }

  @MessagePattern({ cmd: 'iam.roles.list' })
  iamRolesList(@Payload() payload: TopologyPayload<'iamRolesList'>) {
    return this.topologyService.iamRolesList(payload);
  }

  @MessagePattern({ cmd: 'iam.roles.upsert' })
  iamRolesUpsert(@Payload() payload: TopologyPayload<'iamRolesUpsert'>) {
    return this.topologyService.iamRolesUpsert(payload);
  }

  @MessagePattern({ cmd: 'iam.roles.seed-built-in' })
  iamRolesSeedBuiltIn(@Payload() payload: TopologyPayload<'iamRolesSeedBuiltIn'>) {
    return this.topologyService.iamRolesSeedBuiltIn(payload);
  }

  @MessagePattern({ cmd: 'iam.roles.delete' })
  iamRolesDelete(@Payload() payload: TopologyPayload<'iamRolesDelete'>) {
    return this.topologyService.iamRolesDelete(payload);
  }

  @MessagePattern({ cmd: 'iam.roles.migrate-legacy-permissions' })
  iamRolesMigrateLegacyPermissions(
    @Payload() payload: TopologyPayload<'iamRolesMigrateLegacyPermissions'>,
  ) {
    return this.topologyService.iamRolesMigrateLegacyPermissions(payload);
  }

  @MessagePattern({ cmd: 'iam.bindings.list' })
  iamBindingsList(@Payload() payload: TopologyPayload<'iamBindingsList'>) {
    return this.topologyService.iamBindingsList(payload);
  }

  @MessagePattern({ cmd: 'iam.bindings.upsert' })
  iamBindingsUpsert(@Payload() payload: TopologyPayload<'iamBindingsUpsert'>) {
    return this.topologyService.iamBindingsUpsert(payload);
  }

  @MessagePattern({ cmd: 'iam.bindings.delete' })
  iamBindingsDelete(@Payload() payload: TopologyPayload<'iamBindingsDelete'>) {
    return this.topologyService.iamBindingsDelete(payload);
  }

  @MessagePattern({ cmd: 'iam.audit.list' })
  iamAuditList(@Payload() payload: TopologyPayload<'iamAuditList'>) {
    return this.topologyService.iamAuditList(payload);
  }

  @MessagePattern({ cmd: 'iam.audit.record' })
  iamAuditRecord(@Payload() payload: TopologyPayload<'iamAuditRecord'>) {
    return this.topologyService.iamAuditRecord(payload);
  }

  @MessagePattern({ cmd: 'iam.session-history.list' })
  iamSessionHistoryList(@Payload() payload: TopologyPayload<'iamSessionHistoryList'>) {
    return this.topologyService.iamSessionHistoryList(payload);
  }

  @MessagePattern({ cmd: 'mobile.session.create' })
  mobileSessionCreate(@Payload() payload: TopologyPayload<'mobileSessionCreate'>) {
    return this.topologyService.mobileSessionCreate(payload);
  }

  @MessagePattern({ cmd: 'mobile.session.verify-refresh' })
  mobileSessionVerifyRefresh(@Payload() payload: TopologyPayload<'mobileSessionVerifyRefresh'>) {
    return this.topologyService.mobileSessionVerifyRefresh(payload);
  }

  @MessagePattern({ cmd: 'mobile.session.rotate-refresh' })
  mobileSessionRotateRefresh(@Payload() payload: TopologyPayload<'mobileSessionRotateRefresh'>) {
    return this.topologyService.mobileSessionRotateRefresh(payload);
  }

  @MessagePattern({ cmd: 'mobile.session.revoke' })
  mobileSessionRevoke(@Payload() payload: TopologyPayload<'mobileSessionRevoke'>) {
    return this.topologyService.mobileSessionRevoke(payload);
  }

  @MessagePattern({ cmd: 'mobile.session.revoke-principal' })
  mobileSessionRevokePrincipal(
    @Payload() payload: TopologyPayload<'mobileSessionRevokePrincipal'>,
  ) {
    return this.topologyService.mobileSessionRevokePrincipal(payload);
  }

  @MessagePattern({ cmd: 'mobile.devices.list' })
  mobileDevicesList(@Payload() payload: TopologyPayload<'mobileDevicesList'>) {
    return this.topologyService.mobileDevicesList(payload);
  }

  @MessagePattern({ cmd: 'mobile.push.recipients.list' })
  mobilePushRecipientsList(@Payload() payload: TopologyPayload<'mobilePushRecipientsList'>) {
    return this.topologyService.mobilePushRecipientsList(payload);
  }

  @MessagePattern({ cmd: 'mobile.push.delivery.request' })
  mobilePushDeliveryRequest(@Payload() payload: TopologyPayload<'mobilePushDeliveryRequest'>) {
    return this.topologyService.mobilePushDeliveryRequest(payload);
  }

  @MessagePattern({ cmd: 'mobile.push.delivery.claim' })
  mobilePushDeliveryClaim(@Payload() payload: TopologyPayload<'mobilePushDeliveryClaim'>) {
    return this.topologyService.mobilePushDeliveryClaim(payload);
  }

  @MessagePattern({ cmd: 'mobile.push.delivery.complete' })
  mobilePushDeliveryComplete(@Payload() payload: TopologyPayload<'mobilePushDeliveryComplete'>) {
    return this.topologyService.mobilePushDeliveryComplete(payload);
  }

  @MessagePattern({ cmd: 'mobile.push.delivery.fail' })
  mobilePushDeliveryFail(@Payload() payload: TopologyPayload<'mobilePushDeliveryFail'>) {
    return this.topologyService.mobilePushDeliveryFail(payload);
  }

  @MessagePattern({ cmd: 'mobile.device.register' })
  mobileDeviceRegister(@Payload() payload: TopologyPayload<'mobileDeviceRegister'>) {
    return this.topologyService.mobileDeviceRegister(payload);
  }

  @MessagePattern({ cmd: 'mobile.device.unregister' })
  mobileDeviceUnregister(@Payload() payload: TopologyPayload<'mobileDeviceUnregister'>) {
    return this.topologyService.mobileDeviceUnregister(payload);
  }

  @MessagePattern({ cmd: 'mobile.preference.get' })
  mobilePreferenceGet(@Payload() payload: TopologyPayload<'mobilePreferenceGet'>) {
    return this.topologyService.mobilePreferenceGet(payload);
  }

  @MessagePattern({ cmd: 'mobile.preference.upsert' })
  mobilePreferenceUpsert(@Payload() payload: TopologyPayload<'mobilePreferenceUpsert'>) {
    return this.topologyService.mobilePreferenceUpsert(payload);
  }

  @MessagePattern({ cmd: 'mobile.pins.list' })
  mobilePinsList(@Payload() payload: TopologyPayload<'mobilePinsList'>) {
    return this.topologyService.mobilePinsList(payload);
  }

  @MessagePattern({ cmd: 'mobile.pin.upsert' })
  mobilePinUpsert(@Payload() payload: TopologyPayload<'mobilePinUpsert'>) {
    return this.topologyService.mobilePinUpsert(payload);
  }

  @MessagePattern({ cmd: 'mobile.pin.delete' })
  mobilePinDelete(@Payload() payload: TopologyPayload<'mobilePinDelete'>) {
    return this.topologyService.mobilePinDelete(payload);
  }

  @MessagePattern({ cmd: 'mobile.notifications.list' })
  mobileNotificationsList(@Payload() payload: TopologyPayload<'mobileNotificationsList'>) {
    return this.topologyService.mobileNotificationsList(payload);
  }

  @MessagePattern({ cmd: 'mobile.notification.get' })
  mobileNotificationGet(@Payload() payload: TopologyPayload<'mobileNotificationGet'>) {
    return this.topologyService.mobileNotificationGet(payload);
  }

  @MessagePattern({ cmd: 'mobile.notification.upsert' })
  mobileNotificationUpsert(@Payload() payload: TopologyPayload<'mobileNotificationUpsert'>) {
    return this.topologyService.mobileNotificationUpsert(payload);
  }

  @MessagePattern({ cmd: 'mobile.notifications.read' })
  mobileNotificationsRead(@Payload() payload: TopologyPayload<'mobileNotificationsRead'>) {
    return this.topologyService.mobileNotificationsRead(payload);
  }

  @MessagePattern({ cmd: 'mobile.recording-export.request' })
  mobileRecordingExportRequest(
    @Payload() payload: TopologyPayload<'mobileRecordingExportRequest'>,
  ) {
    return this.topologyService.mobileRecordingExportRequest(payload);
  }

  @MessagePattern({ cmd: 'mobile.recording-export.get' })
  mobileRecordingExportGet(@Payload() payload: TopologyPayload<'mobileRecordingExportGet'>) {
    return this.topologyService.mobileRecordingExportGet(payload);
  }

  @MessagePattern({ cmd: 'mobile.recording-export.download' })
  mobileRecordingExportDownload(
    @Payload() payload: TopologyPayload<'mobileRecordingExportDownload'>,
  ) {
    return this.topologyService.mobileRecordingExportDownload(payload);
  }

  @MessagePattern({ cmd: 'mobile.recording-export.claim' })
  mobileRecordingExportClaim(@Payload() payload: TopologyPayload<'mobileRecordingExportClaim'>) {
    return this.topologyService.mobileRecordingExportClaim(payload);
  }

  @MessagePattern({ cmd: 'mobile.recording-export.complete' })
  mobileRecordingExportComplete(
    @Payload() payload: TopologyPayload<'mobileRecordingExportComplete'>,
  ) {
    return this.topologyService.mobileRecordingExportComplete(payload);
  }

  @MessagePattern({ cmd: 'mobile.recording-export.fail' })
  mobileRecordingExportFail(@Payload() payload: TopologyPayload<'mobileRecordingExportFail'>) {
    return this.topologyService.mobileRecordingExportFail(payload);
  }

  @MessagePattern({ cmd: 'device.enroll' })
  deviceEnroll(@Payload() payload: TopologyPayload<'deviceEnroll'>) {
    return this.topologyService.deviceEnroll(payload);
  }

  @MessagePattern({ cmd: 'device.list' })
  deviceList(@Payload() payload: TopologyPayload<'deviceList'>) {
    return this.topologyService.deviceList(payload);
  }

  @MessagePattern({ cmd: 'device.get' })
  deviceGet(@Payload() payload: TopologyPayload<'deviceGet'>) {
    return this.topologyService.deviceGet(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.get' })
  deviceMappingsGet(@Payload() payload: TopologyPayload<'deviceMappingsGet'>) {
    return this.topologyService.deviceMappingsGet(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.replace' })
  deviceMappingsReplace(@Payload() payload: TopologyPayload<'deviceMappingsReplace'>) {
    return this.topologyService.deviceMappingsReplace(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.add-agents' })
  deviceMappingsAddAgents(@Payload() payload: TopologyPayload<'deviceMappingsAddAgents'>) {
    return this.topologyService.deviceMappingsAddAgents(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.add-cameras' })
  deviceMappingsAddCameras(@Payload() payload: TopologyPayload<'deviceMappingsAddCameras'>) {
    return this.topologyService.deviceMappingsAddCameras(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.remove-agent' })
  deviceMappingsRemoveAgent(@Payload() payload: TopologyPayload<'deviceMappingsRemoveAgent'>) {
    return this.topologyService.deviceMappingsRemoveAgent(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.remove-camera' })
  deviceMappingsRemoveCamera(@Payload() payload: TopologyPayload<'deviceMappingsRemoveCamera'>) {
    return this.topologyService.deviceMappingsRemoveCamera(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.resolve' })
  deviceMappingsResolve(@Payload() payload: TopologyPayload<'deviceMappingsResolve'>) {
    return this.topologyService.deviceMappingsResolve(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.violations' })
  deviceMappingsViolations(@Payload() payload: TopologyPayload<'deviceMappingViolations'>) {
    return this.topologyService.deviceMappingViolations(payload);
  }

  @MessagePattern({ cmd: 'device.mappings.conflicts' })
  deviceMappingsConflicts(@Payload() payload: TopologyPayload<'deviceMappingConflicts'>) {
    return this.topologyService.deviceMappingConflicts(payload);
  }

  @MessagePattern({ cmd: 'device.csr' })
  deviceCsr(@Payload() payload: TopologyPayload<'deviceCsr'>) {
    return this.topologyService.deviceCsr(payload);
  }

  @MessagePattern({ cmd: 'device.bootstrap-token.issue' })
  deviceBootstrapTokenIssue(@Payload() payload: TopologyPayload<'deviceBootstrapTokenIssue'>) {
    return this.topologyService.deviceBootstrapTokenIssue(payload);
  }

  @MessagePattern({ cmd: 'device.bootstrap-cert' })
  deviceBootstrapCert(@Payload() payload: TopologyPayload<'deviceBootstrapCert'>) {
    return this.topologyService.deviceBootstrapCert(payload);
  }

  @MessagePattern({ cmd: 'device.rtsp.publish-authorize' })
  deviceRtspPublishAuthorize(@Payload() payload: TopologyPayload<'deviceRtspPublishAuthorize'>) {
    return this.topologyService.deviceRtspPublishAuthorize(payload);
  }

  @MessagePattern({ cmd: 'device.rtsp.publish-paths' })
  deviceRtspPublishPaths(@Payload() payload: TopologyPayload<'deviceRtspPublishPaths'>) {
    return this.topologyService.deviceRtspPublishPaths(payload);
  }

  @MessagePattern({ cmd: 'device.rotate-cert' })
  deviceRotateCert(@Payload() payload: TopologyPayload<'deviceRotateCert'>) {
    return this.topologyService.deviceRotateCert(payload);
  }

  @MessagePattern({ cmd: 'device.certificate.revoke-active' })
  deviceCertificateRevokeActive(
    @Payload() payload: TopologyPayload<'deviceCertificateRevokeActive'>,
  ) {
    return this.topologyService.deviceCertificateRevokeActive(payload);
  }

  @MessagePattern({ cmd: 'device.delete' })
  deviceDelete(@Payload() payload: TopologyPayload<'deviceDelete'>) {
    return this.topologyService.deviceDelete(payload);
  }

  @MessagePattern({ cmd: 'device.certificate.active' })
  deviceCertificateActive(@Payload() payload: TopologyPayload<'deviceCertificateActive'>) {
    return this.topologyService.deviceCertificateActive(payload);
  }

  @MessagePattern({ cmd: 'device.certificates.list' })
  deviceCertificatesList(@Payload() payload: TopologyPayload<'deviceCertificatesList'>) {
    return this.topologyService.deviceCertificatesList(payload);
  }

  @MessagePattern({ cmd: 'device.ca' })
  deviceCertificateAuthority(@Payload() payload: TopologyPayload<'deviceCertificateAuthority'>) {
    return this.topologyService.deviceCertificateAuthority(payload);
  }

  @MessagePattern({ cmd: 'service-client.bootstrap-token.issue' })
  serviceClientBootstrapTokenIssue(
    @Payload() payload: TopologyPayload<'serviceClientBootstrapTokenIssue'>,
  ) {
    return this.topologyService.serviceClientBootstrapTokenIssue(payload);
  }

  @MessagePattern({ cmd: 'service-client.bootstrap-cert' })
  serviceClientBootstrapCert(@Payload() payload: TopologyPayload<'serviceClientBootstrapCert'>) {
    return this.topologyService.serviceClientBootstrapCert(payload);
  }

  @MessagePattern({ cmd: 'service-client.rotate-cert' })
  serviceClientRotateCert(@Payload() payload: TopologyPayload<'serviceClientRotateCert'>) {
    return this.topologyService.serviceClientRotateCert(payload);
  }

  @MessagePattern({ cmd: 'iam.revocations.create' })
  iamRevocationsCreate(@Payload() payload: TopologyPayload<'iamRevocationsCreate'>) {
    return this.topologyService.iamRevocationsCreate(payload);
  }

  @MessagePattern({ cmd: 'iam.revocations.check' })
  iamRevocationsCheck(@Payload() payload: TopologyPayload<'iamRevocationsCheck'>) {
    return this.topologyService.iamRevocationsCheck(payload);
  }

  @MessagePattern({ cmd: 'iam.revocations.list' })
  iamRevocationsList(@Payload() payload: TopologyPayload<'iamRevocationsList'>) {
    return this.topologyService.iamRevocationsList(payload);
  }

  @MessagePattern({ cmd: 'legal.documents.current' })
  legalDocumentsCurrent(@Payload() payload: LegalDocumentsCurrentPayload) {
    return this.topologyService.legalDocumentsCurrent(payload);
  }

  @MessagePattern({ cmd: 'legal.acceptance.status' })
  legalAcceptanceStatus(@Payload() payload: LegalAcceptanceStatusPayload) {
    return this.topologyService.legalAcceptanceStatus(payload);
  }

  @MessagePattern({ cmd: 'legal.acceptance.accept' })
  legalAcceptanceAccept(@Payload() payload: LegalAcceptanceAcceptPayload) {
    return this.topologyService.legalAcceptanceAccept(payload);
  }

  @MessagePattern({ cmd: 'legal.acceptance.audit.list' })
  legalAcceptanceAuditList(@Payload() payload: LegalAcceptanceAuditListPayload) {
    return this.topologyService.legalAcceptanceAuditList(payload);
  }
}
