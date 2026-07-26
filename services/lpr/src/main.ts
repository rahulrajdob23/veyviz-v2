import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { LprModule } from './lpr.module';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

const DEFAULT_LPR_HOST = '0.0.0.0';
const DEFAULT_LPR_PORT = 3000;
const DEFAULT_LPR_TCP_PORT = 7001;

export function resolveLprHttpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host = env.HOST?.trim() || DEFAULT_LPR_HOST;
  const port = Number(env.PORT?.trim() || DEFAULT_LPR_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_LPR_PORT,
  };
}

export function resolveLprTcpBinding(env: NodeJS.ProcessEnv = process.env) {
  const host = env.LPR_HOST?.trim() || env.HOST?.trim() || DEFAULT_LPR_HOST;
  const port = Number(env.LPR_PORT?.trim() || DEFAULT_LPR_TCP_PORT);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_LPR_TCP_PORT,
  };
}

export async function bootstrapLprHttpService(
  env: NodeJS.ProcessEnv = process.env,
): Promise<INestApplication> {
  const { host, port } = resolveLprHttpBinding(env);
  const tcp = resolveLprTcpBinding(env);
  const app = await NestFactory.create(LprModule, {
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
  void bootstrapLprHttpService();
}
