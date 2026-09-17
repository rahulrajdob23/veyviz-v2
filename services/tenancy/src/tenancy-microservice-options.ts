import type { MicroserviceOptions } from '@nestjs/microservices';
import { buildMicroserviceOptions, type BootstrapOptions } from './bootstrap-microservice';

/**
 * The one place tenancy's listener configuration is written down.
 *
 * `main.ts` passes this and nothing else, and the spec asserts on this same object, so a changed
 * cert name or a dropped TLS key cannot pass the gates. Duplicating these values in a test — which
 * is what the first version did — tests the duplicate, not the service.
 *
 * `tlsCertName` is the contract with the `internal-http-pki` secret, which is keyed
 * `<name>.crt` / `<name>.key`; renaming it here without adding the new key pair to that secret
 * crash-loops the pod.
 */
export const TENANCY_BOOTSTRAP_OPTIONS: BootstrapOptions = {
  serviceLabel: 'tenancy service',
  hostEnvKeys: ['TENANCY_HOST'],
  portEnvKeys: ['TENANCY_SERVICE_PORT', 'TENANCY_PORT'],
  defaultPort: 7015,
  tlsCertName: 'tenancy-service',
  tlsEnabledEnvKeys: ['TENANCY_SERVICE_TLS_ENABLED', 'TENANCY_TLS_ENABLED'],
};

export function buildTenancyMicroserviceOptions(
  env: NodeJS.ProcessEnv = process.env,
): MicroserviceOptions {
  return buildMicroserviceOptions(TENANCY_BOOTSTRAP_OPTIONS, env);
}
