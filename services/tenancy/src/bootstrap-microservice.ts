import { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

/**
 * The same internal-service bootstrap `services/topology`, `services/alerts` and
 * `services/watchlist` run (those three files are byte-identical), with two deliberate
 * differences, both noted here because a silent divergence in a security bootstrap is exactly the
 * thing nobody re-reads:
 *
 * 1. `buildInternalServiceServerTlsOptions` and `resolveBootstrapBinding` take an `env` argument
 *    and are exported, so the flag-off / flag-on / assets-missing branches are testable without
 *    mutating the real process environment. That is copied from `services/recordings`, the one
 *    copy in this repo that has a spec. Behaviour is unchanged: with no `env` passed both read
 *    `process.env`, exactly as topology's private versions do.
 * 2. TCP only. Tenancy is a pure RPC owner with no HTTP surface, so this keeps topology's
 *    `NestFactory.createMicroservice` shape rather than recordings' hybrid HTTP+TCP app.
 *
 * Everything that decides whether the socket is encrypted — the env key order, the cert/key file
 * names, the plaintext-when-off semantics and the throw-when-assets-missing rule — is topology's,
 * unchanged.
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

  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    moduleClass,
    buildMicroserviceOptions(options),
  );
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
}

/**
 * The exact object handed to `NestFactory.createMicroservice` above.
 *
 * It exists as a separate exported function so the shipped configuration is the tested
 * configuration. The previous spec rebuilt an equivalent object itself, which meant deleting
 * `tlsOptions` from the bootstrap left every test green while the listener silently went back to
 * plaintext.
 */
export function buildMicroserviceOptions(
  options: BootstrapOptions,
  env: NodeJS.ProcessEnv = process.env,
): MicroserviceOptions {
  const binding = resolveBootstrapBinding(options, env);
  return {
    transport: Transport.TCP,
    options: {
      host: binding.host,
      port: binding.port,
      tlsOptions: buildInternalServiceServerTlsOptions(
        options.tlsCertName,
        options.tlsEnabledEnvKeys,
        env,
      ),
    },
  };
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
  // unencrypted internal RPC on a cell whose values say TLS is on, and every health probe would
  // still be green — the gateway would connect over TLS, fail, and the fault would read as a
  // network problem rather than as a missing key pair.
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

/**
 * File first, then the plain value. The CSI mount is the production path and must win: a stale
 * `INTERNAL_SERVICE_TOKEN` left in a ConfigMap would otherwise silently outrank the rotated
 * secret and every internal call would start failing authentication.
 */
export function resolveInternalServiceToken(
  serviceLabel: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const token = readFirstSecretEnv(
    ['INTERNAL_SERVICE_TOKEN_FILE'],
    ['INTERNAL_SERVICE_TOKEN'],
    env,
  );
  if (!token) {
    throw new Error(`INTERNAL_SERVICE_TOKEN is required for ${serviceLabel}.`);
  }
  return token;
}

function requireInternalServiceToken(serviceLabel: string) {
  const token = resolveInternalServiceToken(serviceLabel);
  process.env.INTERNAL_SERVICE_TOKEN = token;
  return token;
}

function readFirstSecretEnv(
  fileKeys: string[],
  valueKeys: string[],
  env: NodeJS.ProcessEnv = process.env,
) {
  for (const key of fileKeys) {
    const filePath = env[key]?.trim();
    if (!filePath) continue;
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) return value;
  }
  return readFirstEnv(valueKeys, env);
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
