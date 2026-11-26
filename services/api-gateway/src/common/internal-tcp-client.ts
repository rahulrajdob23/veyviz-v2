import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

type InternalTcpClientConfig = {
  hostEnvKeys: string[];
  portEnvKeys: string[];
  defaultHost?: string;
  defaultPort?: number;
  tlsServername?: string;
  tlsCaFile?: string;
  tlsEnabledEnvKeys?: string[];
  tlsDefault?: boolean;
  tlsRequired?: boolean;
};

const DEFAULT_CA_CERT_FILE =
  process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
  '/run/internal-http-pki/internal-http-ca.crt';

export function createInternalTcpClient(
  config: InternalTcpClientConfig,
): ClientProxy {
  const host =
    readFirstEnv(config.hostEnvKeys) ?? config.defaultHost ?? '127.0.0.1';
  const port =
    readFirstNumberEnv(config.portEnvKeys) ?? config.defaultPort ?? 7001;

  return ClientProxyFactory.create({
    transport: Transport.TCP,
    options: {
      host,
      port,
      tlsOptions: buildInternalServiceTlsOptions(
        config.tlsServername ?? host,
        config,
      ),
    },
  });
}

function buildInternalServiceTlsOptions(
  servername: string,
  config: InternalTcpClientConfig,
): ConnectionOptions | undefined {
  if (!isTlsEnabled(config)) {
    if (config.tlsRequired) throw new Error('Internal service TLS is required');
    return undefined;
  }

  const caFile = config.tlsCaFile ?? DEFAULT_CA_CERT_FILE;
  if (!existsSync(caFile)) {
    if (process.env.NODE_ENV === 'test' && !config.tlsRequired) {
      return undefined;
    }
    throw new Error(
      `INTERNAL_SERVICE_CA_CERT_FILE is missing or unreadable: ${caFile}`,
    );
  }

  return {
    ca: [readFileSync(caFile)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}

function isTlsEnabled(config: InternalTcpClientConfig) {
  const raw = readTlsEnabledEnv(config);
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function readTlsEnabledEnv(config: InternalTcpClientConfig) {
  const candidateKeys = [
    ...(config.tlsEnabledEnvKeys ?? []),
    ...deriveTlsFlagKeys(config.hostEnvKeys),
    ...deriveTlsFlagKeys(config.portEnvKeys),
    'INTERNAL_SERVICE_TLS_ENABLED',
  ];

  for (const key of candidateKeys) {
    const value = process.env[key]?.trim().toLowerCase();
    if (value) {
      return value;
    }
  }
  return config.tlsDefault === false ? 'false' : 'true';
}

function deriveTlsFlagKeys(keys: string[]) {
  return keys.map((key) =>
    key.replace(/_HOST$/, '_TLS_ENABLED').replace(/_PORT$/, '_TLS_ENABLED'),
  );
}

function readFirstEnv(keys: string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function readFirstNumberEnv(keys: string[]) {
  for (const key of keys) {
    const raw = process.env[key]?.trim();
    if (!raw) {
      continue;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}
