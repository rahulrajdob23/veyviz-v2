import { bootstrapMicroservice } from './bootstrap-microservice';
import { ReportsModule } from './modules/reports.module';

bootstrapMicroservice(ReportsModule, {
  serviceLabel: 'reports service',
  hostEnvKeys: ['REPORTS_HOST'],
  portEnvKeys: ['REPORTS_PORT'],
  tlsCertName: 'reports-service',
  tlsEnabledEnvKeys: ['REPORTS_SERVICE_TLS_ENABLED', 'REPORTS_TLS_ENABLED'],
});
