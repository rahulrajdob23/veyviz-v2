import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

const CERT_DIR = process.env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';
const CA_FILE =
  process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || `${CERT_DIR}/internal-http-ca.crt`;

export function createTopologyClient(): ClientProxy {
  const host = readFirstEnv(['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST']) ?? 'topology-service';
  const port = readFirstNumberEnv(['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT']) ?? 7001;
  return ClientProxyFactory.create({
    transport: Transport.TCP,
    options: {
      host,
      port,
      tlsOptions: buildClientTlsOptions(host),
    },
  });
}

export function buildDeviceIdentityServerTlsOptions(): ConnectionOptions | undefined {
  if (!isTlsEnabled(['DEVICE_IDENTITY_SERVICE_TLS_ENABLED', 'DEVICE_IDENTITY_TLS_ENABLED'])) {
    return undefined;
  }
  const certFile = `${CERT_DIR}/device-identity-service.crt`;
  const keyFile = `${CERT_DIR}/device-identity-service.key`;
  if (!existsSync(certFile) || !existsSync(keyFile)) {
    throw new Error(
      `Internal service TLS assets are missing for device-identity-service: ${certFile}, ${keyFile}`,
    );
  }
  return {
    cert: readFileSync(certFile),
    key: readFileSync(keyFile),
    minVersion: 'TLSv1.2',
    requestCert: false,
    rejectUnauthorized: false,
  };
}

function buildClientTlsOptions(servername: string): ConnectionOptions | undefined {
  if (!isTlsEnabled(['TOPOLOGY_SERVICE_TLS_ENABLED', 'TOPOLOGY_TLS_ENABLED'])) {
    return undefined;
  }
  if (!existsSync(CA_FILE)) {
    throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing or unreadable: ${CA_FILE}`);
  }
  return {
    ca: [readFileSync(CA_FILE)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}

function isTlsEnabled(serviceKeys: string[]) {
  const value =
    readFirstEnv([...serviceKeys, 'INTERNAL_SERVICE_TLS_ENABLED'])?.toLowerCase() ?? 'true';
  return value !== 'false' && value !== '0' && value !== 'off';
}

function readFirstEnv(keys: string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

function readFirstNumberEnv(keys: string[]) {
  for (const key of keys) {
    const parsed = Number(process.env[key]?.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}
