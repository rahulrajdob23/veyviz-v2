import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { AnalyticsModule } from './modules/analytics.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

const DEFAULT_ANALYTICS_HOST = '0.0.0.0';
const DEFAULT_ANALYTICS_HTTP_PORT = 3000;
const DEFAULT_ANALYTICS_TCP_PORT = 7001;

export function resolveAnalyticsHttpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host = env.HOST?.trim() || DEFAULT_ANALYTICS_HOST;
  const port = Number(env.PORT?.trim() || DEFAULT_ANALYTICS_HTTP_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_ANALYTICS_HTTP_PORT,
  };
}

export function resolveAnalyticsTcpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host = env.ANALYTICS_HOST?.trim() || env.HOST?.trim() || DEFAULT_ANALYTICS_HOST;
  const port = Number(env.ANALYTICS_PORT?.trim() || DEFAULT_ANALYTICS_TCP_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_ANALYTICS_TCP_PORT,
  };
}

export async function bootstrapAnalyticsService(
  env: NodeJS.ProcessEnv = process.env,
): Promise<INestApplication> {
  loadInternalServiceToken(env);
  const http = resolveAnalyticsHttpBinding(env);
  const tcp = resolveAnalyticsTcpBinding(env);
  const app = await NestFactory.create(AnalyticsModule, {
    logger: ['error', 'warn', 'log'],
  });

  const rpc = app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.TCP,
    options: {
      host: tcp.host,
      port: tcp.port,
    },
  });

  rpc.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.startAllMicroservices();
  await app.listen(http.port, http.host);
  return app;
}

export function loadInternalServiceToken(env: NodeJS.ProcessEnv = process.env) {
  const tokenFile = env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (tokenFile) {
    const token = readFileSync(tokenFile, 'utf8').trim();
    if (token) {
      env.INTERNAL_SERVICE_TOKEN = token;
      return;
    }
  }

  if (!env.INTERNAL_SERVICE_TOKEN?.trim()) {
    throw new Error('INTERNAL_SERVICE_TOKEN is required for analytics-service.');
  }
}

if (require.main === module) {
  bootstrapAnalyticsService().catch((error) => {
    console.error(
      JSON.stringify({
        event: 'analytics_service_start_failed',
        error: error instanceof Error ? error.name : 'UnknownError',
      }),
    );
    process.exit(1);
  });
}
