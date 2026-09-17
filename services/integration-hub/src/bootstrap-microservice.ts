import { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

/**
 * The internal-service bootstrap `services/tenancy` runs, unchanged. Everything that decides
 * whether the socket is encrypted — env key order, cert/key file names, plaintext-when-off,
 * throw-when-assets-missing — is topology's original, and is deliberately NOT re-derived here:
 * a silent divergence in a security bootstrap is exactly the thing nobody re-reads.
 *
 * `buildInternalServiceServerTlsOptions` and `resolveBootstrapBinding` take an `env` argument
 * and are exported so the flag-off / flag-on / assets-missing branches are testable without
 * mutating the real process environment. With no `env` passed both read `process.env`.
 *
 * TCP only: the integration hub is an RPC owner. The provider-webhook intake (WI-2) arrives
 * from the outside world through the api-gateway, not through a public listener opened here.
 */
export type BootstrapOptions = {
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
  requireInternalServiceToken(options.serviceLabel);
  const binding = resolveBootstrapBinding(options);

  const app = await NestFactory.createMicroservice<MicroserviceOptions>(moduleClass, {
    transport: Transport.TCP,
    options: {
      host: binding.host,
      port: binding.port,
      tlsOptions: buildInternalServiceServerTlsOptions(
        options.tlsCertName,
        options.tlsEnabledEnvKeys,
      ),
    },
  });
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
}

export function resolveBootstrapBinding(
  options: BootstrapOptions,
  env: NodeJS.ProcessEnv = process.env,
) {
  return {
    host: readFirstEnv(options.hostEnvKeys, env) ?? options.defaultHost ?? '0.0.0.0',
    port: readFirstNumberEnv(options.portEnvKeys, env) ?? options.defaultPort ?? 7001,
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

  // Fail closed, loudly. Falling back to plaintext here would leave the listener accepting
  // unencrypted internal RPC on a cell whose values say TLS is on, and every health probe
  // would still be green — the gateway would connect over TLS, fail, and the fault would read
  // as a network problem rather than as a missing key pair.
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
