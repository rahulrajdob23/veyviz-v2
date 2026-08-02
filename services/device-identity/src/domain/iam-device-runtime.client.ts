import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  IAM_DEVICE_RUNTIME_DELETE_COMMAND,
  IAM_DEVICE_RUNTIME_RECONCILE_COMMAND,
} from '@veyviz/contracts';
import { existsSync, readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { internalClientTlsOptions } from './internal-client-tls';

@Injectable()
export class IamDeviceRuntimeClient implements OnModuleDestroy {
  private client: ClientProxy;
  private readonly host = process.env.IAM_SERVICE_HOST?.trim() || 'iam-service';
  private readonly port = positiveInt(process.env.IAM_SERVICE_PORT, 7013);
  private readonly rpcTimeoutMs = positiveInt(
    process.env.DEVICE_IDENTITY_IAM_RPC_TIMEOUT_MS,
    5_000,
  );

  constructor() {
    this.client = this.createClient();
  }

  reconcile(tenantId: string, deviceId: string, enabled = true, requestId?: string) {
    return this.send(IAM_DEVICE_RUNTIME_RECONCILE_COMMAND, {
      tenantId,
      requestId,
      body: { deviceId, enabled },
    });
  }

  delete(tenantId: string, deviceId: string, requestId?: string) {
    return this.send(IAM_DEVICE_RUNTIME_DELETE_COMMAND, {
      tenantId,
      requestId,
      body: { deviceId },
    });
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  private createClient() {
    return ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: this.host,
        port: this.port,
        tlsOptions: internalClientTlsOptions(this.host, 'IAM_SERVICE_TLS_ENABLED'),
      },
    });
  }

  private async send(command: string, payload: Record<string, unknown>) {
    const internalToken = readToken();
    const message = { ...payload, internalToken };
    try {
      return await this.sendOnce(command, message);
    } catch (error) {
      if (!retryableTransportError(error)) throw error;
      await this.client.close().catch(() => undefined);
      this.client = this.createClient();
      return this.sendOnce(command, message);
    }
  }

  private sendOnce(command: string, message: Record<string, unknown>) {
    return firstValueFrom(
      this.client.send({ cmd: command }, message).pipe(timeout(this.rpcTimeoutMs)),
    );
  }
}

function readToken() {
  const path = process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token =
    (path && existsSync(path) ? readFileSync(path, 'utf8').trim() : '') ||
    process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) throw new Error('IAM_INTERNAL_SERVICE_TOKEN is required');
  return token;
}

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function retryableTransportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  return (
    /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|TimeoutError/i.test(code) ||
    /socket disconnected|connection (?:closed|refused|reset)|timed? out|timeout has occurred/i.test(
      message,
    )
  );
}
