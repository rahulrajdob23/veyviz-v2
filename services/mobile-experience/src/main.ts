import 'reflect-metadata';
import { bootstrapMicroservice } from './bootstrap-microservice';
import { MobileExperienceModule } from './mobile-experience.module';

void bootstrapMicroservice(MobileExperienceModule, {
  serviceLabel: 'mobile-experience service',
  hostEnvKeys: ['MOBILE_EXPERIENCE_HOST'],
  portEnvKeys: ['MOBILE_EXPERIENCE_PORT'],
  defaultPort: 7001,
  tlsCertName: 'mobile-experience-service',
  tlsEnabledEnvKeys: ['MOBILE_EXPERIENCE_SERVICE_TLS_ENABLED', 'MOBILE_EXPERIENCE_TLS_ENABLED'],
});
