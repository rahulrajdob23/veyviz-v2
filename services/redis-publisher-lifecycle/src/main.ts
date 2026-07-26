import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { RedisPublisherLifecycleModule } from './redis-publisher-lifecycle.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

export function resolveRedisPublisherLifecycleBinding(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.REDIS_PUBLISHER_LIFECYCLE_PORT?.trim() || 7013);
  return {
    host: env.REDIS_PUBLISHER_LIFECYCLE_HOST?.trim() || env.HOST?.trim() || '0.0.0.0',
    port: Number.isFinite(port) && port > 0 ? port : 7013,
  };
}

export async function bootstrapRedisPublisherLifecycle() {
  const binding = resolveRedisPublisherLifecycleBinding();
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(
    RedisPublisherLifecycleModule,
    {
      transport: Transport.TCP,
      options: { ...binding, tlsOptions: buildTlsOptions() },
    },
  );
  app.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.listen();
  return app;
}

function buildTlsOptions() {
  const enabled = (process.env.INTERNAL_SERVICE_TLS_ENABLED ?? 'true').trim().toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;
  const certDir = process.env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';
  const certPath = `${certDir}/redis-publisher-lifecycle-service.crt`;
  const keyPath = `${certDir}/redis-publisher-lifecycle-service.key`;
  if (!existsSync(certPath) || !existsSync(keyPath)) {
    throw new Error(`redis publisher lifecycle TLS assets are missing: ${certPath}, ${keyPath}`);
  }
  return {
    cert: readFileSync(certPath),
    key: readFileSync(keyPath),
    minVersion: 'TLSv1.2' as const,
    requestCert: false,
    rejectUnauthorized: false,
  };
}

if (require.main === module) void bootstrapRedisPublisherLifecycle();
