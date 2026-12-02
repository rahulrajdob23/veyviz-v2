import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS,
  TOPOLOGY_IAM_REFERENCE_COMMAND,
  type AiCameraScopeCheck,
  MeasurementWorkTopologyScopeSchema,
  MeasurementWorkTopologyProofSchema,
  MeasurementWorkDiscoveryScopeSchema,
  MeasurementWorkDiscoveryProofSchema,
  CameraMeasurementWorkSnapshotRequestSchema,
} from '@veyviz/contracts';
import { existsSync, readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import type { JsonRecord } from '../persistence/device-identity.store';
import { internalClientTlsOptions } from './internal-client-tls';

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
        tlsOptions: internalClientTlsOptions(this.host, 'TOPOLOGY_SERVICE_TLS_ENABLED'),
      },
    });
  }

  validateMappings(
    tenantId: string,
    agents: string[],
    cameras: JsonRecord[],
    aiScopeCheck?: AiCameraScopeCheck,
    resolveCanonicalCameraIds = false,
  ) {
    return this.send(DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS.validateMappings, {
      tenantId,
      body: { agents, cameras, ...(aiScopeCheck ? { aiScopeCheck } : {}),
        ...(resolveCanonicalCameraIds ? { resolveCanonicalCameraIds } : {}) },
    });
  }

  listCameraReferences(tenantId: string) {
    return this.send(TOPOLOGY_IAM_REFERENCE_COMMAND, { tenantId });
  }

  async discoverMeasurementWork(tenantId: string, registryId: string) {
    const scope = MeasurementWorkDiscoveryScopeSchema.parse({ tenantId, registryId });
    const proof = MeasurementWorkDiscoveryProofSchema.parse(await this.send(
      DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS.validateMappings,
      { tenantId, body: { measurementWorkDiscovery: scope, measurementWorkDiscoveryVersion: 2 } },
    ));
    if (proof.tenantId !== tenantId || proof.registryId !== registryId)
      throw new Error('Measurement discovery scope mismatch');
    return proof;
  }

  async validateMeasurementWork(input: { tenantId: string; registryId: string; measurementBindingIds: string[] }, requireCompleteCurrentSet = false) {
    const schema = requireCompleteCurrentSet ? CameraMeasurementWorkSnapshotRequestSchema : MeasurementWorkTopologyScopeSchema;
    const scope = schema.parse({ tenantId: input.tenantId,
      registryId: input.registryId, measurementBindingIds: input.measurementBindingIds });
    const proof = MeasurementWorkTopologyProofSchema.parse(await this.send(
      DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS.validateMappings,
      { tenantId: scope.tenantId, body: { measurementWorkScope: scope,
        ...(requireCompleteCurrentSet ? { measurementWorkCompleteCurrentSet: true } : {}) } },
    ));
    if (proof.tenantId !== scope.tenantId || proof.registryId !== scope.registryId ||
        proof.measurementBindingIds.length !== scope.measurementBindingIds.length ||
        proof.measurementBindingIds.some((id, index) => id !== scope.measurementBindingIds[index]))
      throw new Error('Measurement work proof scope mismatch');
    return proof;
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
}
