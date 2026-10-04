import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ReportsDomainService } from './reports.service';
import { ReportsTenantPurgeService } from './tenant-purge.service';

@Controller()
export class ReportsDomainController {
  constructor(
    private readonly reportsService: ReportsDomainService,
    private readonly tenantPurge: ReportsTenantPurgeService,
  ) {}

  @MessagePattern({ cmd: 'reports.tenant.purge' })
  purgeTenant(@Payload() payload: Record<string, unknown>) {
    return this.tenantPurge.purgeTenant(payload);
  }

  @MessagePattern({ cmd: 'report-settings.getEmails' })
  reportSettingsGet(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.reportSettingsGet(payload);
  }

  @MessagePattern({ cmd: 'report-settings.setEmails' })
  reportSettingsSet(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.reportSettingsSet(payload);
  }

  @MessagePattern({ cmd: 'reports.summary' })
  summary(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.summary(payload);
  }

  @MessagePattern({ cmd: 'reports.artifact.read' })
  artifactRead(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.artifactRead(payload);
  }

  @MessagePattern({ cmd: 'reports.artifact.history' })
  artifactHistory(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.artifactHistory(payload);
  }

  @MessagePattern({ cmd: 'reports.template_data' })
  templateData(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.templateData(payload);
  }

  @MessagePattern({ cmd: 'reports.template_html' })
  templateHtml(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.templateHtml(payload);
  }

  @MessagePattern({ cmd: 'reports.run' })
  run(@Payload() payload: Record<string, unknown>) {
    return this.reportsService.run(payload);
  }

  @MessagePattern({ cmd: 'reports.notification-facts.claim' })
  claimNotificationFacts(
    @Payload() payload: Parameters<ReportsDomainService['claimNotificationFacts']>[0],
  ) {
    return this.reportsService.claimNotificationFacts(payload);
  }

  @MessagePattern({ cmd: 'reports.notification-facts.ack' })
  acknowledgeNotificationFact(
    @Payload() payload: Parameters<ReportsDomainService['acknowledgeNotificationFact']>[0],
  ) {
    return this.reportsService.acknowledgeNotificationFact(payload);
  }

  @MessagePattern({ cmd: 'reports.notification-facts.fail' })
  failNotificationFact(
    @Payload() payload: Parameters<ReportsDomainService['failNotificationFact']>[0],
  ) {
    return this.reportsService.failNotificationFact(payload);
  }

  @MessagePattern({ cmd: 'reports.upload' })
  upload(@Payload() payload: Parameters<ReportsDomainService['upload']>[0]) {
    return this.reportsService.upload(payload);
  }

  @MessagePattern({ cmd: 'reports.store_pdf' })
  storePdf(@Payload() payload: Parameters<ReportsDomainService['storePdf']>[0]) {
    return this.reportsService.storePdf(payload);
  }

  @MessagePattern({ cmd: 'reports.send_attachment' })
  sendAttachment(@Payload() payload: Parameters<ReportsDomainService['sendAttachment']>[0]) {
    return this.reportsService.sendAttachment(payload);
  }

  @MessagePattern({ cmd: 'notification-deliveries.list' })
  listNotificationDeliveries(
    @Payload() payload: Parameters<ReportsDomainService['listNotificationDeliveries']>[0],
  ) {
    return this.reportsService.listNotificationDeliveries(payload);
  }

  @MessagePattern({ cmd: 'notification-deliveries.retry' })
  retryNotificationDeliveries(
    @Payload() payload: Parameters<ReportsDomainService['retryNotificationDeliveries']>[0],
  ) {
    return this.reportsService.retryNotificationDeliveries(payload);
  }

  @MessagePattern({ cmd: 'notification-deliveries.resend' })
  resendNotificationDeliveries(
    @Payload()
    payload: Parameters<ReportsDomainService['resendNotificationDeliveries']>[0],
  ) {
    return this.reportsService.resendNotificationDeliveries(payload);
  }

  @MessagePattern({ cmd: 'reports.notification-deliveries.callback.ingest.v1' })
  ingestNotificationDeliveryCallbackV1(
    @Payload()
    payload: Parameters<ReportsDomainService['ingestNotificationDeliveryCallbackV1']>[0],
  ) {
    return this.reportsService.ingestNotificationDeliveryCallbackV1(payload);
  }

  @MessagePattern({ cmd: 'reports.notification-deliveries.callback.record' })
  recordNotificationDeliveryCallback(
    @Payload() payload: Parameters<ReportsDomainService['recordNotificationDeliveryCallback']>[0],
  ) {
    return this.reportsService.recordNotificationDeliveryCallback(payload);
  }
}
