import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ALERTS_OBJECT_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { RULE_MILESTONE_COMMAND } from '@veyviz/contracts/dist/rule-milestone-v1';
import { TICKET_INCIDENT_RESOLUTION_COMMAND_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import {RUNTIME_CONFIG_COMMANDS} from '@veyviz/contracts/dist/runtime-config-projection-intent-v1';
import { AlertsDomainService } from './alerts.service';

type AlertsControllerPayload<TMethod extends keyof AlertsDomainService> =
  AlertsDomainService[TMethod] extends (payload: infer TPayload) => unknown
    ? TPayload
    : never;

@Controller()
export class AlertsDomainController {
  constructor(private readonly alertsService: AlertsDomainService) {}

  @MessagePattern({cmd:'alerts.rule-actionable.operation.status.v1'})
  ruleActionableOperationStatus(@Payload() payload:unknown){return this.alertsService.ruleActionableOperationStatus(payload);}

  @MessagePattern({ cmd: 'alerts.incidents.manual.create.v1' })
  createManualIncident(@Payload() payload: unknown) {
    return this.alertsService.createManualIncident(payload);
  }
  @MessagePattern({ cmd: 'alerts.create' })
  create(@Payload() payload: AlertsControllerPayload<'create'>) {
    return this.alertsService.create(payload);
  }

  @MessagePattern({ cmd: 'alerts.ledger.fact.accept.v1' })
  acceptLedgerFact(@Payload() payload: AlertsControllerPayload<'acceptLedgerFact'>) {
    return this.alertsService.acceptLedgerFact(payload);
  }

  @MessagePattern({ cmd: TICKET_INCIDENT_RESOLUTION_COMMAND_V3 })
  acceptTicketResolution(@Payload() payload: AlertsControllerPayload<'acceptTicketResolution'>) {
    return this.alertsService.acceptTicketResolution(payload);
  }

  @MessagePattern({cmd:'alerts.ledger.incident-task.opening.resolve.v1'})
  resolveLedgerOpening(@Payload() payload:AlertsControllerPayload<'resolveLedgerOpening'>){return this.alertsService.resolveLedgerOpening(payload);}

  @MessagePattern({cmd:'alerts.measurement.configured-action.accept.v1'})
  acceptConfiguredAction(@Payload() payload:AlertsControllerPayload<'acceptConfiguredAction'>){return this.alertsService.acceptConfiguredAction(payload);}

  @MessagePattern({cmd:RUNTIME_CONFIG_COMMANDS.install})
  installRuntimeConfig(@Payload() payload:AlertsControllerPayload<'installRuntimeConfig'>){
    return this.alertsService.installRuntimeConfig(payload);
  }

  @MessagePattern({ cmd: RULE_MILESTONE_COMMAND })
  acceptRuleMilestone(@Payload() payload: AlertsControllerPayload<'acceptRuleMilestone'>) {
    return this.alertsService.acceptRuleMilestone(payload);
  }

  @MessagePattern({ cmd: 'alerts.rule-episode.open' })
  openRuleEpisode(@Payload() payload: AlertsControllerPayload<'openRuleEpisode'>) {
    return this.alertsService.openRuleEpisode(payload);
  }

  @MessagePattern({ cmd: 'alerts.rule-episode.observe' })
  observeRuleEpisode(@Payload() payload: AlertsControllerPayload<'observeRuleEpisode'>) {
    return this.alertsService.observeRuleEpisode(payload);
  }

  @MessagePattern({ cmd: 'alerts.rule-episode.close' })
  closeRuleEpisode(@Payload() payload: AlertsControllerPayload<'closeRuleEpisode'>) {
    return this.alertsService.closeRuleEpisode(payload);
  }

  @MessagePattern({ cmd: 'alerts.list' })
  list(@Payload() payload: AlertsControllerPayload<'list'>) {
    return this.alertsService.list(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.detail' })
  incidentDetail(
    @Payload() payload: AlertsControllerPayload<'incidentDetail'>,
  ) {
    return this.alertsService.incidentDetail(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.camera_counts' })
  incidentCameraCounts(
    @Payload() payload: AlertsControllerPayload<'incidentCameraCounts'>,
  ) {
    return this.alertsService.incidentCameraCounts(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.facets.v1' })
  incidentFacets(@Payload() payload: AlertsControllerPayload<'incidentFacets'>) {
    return this.alertsService.incidentFacets(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.lifecycle.v1' })
  transitionIncident(@Payload() payload: AlertsControllerPayload<'transitionIncident'>) {
    return this.alertsService.transitionIncident(payload);
  }

  @MessagePattern({ cmd: 'alerts.preferences.get.v1' })
  getPreferences(@Payload() payload: AlertsControllerPayload<'getPreferences'>) {
    return this.alertsService.getPreferences(payload);
  }

  @MessagePattern({ cmd: 'alerts.preferences.patch.v1' })
  patchPreferences(@Payload() payload: AlertsControllerPayload<'patchPreferences'>) {
    return this.alertsService.patchPreferences(payload);
  }

  @MessagePattern({ cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.detail })
  detail(@Payload() payload: AlertsControllerPayload<'detail'>) {
    return this.alertsService.detail(payload);
  }

  @MessagePattern({ cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.acknowledge })
  acknowledge(@Payload() payload: AlertsControllerPayload<'acknowledge'>) {
    return this.alertsService.acknowledge(payload);
  }

  @MessagePattern({ cmd: 'alerts.stats' })
  stats(@Payload() payload: AlertsControllerPayload<'stats'>) {
    return this.alertsService.stats(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.journal.page.v1' })
  incidentJournalPage(
    @Payload() payload: AlertsControllerPayload<'incidentJournalPage'>,
  ) {
    return this.alertsService.incidentJournalPage(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.changes.page.v2' })
  incidentChangePage(
    @Payload() payload: AlertsControllerPayload<'incidentChangePage'>,
  ) {
    return this.alertsService.incidentChangePage(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.changes.snapshot.v2' })
  incidentChangeSnapshot(
    @Payload() payload: AlertsControllerPayload<'incidentChangeSnapshot'>,
  ) {
    return this.alertsService.incidentChangeSnapshot(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.changes.snapshot.page.v2' })
  incidentChangeSnapshotPage(
    @Payload() payload: AlertsControllerPayload<'incidentChangeSnapshotPage'>,
  ) {
    return this.alertsService.incidentChangeSnapshotPage(payload);
  }

  @MessagePattern({ cmd: 'alerts.incidents.history.daily.v1' })
  incidentDailyHistory(@Payload() payload: AlertsControllerPayload<'incidentDailyHistory'>) {
    return this.alertsService.incidentDailyHistory(payload);
  }

  @MessagePattern({ cmd: 'alerts.notify' })
  notify(@Payload() payload: AlertsControllerPayload<'notify'>) {
    return this.alertsService.notify(payload);
  }

  @MessagePattern({cmd:'alerts.ingest.camera.preflight.v1'})
  alertIngestCameraPreflight(@Payload() payload:unknown){return this.alertsService.alertIngestCameraPreflight(payload);}

  @MessagePattern({ cmd: 'alerts.ingest' })
  alertsIngest(@Payload() payload: AlertsControllerPayload<'alertsIngest'>) {
    return this.alertsService.alertsIngest(payload);
  }

  @MessagePattern({ cmd: 'alerts.media_metadata' })
  mediaMetadata(@Payload() payload: AlertsControllerPayload<'mediaMetadata'>) {
    return this.alertsService.mediaMetadata(payload);
  }

  @MessagePattern({ cmd: 'alert-types.list' })
  listAlertTypes(
    @Payload() payload: AlertsControllerPayload<'listAlertTypes'>,
  ) {
    return this.alertsService.listAlertTypes(payload);
  }

  @MessagePattern({ cmd: 'alert-types.create' })
  createAlertType(
    @Payload() payload: AlertsControllerPayload<'createAlertType'>,
  ) {
    return this.alertsService.createAlertType(payload);
  }

  @MessagePattern({ cmd: 'alert-types.update' })
  updateAlertType(
    @Payload() payload: AlertsControllerPayload<'updateAlertType'>,
  ) {
    return this.alertsService.updateAlertType(payload);
  }

  @MessagePattern({ cmd: 'taxonomy.mutation.status' })
  taxonomyMutationStatus(@Payload() payload: AlertsControllerPayload<'taxonomyMutationStatus'>) {
    return this.alertsService.taxonomyMutationStatus(payload);
  }

  @MessagePattern({ cmd: 'alert-types.upsert-owned-policy' })
  upsertOwnedAlertType(
    @Payload() payload: AlertsControllerPayload<'upsertOwnedAlertType'>,
  ) {
    return this.alertsService.upsertOwnedAlertType(payload);
  }

  @MessagePattern({ cmd: 'alert-types.delete' })
  deleteAlertType(
    @Payload() payload: AlertsControllerPayload<'deleteAlertType'>,
  ) {
    return this.alertsService.deleteAlertType(payload);
  }

  @MessagePattern({ cmd: 'alert-types.load-defaults' })
  loadAlertTypeDefaults(
    @Payload() payload: AlertsControllerPayload<'loadAlertTypeDefaults'>,
  ) {
    return this.alertsService.loadAlertTypeDefaults(payload);
  }

  @MessagePattern({ cmd: 'alert-types.backfill' })
  backfillAlertTaxonomy(
    @Payload() payload: AlertsControllerPayload<'backfillAlertTaxonomy'>,
  ) {
    return this.alertsService.backfillAlertTaxonomy(payload);
  }

  @MessagePattern({ cmd: 'notification-routing.get' })
  getNotificationRouting(
    @Payload() payload: AlertsControllerPayload<'getNotificationRouting'>,
  ) {
    return this.alertsService.getNotificationRouting(payload);
  }

  @MessagePattern({ cmd: 'notification-routing.set' })
  setNotificationRouting(
    @Payload() payload: AlertsControllerPayload<'setNotificationRouting'>,
  ) {
    return this.alertsService.setNotificationRouting(payload);
  }

  @MessagePattern({ cmd: 'alerts.notification-facts.claim' })
  claimNotificationFacts(
    @Payload() payload: AlertsControllerPayload<'claimNotificationFacts'>,
  ) {
    return this.alertsService.claimNotificationFacts(payload);
  }

  @MessagePattern({ cmd: 'alerts.notification-facts.ack' })
  acknowledgeNotificationFact(
    @Payload() payload: AlertsControllerPayload<'acknowledgeNotificationFact'>,
  ) {
    return this.alertsService.acknowledgeNotificationFact(payload);
  }

  @MessagePattern({ cmd: 'alerts.notification-facts.fail' })
  failNotificationFact(
    @Payload() payload: AlertsControllerPayload<'failNotificationFact'>,
  ) {
    return this.alertsService.failNotificationFact(payload);
  }

  @MessagePattern({ cmd: 'notification-deliveries.list' })
  listNotificationDeliveries(
    @Payload() payload: AlertsControllerPayload<'listNotificationDeliveries'>,
  ) {
    return this.alertsService.listNotificationDeliveries(payload);
  }

  @MessagePattern({ cmd: 'notification-deliveries.summary' })
  summarizeNotificationDeliveries(
    @Payload()
    payload: AlertsControllerPayload<'summarizeNotificationDeliveries'>,
  ) {
    return this.alertsService.summarizeNotificationDeliveries(payload);
  }

  @MessagePattern({ cmd: 'notification-deliveries.retry' })
  retryNotificationDeliveries(
    @Payload() payload: AlertsControllerPayload<'retryNotificationDeliveries'>,
  ) {
    return this.alertsService.retryNotificationDeliveries(payload);
  }

  @MessagePattern({ cmd: 'notification-deliveries.resend' })
  resendNotificationDeliveries(
    @Payload()
    payload: AlertsControllerPayload<'resendNotificationDeliveries'>,
  ) {
    return this.alertsService.resendNotificationDeliveries(payload);
  }

  @MessagePattern({ cmd: 'alerts.notification-deliveries.callback.record' })
  recordNotificationDeliveryCallback(
    @Payload()
    payload: AlertsControllerPayload<'recordNotificationDeliveryCallback'>,
  ) {
    return this.alertsService.recordNotificationDeliveryCallback(payload);
  }

  @MessagePattern({ cmd: 'alerts.notification-deliveries.callback.ingest.v1' })
  ingestNotificationDeliveryCallbackV1(
    @Payload()
    payload: AlertsControllerPayload<'ingestNotificationDeliveryCallbackV1'>,
  ) {
    return this.alertsService.ingestNotificationDeliveryCallbackV1(payload);
  }

  @MessagePattern({ cmd: 'alerts.outbox.health' })
  outboxHealth(@Payload() payload: AlertsControllerPayload<'outboxHealth'>) {
    return this.alertsService.outboxHealth(payload);
  }

  @MessagePattern({ cmd: 'alerts.outbox.failed' })
  outboxFailed(@Payload() payload: AlertsControllerPayload<'outboxFailed'>) {
    return this.alertsService.outboxFailed(payload);
  }

  @MessagePattern({ cmd: 'alerts.tenant.purge' })
  purgeTenant(@Payload() payload: AlertsControllerPayload<'purgeTenant'>) {
    return this.alertsService.purgeTenant(payload);
  }
}
