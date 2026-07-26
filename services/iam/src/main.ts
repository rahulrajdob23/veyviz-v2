import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { IamModule } from './iam.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

export async function bootstrapIamService() {
  loadInternalToken();
  const tlsOptions = loadTlsOptions();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(IamModule, {
    transport: Transport.TCP,
    options: {
      host: process.env.IAM_HOST?.trim() || '0.0.0.0',
      port: Number(process.env.IAM_PORT?.trim() || 7013),
      tlsOptions,
    },
  });
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
  return app;
}

function loadInternalToken() {
  const file = process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = file
    ? readFileSync(file, 'utf8').trim()
    : process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) throw new Error('IAM_INTERNAL_SERVICE_TOKEN is required for iam service.');
  process.env.IAM_INTERNAL_SERVICE_TOKEN = token;
}

export function loadTlsOptions() {
  const enabled = (
    process.env.IAM_SERVICE_TLS_ENABLED ??
    process.env.INTERNAL_SERVICE_TLS_ENABLED ??
    'true'
  )
    .trim()
    .toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;
  const dir = process.env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';
  const cert = `${dir}/iam-service.crt`;
  const key = `${dir}/iam-service.key`;
  if (!existsSync(cert) || !existsSync(key))
    throw new Error(`iam internal TLS assets are missing: ${cert}, ${key}`);
  return {
    cert: readFileSync(cert),
    key: readFileSync(key),
    minVersion: 'TLSv1.2' as const,
    requestCert: false,
    rejectUnauthorized: false,
  };
}

if (require.main === module) void bootstrapIamService();
