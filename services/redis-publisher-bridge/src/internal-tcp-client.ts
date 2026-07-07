import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

export type InternalTcpClientConfig = {
  host: string;
  port: number;
  tlsServername?: string;
  tlsEnabled?: boolean;
};

const DEFAULT_CA_CERT_FILE =
  process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
  '/run/internal-http-pki/internal-http-ca.crt';

export function createInternalTcpClient(config: InternalTcpClientConfig): ClientProxy {
  return ClientProxyFactory.create({
    transport: Transport.TCP,
    options: {
      host: config.host,
      port: config.port,
      tlsOptions: buildInternalServiceTlsOptions(config),
    },
  });
}

function buildInternalServiceTlsOptions(
  config: InternalTcpClientConfig,
): ConnectionOptions | undefined {
  if (config.tlsEnabled === false) {
    return undefined;
  }
  if (!existsSync(DEFAULT_CA_CERT_FILE)) {
    if (process.env.NODE_ENV === 'test') {
      return undefined;
    }
    throw new Error(
      `INTERNAL_SERVICE_CA_CERT_FILE is missing or unreadable: ${DEFAULT_CA_CERT_FILE}`,
    );
  }

  return {
    ca: [readFileSync(DEFAULT_CA_CERT_FILE)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername: config.tlsServername ?? config.host,
  };
}
