import type { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { readInternalServiceToken } from './internal-auth';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

type BootstrapOptions = {
  serviceLabel: string;
  hostEnvKeys: string[];
  portEnvKeys: string[];
  defaultPort: number;
  tlsCertName: string;
  tlsEnabledEnvKeys: string[];
};

export async function bootstrapMicroservice(moduleClass: Type<unknown>, options: BootstrapOptions) {
  readInternalServiceToken();
  const host = readFirstEnv(options.hostEnvKeys) ?? '0.0.0.0';
  const port = readFirstNumberEnv(options.portEnvKeys) ?? options.defaultPort;
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(moduleClass, {
    transport: Transport.TCP,
    options: {
      host,
      port,
      tlsOptions: serverTlsOptions(options.tlsCertName, options.tlsEnabledEnvKeys),
    },
  });
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
  return app;
}

function serverTlsOptions(
  certName: string,
  tlsEnabledEnvKeys: string[],
): ConnectionOptions | undefined {
  if (!tlsEnabled(tlsEnabledEnvKeys)) return undefined;
  const certDir = process.env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';
  const certPath = `${certDir}/${certName}.crt`;
  const keyPath = `${certDir}/${certName}.key`;
  if (!existsSync(certPath) || !existsSync(keyPath)) {
    throw new Error(`Internal service TLS assets are missing: ${certPath}, ${keyPath}`);
  }
  return {
    cert: readFileSync(certPath),
    key: readFileSync(keyPath),
    minVersion: 'TLSv1.2',
    requestCert: false,
    rejectUnauthorized: false,
  };
}

function tlsEnabled(keys: string[]) {
  for (const key of [...keys, 'INTERNAL_SERVICE_TLS_ENABLED']) {
    const value = process.env[key]?.trim().toLowerCase();
    if (value) return !['false', '0', 'off'].includes(value);
  }
  return true;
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
    const value = Number(process.env[key]?.trim());
    if (Number.isFinite(value) && value > 0 && value <= 65_535) return value;
  }
  return undefined;
}
