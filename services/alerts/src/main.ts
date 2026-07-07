import { bootstrapMicroservice } from './bootstrap-microservice';
import { AlertsCoreModule } from './modules/alerts-core.module';

bootstrapMicroservice(AlertsCoreModule, {
  serviceLabel: 'alerts service',
  hostEnvKeys: ['ALERTS_HOST'],
  portEnvKeys: ['ALERTS_PORT'],
  tlsCertName: 'alerts-service',
  tlsEnabledEnvKeys: ['ALERTS_SERVICE_TLS_ENABLED', 'ALERTS_TLS_ENABLED'],
});
