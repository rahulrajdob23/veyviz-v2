import { bootstrapMicroservice } from './bootstrap-microservice';
import { RecordingsModule } from './modules/recordings.module';

bootstrapMicroservice(RecordingsModule, {
  serviceLabel: 'recordings service',
  hostEnvKeys: ['RECORDINGS_HOST'],
  portEnvKeys: ['RECORDINGS_PORT'],
  tlsCertName: 'recordings-service',
  tlsEnabledEnvKeys: ['RECORDINGS_SERVICE_TLS_ENABLED', 'RECORDINGS_TLS_ENABLED'],
});
