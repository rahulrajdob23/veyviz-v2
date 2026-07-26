import { Logger } from '@nestjs/common';
import { bootstrapMicroservice } from './bootstrap-microservice';
import { ReportsModule } from './modules/reports.module';
import { assertReportRendererAvailable } from './services/report-pdf.renderer';

async function bootstrap() {
  const logger = new Logger('ReportRenderer');
  // Fail here, not per report: the configured renderer must be one this image
  // can actually run. Without this gate a REPORT_RENDERER/image mismatch is
  // invisible and every generated report is silently the wrong document.
  await assertReportRendererAvailable({
    log: (message) => logger.log(message),
    warn: (message) => logger.warn(message),
  });

  await bootstrapMicroservice(ReportsModule, {
    serviceLabel: 'reports service',
    hostEnvKeys: ['REPORTS_HOST'],
    portEnvKeys: ['REPORTS_PORT'],
    tlsCertName: 'reports-service',
    tlsEnabledEnvKeys: ['REPORTS_SERVICE_TLS_ENABLED', 'REPORTS_TLS_ENABLED'],
  });
}

void bootstrap();
