import { bootstrapMicroservice } from './bootstrap-microservice';
import { ForensicsModule } from './modules/forensics.module';

bootstrapMicroservice(ForensicsModule, {
  serviceLabel: 'forensics service',
  // Bind to the service-local listen host, not the client-facing DNS target.
  hostEnvKeys: ['FORENSICS_HOST'],
  portEnvKeys: ['FORENSICS_SERVICE_PORT', 'FORENSICS_PORT'],
  tlsCertName: 'forensics-service',
  tlsEnabledEnvKeys: ['FORENSICS_SERVICE_TLS_ENABLED', 'FORENSICS_TLS_ENABLED'],
});
