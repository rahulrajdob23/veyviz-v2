import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { PolicyAuditModule } from './policy-audit.module';

const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_HTTP_PORT = 3000;
const DEFAULT_TCP_PORT = 7001;

export function resolvePolicyAuditHttpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host = env.HOST?.trim() || DEFAULT_HOST;
  const port = Number(env.PORT?.trim() || DEFAULT_HTTP_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_HTTP_PORT,
  };
}

export function resolvePolicyAuditTcpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host = env.POLICY_AUDIT_HOST?.trim() || env.HOST?.trim() || DEFAULT_HOST;
  const port = Number(env.POLICY_AUDIT_PORT?.trim() || DEFAULT_TCP_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_TCP_PORT,
  };
}

export async function bootstrapPolicyAuditService(
  env: NodeJS.ProcessEnv = process.env,
): Promise<INestApplication> {
  const http = resolvePolicyAuditHttpBinding(env);
  const tcp = resolvePolicyAuditTcpBinding(env);
  const app = await NestFactory.create(PolicyAuditModule, {
    logger: ['error', 'warn', 'log'],
  });

  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.TCP,
    options: {
      host: tcp.host,
      port: tcp.port,
    },
  });

  await app.startAllMicroservices();
  await app.listen(http.port, http.host);
  return app;
}

if (require.main === module) {
  void bootstrapPolicyAuditService();
}
