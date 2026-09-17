import { bootstrapMicroservice } from './bootstrap-microservice';
import { resolvePaymentProviderMode } from './domain/payment-mode';
import { IntegrationHubModule } from './integration-hub.module';

/**
 * GUARD 1 OF THREE (pack 13 § 10): fail closed at BOOT.
 *
 * Called here, before `bootstrapMicroservice`, so a cell configured for sandbox settlement outside
 * a sandbox environment never opens a listener at all. It throws; the process crash-loops. It does
 * not warn and it does not fall back — "a service that will not start is a visible failure; a
 * service that quietly accepts free payments is not."
 *
 * `IntegrationHubModule` resolves the same function again when it builds the adapter. That is
 * deliberate duplication and not a redundancy to remove: this call is what makes the failure happen
 * at boot rather than at the first webhook, and the module's call is what makes the adapter choice
 * itself impossible to get wrong. Deleting either leaves a hole.
 */
resolvePaymentProviderMode();

/**
 * Port 7016: the next free internal-RPC port (7015 is tenancy, 7013 iam and
 * redis-publisher-lifecycle, 7012 device-identity, 7007 legal, 7001 the shared default).
 *
 * `tlsCertName` keys the `internal-http-pki` secret — the listener speaks TLS by default and
 * refuses to start without the key pair, rather than falling back to plaintext.
 */
void bootstrapMicroservice(IntegrationHubModule, {
  serviceLabel: 'integration hub service',
  hostEnvKeys: ['INTEGRATION_HUB_HOST'],
  portEnvKeys: ['INTEGRATION_HUB_SERVICE_PORT', 'INTEGRATION_HUB_PORT'],
  defaultPort: 7016,
  tlsCertName: 'integration-hub-service',
  tlsEnabledEnvKeys: ['INTEGRATION_HUB_SERVICE_TLS_ENABLED', 'INTEGRATION_HUB_TLS_ENABLED'],
});
