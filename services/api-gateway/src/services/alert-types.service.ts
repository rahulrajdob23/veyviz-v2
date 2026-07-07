import {
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import type { AlertTaxonomyEntry } from '@veyviz/shared';
import {
  CircuitBreaker,
  InternalRpcError,
  toRpcErrorEnvelope,
  type InternalRpcTraceContext,
  type RpcTimeoutPolicy,
} from '@veyviz/internal-rpc';
import { sendNestTcpInternalRpc } from '../common/internal-rpc-client';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { AlertTypesGatewayOptions } from '../api/alert-types/alert-types.service-contract';

type InternalMessage = {
  tenantId: string;
  internalToken?: string;
  [key: string]: unknown;
};

@Injectable()
export class AlertTypesService {
  private readonly alertTypesCircuitBreaker = new CircuitBreaker({
    name: 'api-gateway.alert-types',
  });

  private createAlertsClient(): ClientProxy {
    return createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
    });
  }

  async list(
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ): Promise<AlertTaxonomyEntry[]> {
    const resolvedTenantId = this.requireTenant(tenantId);
    return this.sendAlertTypesRpc<AlertTaxonomyEntry[]>(
      'alert-types.list',
      resolvedTenantId,
      this.withInternalToken({
        tenantId: resolvedTenantId,
      }),
      options?.trace,
    );
  }

  async create(
    input: Record<string, unknown>,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ) {
    const resolvedTenantId = this.requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.create',
      resolvedTenantId,
      this.withInternalToken({
        tenantId: resolvedTenantId,
        body: input,
      }),
      options?.trace,
    );
  }

  async loadDefaults(
    input: Record<string, unknown>,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ) {
    const resolvedTenantId = this.requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.load-defaults',
      resolvedTenantId,
      this.withInternalToken({
        tenantId: resolvedTenantId,
        body: input,
      }),
      options?.trace,
    );
  }

  async update(
    id: string,
    patch: Record<string, unknown>,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ) {
    const resolvedTenantId = this.requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.update',
      resolvedTenantId,
      this.withInternalToken({
        tenantId: resolvedTenantId,
        id,
        body: patch,
      }),
      options?.trace,
    );
  }

  async delete(
    id: string,
    tenantId: string,
    options?: AlertTypesGatewayOptions,
  ) {
    const resolvedTenantId = this.requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.delete',
      resolvedTenantId,
      this.withInternalToken({
        tenantId: resolvedTenantId,
        id,
      }),
      options?.trace,
    );
  }

  private async sendAlertTypesRpc<TResponse>(
    command: string,
    tenantId: string,
    payload: InternalMessage,
    trace?: InternalRpcTraceContext,
  ): Promise<TResponse> {
    const client = this.createAlertsClient();
    try {
      return await sendNestTcpInternalRpc<TResponse>(
        client,
        {
          command,
          tenantId,
          payload,
          trace,
        },
        {
          circuitBreaker: this.alertTypesCircuitBreaker,
          timeoutPolicy: this.timeoutPolicy(),
          retryBudget: {
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
      );
    } catch (error) {
      return this.throwInternalRpcEnvelope(error);
    } finally {
      await Promise.resolve(client.close?.()).catch(() => undefined);
    }
  }

  private timeoutPolicy(): RpcTimeoutPolicy {
    return {
      timeoutMs: this.readPositiveIntEnv(
        'ALERT_TYPES_INTERNAL_RPC_TIMEOUT_MS',
        3000,
      ),
      budgetName: 'api-gateway.alert-types',
    };
  }

  private throwInternalRpcEnvelope(error: unknown): never {
    if (error instanceof InternalRpcError) {
      const envelope = toRpcErrorEnvelope(error);
      throw new HttpException(
        {
          error: envelope.code,
          message: envelope.message,
          internalRpc: envelope,
        },
        envelope.statusCode,
      );
    }

    throw error;
  }

  private readPositiveIntEnv(name: string, fallback: number) {
    const raw = process.env[name]?.trim();
    const parsed = raw ? Number.parseInt(raw, 10) : fallback;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  private withInternalToken<
    T extends InternalMessage | Record<string, unknown>,
  >(payload: T) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...(payload as Record<string, unknown>),
      internalToken,
    } as T;
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
  }
}
