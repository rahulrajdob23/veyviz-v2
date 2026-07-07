import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ReportsDomainService } from './reports.service';

@Controller()
export class ReportsDomainController {
  constructor(private readonly reportsService: ReportsDomainService) {}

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
}
