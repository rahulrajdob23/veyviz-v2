import { bootstrapMicroservice } from './bootstrap-microservice';
import { RecordingsModule } from './modules/recordings.module';

if (require.main === module) {
  void bootstrapMicroservice(RecordingsModule, {
    serviceLabel: 'recordings service',
    hostEnvKeys: ['RECORDINGS_HOST'],
    portEnvKeys: ['RECORDINGS_PORT'],
    tlsCertName: 'recordings-service',
    tlsEnabledEnvKeys: ['RECORDINGS_SERVICE_TLS_ENABLED', 'RECORDINGS_TLS_ENABLED'],
    httpHostEnvKeys: ['RECORDINGS_INTERNAL_HTTP_HOST'],
    httpPortEnvKeys: ['RECORDINGS_INTERNAL_HTTP_PORT'],
    defaultHttpPort: 3000,
  });
}
