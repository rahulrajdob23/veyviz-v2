import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { OperationsLedgerModule } from './operations-ledger.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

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

export async function bootstrapOperationsLedgerService(
  env: NodeJS.ProcessEnv = process.env,
): Promise<INestApplication> {
  const { host, port } = resolveOperationsLedgerHttpBinding(env);
  const tcp = resolveOperationsLedgerTcpBinding(env);
  const app = await NestFactory.create(OperationsLedgerModule, {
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
  await app.listen(port, host);
  return app;
}

if (require.main === module) {
  void bootstrapOperationsLedgerService();
}
