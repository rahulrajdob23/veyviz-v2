import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import type { MicroserviceOptions } from '@nestjs/microservices';
import { OperationsLedgerModule } from './operations-ledger.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';
import { LedgerTicketingTcpServer, resolveLedgerTicketingTlsPort } from './ticketing-ledger-transport';
import { readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

const DEFAULT_OPERATIONS_LEDGER_HOST = '0.0.0.0';
const DEFAULT_OPERATIONS_LEDGER_HTTP_PORT = 3000;
const DEFAULT_OPERATIONS_LEDGER_TCP_PORT = 7001;

export function resolveOperationsLedgerHttpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host = env.HOST?.trim() || DEFAULT_OPERATIONS_LEDGER_HOST;
  const port = Number(env.PORT?.trim() || DEFAULT_OPERATIONS_LEDGER_HTTP_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_OPERATIONS_LEDGER_HTTP_PORT,
  };
}

export function resolveOperationsLedgerTcpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host =
    env.OPERATIONS_LEDGER_HOST?.trim() || env.HOST?.trim() || DEFAULT_OPERATIONS_LEDGER_HOST;
  const port = Number(env.OPERATIONS_LEDGER_PORT?.trim() || DEFAULT_OPERATIONS_LEDGER_TCP_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_OPERATIONS_LEDGER_TCP_PORT,
  };
}

export function resolveOperationsLedgerTlsOptions(env: NodeJS.ProcessEnv = process.env): ConnectionOptions | undefined {
  const flag = [env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED, env.OPERATIONS_LEDGER_TLS_ENABLED, env.INTERNAL_SERVICE_TLS_ENABLED]
    .map(value => value?.trim().toLowerCase()).find(Boolean) ?? 'false';
  if (['false', '0', 'off'].includes(flag)) return undefined;
  return readLedgerTlsAssets(env);
}

function readLedgerTlsAssets(
  env: NodeJS.ProcessEnv,
  directory = env.INTERNAL_SERVICE_CERT_DIR?.trim() || '/run/internal-http-pki',
): ConnectionOptions {
  return {
    cert: readFileSync(`${directory}/operations-ledger-service.crt`),
    key: readFileSync(`${directory}/operations-ledger-service.key`),
    minVersion: 'TLSv1.2',
  };
}

export async function bootstrapOperationsLedgerService(
  env: NodeJS.ProcessEnv = process.env,
): Promise<INestApplication> {
  const { host, port } = resolveOperationsLedgerHttpBinding(env);
  const tcp = resolveOperationsLedgerTcpBinding(env);
  const tlsOptions = resolveOperationsLedgerTlsOptions(env);
  const ticketingPort = resolveLedgerTicketingTlsPort(env.OPERATIONS_LEDGER_TICKETING_TLS_PORT, tcp.port, port);
  const ticketing = ticketingPort === undefined ? undefined : new LedgerTicketingTcpServer({
    host: tcp.host, port: ticketingPort,
    tlsOptions: readLedgerTlsAssets(env, env.OPERATIONS_LEDGER_TICKETING_TLS_CERT_DIR?.trim() || undefined),
  }, 'ticketing');
  const app = await NestFactory.create(OperationsLedgerModule, {
    logger: ['error', 'warn', 'log'],
  });
  const primaryOptions = { ...tcp, tlsOptions };
  const rpc = app.connectMicroservice<MicroserviceOptions>({
    strategy: new LedgerTicketingTcpServer(primaryOptions, 'existing'),
  });
  rpc.useGlobalFilters(new HttpRpcExceptionFilter());
  if (ticketing) {
    app.connectMicroservice<MicroserviceOptions>({ strategy: ticketing }).useGlobalFilters(new HttpRpcExceptionFilter());
  }

  await app.startAllMicroservices();
  await app.listen(port, host);
  return app;
}

if (require.main === module) {
  void bootstrapOperationsLedgerService();
}
