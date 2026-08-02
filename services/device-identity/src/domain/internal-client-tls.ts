import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

const DEFAULT_CA_PATH = '/run/internal-http-pki/internal-http-ca.crt';

/**
 * TLS options for an outbound internal Nest TCP client.
 *
 * `serviceTlsEnvKey` is the per-target override (e.g. IAM_SERVICE_TLS_ENABLED);
 * INTERNAL_SERVICE_TLS_ENABLED is the fleet-wide fallback and TLS is on by default.
 * Env is read on every call, not at import, so a test can change it after wiring.
 */
export function internalClientTlsOptions(
  servername: string,
  serviceTlsEnvKey: string,
): ConnectionOptions | undefined {
  const enabled = (
    process.env[serviceTlsEnvKey] ??
    process.env.INTERNAL_SERVICE_TLS_ENABLED ??
    'true'
  )
    .trim()
    .toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;
  const caPath = process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || DEFAULT_CA_PATH;
  if (!existsSync(caPath)) {
    if (process.env.NODE_ENV === 'test') return undefined;
    throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing: ${caPath}`);
  }
  return {
    ca: [readFileSync(caPath)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}
