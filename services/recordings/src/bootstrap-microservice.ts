import { Type, type INestApplication, type NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

export type BootstrapOptions = {
  serviceLabel: string;
  hostEnvKeys: string[];
  portEnvKeys: string[];
  defaultHost?: string;
  defaultPort?: number;
  tlsCertName: string;
  tlsEnabledEnvKeys?: string[];
  httpHostEnvKeys?: string[];
  httpPortEnvKeys?: string[];
  defaultHttpHost?: string;
  defaultHttpPort?: number;
};

const DEFAULT_INTERNAL_SERVICE_CERT_DIR =
  process.env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';

export async function bootstrapMicroservice(
  moduleClass: Type<unknown>,
  options: BootstrapOptions,
): Promise<INestApplication> {
  requireInternalServiceToken(options.serviceLabel);
  const bindings = resolveBootstrapBindings(options);
  const tlsOptions = buildInternalServiceServerTlsOptions(
    options.tlsCertName,
    options.tlsEnabledEnvKeys,
  );
  const app = await NestFactory.create(moduleClass, {
    logger: ['error', 'warn', 'log'],
    ...(tlsOptions
      ? {
          httpsOptions: tlsOptions as unknown as NestApplicationOptions['httpsOptions'],
        }
      : {}),
  });

  const rpc = app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.TCP,
    options: {
      host: bindings.tcp.host,
      port: bindings.tcp.port,
      tlsOptions,
    },
  });

  rpc.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.startAllMicroservices();
  await app.listen(bindings.http.port, bindings.http.host);
  return app;
}

export function resolveBootstrapBindings(
  options: BootstrapOptions,
  env: NodeJS.ProcessEnv = process.env,
) {
  return {
    tcp: {
      host: readFirstEnv(options.hostEnvKeys, env) ?? options.defaultHost ?? '0.0.0.0',
      port: readFirstNumberEnv(options.portEnvKeys, env) ?? options.defaultPort ?? 7001,
    },
    http: {
      host:
        readFirstEnv(options.httpHostEnvKeys ?? [], env) ?? options.defaultHttpHost ?? '0.0.0.0',
      port:
        readFirstNumberEnv(options.httpPortEnvKeys ?? [], env) ?? options.defaultHttpPort ?? 3000,
    },
  };
}

export function buildInternalServiceServerTlsOptions(
  certName: string,
  tlsEnabledEnvKeys: string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): ConnectionOptions | undefined {
  if (!isTlsEnabled(tlsEnabledEnvKeys, env)) {
    return undefined;
  }

  const certDir = env.INTERNAL_SERVICE_CERT_DIR?.trim() || DEFAULT_INTERNAL_SERVICE_CERT_DIR;
  const certPath = `${certDir}/${certName}.crt`;
  const keyPath = `${certDir}/${certName}.key`;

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

function isTlsEnabled(tlsEnabledEnvKeys: string[], env: NodeJS.ProcessEnv) {
  const raw = readTlsEnabledEnv(tlsEnabledEnvKeys, env);
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function readTlsEnabledEnv(tlsEnabledEnvKeys: string[], env: NodeJS.ProcessEnv) {
  for (const key of [...tlsEnabledEnvKeys, 'INTERNAL_SERVICE_TLS_ENABLED']) {
    const value = env[key]?.trim().toLowerCase();
    if (value) {
      return value;
    }
  }
  return 'true';
}

function requireInternalServiceToken(serviceLabel: string) {
  const token = readFirstSecretEnv(['INTERNAL_SERVICE_TOKEN_FILE'], ['INTERNAL_SERVICE_TOKEN']);
  if (!token) {
    throw new Error(`INTERNAL_SERVICE_TOKEN is required for ${serviceLabel}.`);
  }
  process.env.INTERNAL_SERVICE_TOKEN = token;
  return token;
}

function readFirstSecretEnv(fileKeys: string[], valueKeys: string[]) {
  for (const key of fileKeys) {
    const filePath = process.env[key]?.trim();
    if (!filePath) continue;
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) return value;
  }
  return readFirstEnv(valueKeys);
}

function readFirstEnv(keys: string[], env: NodeJS.ProcessEnv = process.env) {
  for (const key of keys) {
    const value = env[key]?.trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function readFirstNumberEnv(keys: string[], env: NodeJS.ProcessEnv = process.env) {
  for (const key of keys) {
    const raw = env[key]?.trim();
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
