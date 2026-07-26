import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { LegalModule } from './legal.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

function readFirstEnv(keys: string[]) {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

function readFirstNumberEnv(keys: string[], fallback: number) {
  for (const key of keys) {
    const raw = process.env[key]?.trim();
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

function requireInternalServiceToken() {
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = filePath
    ? readFileSync(filePath, 'utf8').trim()
    : process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) throw new Error('INTERNAL_SERVICE_TOKEN is required for legal service.');
  process.env.INTERNAL_SERVICE_TOKEN = token;
}

async function bootstrap() {
  requireInternalServiceToken();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(LegalModule, {
    transport: Transport.TCP,
    options: {
      host: readFirstEnv(['LEGAL_HOST']) ?? '0.0.0.0',
      port: readFirstNumberEnv(['LEGAL_SERVICE_PORT', 'LEGAL_PORT'], 7007),
    },
  });
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
}

void bootstrap();
