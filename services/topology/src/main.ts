import { bootstrapMicroservice } from './bootstrap-microservice';
import { TopologyModule } from './modules/topology.module';

bootstrapMicroservice(TopologyModule, {
  serviceLabel: 'topology service',
  hostEnvKeys: ['TOPOLOGY_HOST'],
  portEnvKeys: ['TOPOLOGY_PORT'],
  tlsCertName: 'topology-service',
  tlsEnabledEnvKeys: ['TOPOLOGY_SERVICE_TLS_ENABLED', 'TOPOLOGY_TLS_ENABLED'],
});
