import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { PolicyAuditModule } from './policy-audit.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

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

  const rpc = app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.TCP,
    options: {
      host: tcp.host,
      port: tcp.port,
      tlsOptions: loadPolicyAuditTlsOptions(env),
    },
  });

  rpc.useGlobalFilters(new HttpRpcExceptionFilter());

  await app.startAllMicroservices();
  await app.listen(http.port, http.host);
  return app;
}

export function loadPolicyAuditTlsOptions(env: NodeJS.ProcessEnv = process.env) {
  const enabled = (
    env.POLICY_AUDIT_SERVICE_TLS_ENABLED ??
    env.INTERNAL_SERVICE_TLS_ENABLED ??
    'true'
  )
    .trim()
    .toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;

  const certDir = env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki';
  const certPath = `${certDir}/policy-audit-service.crt`;
  const keyPath = `${certDir}/policy-audit-service.key`;
  if (!existsSync(certPath) || !existsSync(keyPath)) {
    throw new Error(`policy-audit internal TLS assets are missing: ${certPath}, ${keyPath}`);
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
  void bootstrapPolicyAuditService();
}
