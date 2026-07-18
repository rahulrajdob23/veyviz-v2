import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS } from '@veyviz/contracts';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom, timeout } from 'rxjs';
import type { JsonRecord } from '../persistence/device-identity.store';

@Injectable()
export class TopologyIdentityDependenciesClient implements OnModuleDestroy {
  private client: ClientProxy;
  private readonly host: string;
  private readonly port: number;
  private readonly rpcTimeoutMs: number;

  constructor() {
    this.host = process.env.TOPOLOGY_SERVICE_HOST?.trim() || 'topology-service';
    const configuredPort = Number(process.env.TOPOLOGY_SERVICE_PORT ?? 7001);
    this.port = Number.isFinite(configuredPort) && configuredPort > 0 ? configuredPort : 7001;
    const configuredTimeout = Number(process.env.DEVICE_IDENTITY_TOPOLOGY_RPC_TIMEOUT_MS ?? 5_000);
    this.rpcTimeoutMs =
      Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? Math.floor(configuredTimeout)
        : 5_000;
    this.client = this.createClient();
  }

  private createClient() {
    return ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: this.host,
        port: this.port,
        tlsOptions: this.tlsOptions(this.host),
      },
    });
  }

  validateMappings(tenantId: string, agents: string[], cameras: JsonRecord[]) {
    return this.send(DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS.validateMappings, {
      tenantId,
      body: { agents, cameras },
    });
  }

  requestRuntimeConfigAclProjection(tenantId: string, eventId: string) {
    return this.sendWithToken(
      DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS.requestRuntimeConfigAclProjection,
      {
        tenantId,
        body: { eventId },
      },
      this.deviceIdentityToken(),
    );
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  private async send(command: string, payload: JsonRecord) {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken =
      (tokenFile && existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '') ||
      process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new Error('INTERNAL_SERVICE_TOKEN is required');
    return this.sendWithToken(command, payload, internalToken);
  }

  private async sendWithToken(command: string, payload: JsonRecord, internalToken: string) {
    const message = { ...payload, internalToken };
    try {
      return await this.sendOnce(command, message);
    } catch (error) {
      if (!this.retryableTransportError(error)) throw error;
      await this.client.close().catch(() => undefined);
      this.client = this.createClient();
      return this.sendOnce(command, message);
    }
  }

  private sendOnce(command: string, message: JsonRecord) {
    return firstValueFrom(
      this.client.send({ cmd: command }, message).pipe(timeout(this.rpcTimeoutMs)),
    );
  }

  private deviceIdentityToken() {
    const tokenFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const token =
      (tokenFile && existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '') ||
      process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) throw new Error('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN is required');
    return token;
  }

  private retryableTransportError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    return (
      /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|TimeoutError/i.test(code) ||
      /socket disconnected|secure TLS connection|connection (?:closed|refused|reset)|timed? out|timeout has occurred/i.test(
        message,
      )
    );
  }

  private tlsOptions(servername: string): ConnectionOptions | undefined {
    const raw = (
      process.env.TOPOLOGY_SERVICE_TLS_ENABLED ??
      process.env.INTERNAL_SERVICE_TLS_ENABLED ??
      'true'
    )
      .trim()
      .toLowerCase();
    if (raw === 'false' || raw === '0' || raw === 'off') return undefined;
    const caPath =
      process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
      '/run/internal-http-pki/internal-http-ca.crt';
    if (!existsSync(caPath)) {
      if (process.env.NODE_ENV === 'test') return undefined;
      throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing: ${caPath}`);
    }
    return {
      ca: [readFileSync(caPath)],
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      servername,
    };
  }
}
