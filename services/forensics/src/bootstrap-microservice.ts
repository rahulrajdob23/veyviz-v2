import { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';
import { assertInternalServiceJwtConfig } from './domains/internal-service-jwt';

type BootstrapOptions = {
  serviceLabel: string;
  hostEnvKeys: string[];
  portEnvKeys: string[];
  defaultHost?: string;
  defaultPort?: number;
  tlsCertName: string;
  tlsEnabledEnvKeys?: string[];
};

const DEFAULT_INTERNAL_SERVICE_CERT_DIR =
  process.env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';

export async function bootstrapMicroservice(moduleClass: Type<unknown>, options: BootstrapOptions) {
  assertInternalServiceJwtConfig(options.serviceLabel);
  const host = readFirstEnv(options.hostEnvKeys) ?? options.defaultHost ?? '0.0.0.0';
  const port = readFirstNumberEnv(options.portEnvKeys) ?? options.defaultPort ?? 7001;

  const app = await NestFactory.createMicroservice<MicroserviceOptions>(moduleClass, {
    transport: Transport.TCP,
    options: {
      host,
      port,
      tlsOptions: buildInternalServiceServerTlsOptions(
        options.tlsCertName,
        options.tlsEnabledEnvKeys,
      ),
    },
  });

  // Must be registered on the microservice, not on an HTTP app: Nest's default
  // RPC filter rewrites every thrown status to the literal string 'error', so
  // an owner's 400/403/404 reaches the gateway as a 500 without this.
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
}

function buildInternalServiceServerTlsOptions(
  certName: string,
  tlsEnabledEnvKeys: string[] = [],
): ConnectionOptions | undefined {
  if (!isTlsEnabled(tlsEnabledEnvKeys)) {
    return undefined;
  }

  const certPath = `${DEFAULT_INTERNAL_SERVICE_CERT_DIR}/${certName}.crt`;
  const keyPath = `${DEFAULT_INTERNAL_SERVICE_CERT_DIR}/${certName}.key`;

  if (!existsSync(certPath) || !existsSync(keyPath)) {
    throw new Error(
      `Internal service TLS assets are missing for ${certName}: ${certPath}, ${keyPath}`,
    );
  }

  return {
    cert: readFileSync(certPath),
    key: readFileSync(keyPath),
    minVersion: 'TLSv1.2',
    requestCert: false,
    rejectUnauthorized: false,
  };
}

function isTlsEnabled(tlsEnabledEnvKeys: string[]) {
  const raw = readTlsEnabledEnv(tlsEnabledEnvKeys);
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function readTlsEnabledEnv(tlsEnabledEnvKeys: string[]) {
  for (const key of [...tlsEnabledEnvKeys, 'INTERNAL_SERVICE_TLS_ENABLED']) {
    const value = process.env[key]?.trim().toLowerCase();
    if (value) {
      return value;
    }
  }
  return 'true';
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
