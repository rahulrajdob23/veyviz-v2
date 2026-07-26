import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { DeviceIdentityModule } from './device-identity.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

function readFirstEnv(keys: readonly string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

function readFirstNumberEnv(keys: readonly string[], fallback: number) {
  for (const key of keys) {
    const raw = process.env[key]?.trim();
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

export async function bootstrapDeviceIdentityService() {
  requireRuntimeTokens();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(DeviceIdentityModule, {
    transport: Transport.TCP,
    options: {
      host: readFirstEnv(['DEVICE_IDENTITY_HOST', 'HOST']) ?? '0.0.0.0',
      port: readFirstNumberEnv(['DEVICE_IDENTITY_SERVICE_PORT', 'DEVICE_IDENTITY_PORT'], 7012),
      tlsOptions: buildTlsOptions(),
    },
  });
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
  return app;
}

export function requireRuntimeTokens() {
  requireToken(
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
    'device-identity',
  );
  requireToken(
    'IAM_INTERNAL_SERVICE_TOKEN',
    'IAM_INTERNAL_SERVICE_TOKEN_FILE',
    'device runtime authorization',
  );
}

function requireToken(valueKey: string, fileKey: string, dependency: string) {
  const filePath = process.env[fileKey]?.trim();
  if (filePath) {
    if (!existsSync(filePath)) {
      throw new Error(`${fileKey} does not exist for ${dependency}.`);
    }
    const token = readFileSync(filePath, 'utf8').trim();
    if (!token) throw new Error(`${fileKey} is empty for ${dependency}.`);
    process.env[valueKey] = token;
    return;
  }
  if (!process.env[valueKey]?.trim()) {
    throw new Error(`${valueKey} is required for ${dependency}.`);
  }
}

function buildTlsOptions() {
  const raw = (
    process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED ??
    process.env.DEVICE_IDENTITY_TLS_ENABLED ??
    process.env.INTERNAL_SERVICE_TLS_ENABLED ??
    'true'
  )
    .trim()
    .toLowerCase();
  if (raw === 'false' || raw === '0' || raw === 'off') return undefined;
  const certDir = process.env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';
  const certPath = `${certDir}/device-identity-service.crt`;
  const keyPath = `${certDir}/device-identity-service.key`;
  if (!existsSync(certPath) || !existsSync(keyPath)) {
    throw new Error(`device-identity internal TLS assets are missing: ${certPath}, ${keyPath}`);
  }
  return {
    cert: readFileSync(certPath),
    key: readFileSync(keyPath),
    minVersion: 'TLSv1.2' as const,
    requestCert: false,
    rejectUnauthorized: false,
  };
}

if (require.main === module) {
  void bootstrapDeviceIdentityService();
}
