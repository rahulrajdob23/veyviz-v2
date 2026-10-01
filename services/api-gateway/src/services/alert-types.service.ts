import { HttpException, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import type { AlertTypeDefinition } from '@veyviz/shared';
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
import { withInternalToken } from '../common/internal-payload';
import { requireTenant } from '../common/request-principal';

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
  ): Promise<AlertTypeDefinition[]> {
    const resolvedTenantId = requireTenant(tenantId);
    return this.sendAlertTypesRpc<AlertTypeDefinition[]>(
      'alert-types.list',
      resolvedTenantId,
      withInternalToken({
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
    const resolvedTenantId = requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.create',
      resolvedTenantId,
      withInternalToken({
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
    const resolvedTenantId = requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.load-defaults',
      resolvedTenantId,
      withInternalToken({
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
    const resolvedTenantId = requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.update',
      resolvedTenantId,
      withInternalToken({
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
    const resolvedTenantId = requireTenant(tenantId);
    return this.sendAlertTypesRpc(
      'alert-types.delete',
      resolvedTenantId,
      withInternalToken({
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
}
