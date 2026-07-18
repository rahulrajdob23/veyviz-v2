import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import type { RequestUser } from '../../auth/types';

type InternalMessage = {
  internalToken?: string;
};

type AgentsListMessage = InternalMessage & {
  tenantId: string;
  query: Record<string, unknown>;
  authContext?: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
  };
};

type AgentsCommandMessage = InternalMessage & {
  tenantId?: string;
  id?: string;
  body?: Record<string, unknown>;
  thresholdMs?: number | string;
};

@Injectable()
export class AgentsService {
  private readonly topologyClient: ClientProxy;
  private readonly analyticsClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
    this.analyticsClient = createInternalTcpClient({
      hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
      portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
    });
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }

    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  list(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const principalIds = this.getPrincipalIds(user);
    const payload: AgentsListMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      query,
      authContext:
        principalIds.length > 0
          ? {
              principalType: user?.principalType ?? 'user',
              principalIds,
              permissionId: 'topology.agents.read',
              sourceIp: sourceIp?.trim() || undefined,
            }
          : undefined,
    }) as AgentsListMessage;
    return this.topologyClient.send({ cmd: 'agents.list' }, payload);
  }

  register(input: Record<string, unknown>, tenantId: string) {
    const payload: AgentsCommandMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      body: input,
    }) as AgentsCommandMessage;
    return this.topologyClient.send({ cmd: 'agents.create' }, payload);
  }

  remove(id: string, tenantId: string) {
    const payload: AgentsCommandMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      id,
    }) as AgentsCommandMessage;
    return this.topologyClient.send({ cmd: 'agents.delete' }, payload);
  }

  health(thresholdMs?: number | string, tenantId?: string) {
    const normalizedTenantId = this.requireTenant(tenantId);
    const payload: AgentsCommandMessage = this.withInternalToken({
      tenantId: normalizedTenantId,
      thresholdMs,
    }) as AgentsCommandMessage;
    return this.analyticsClient.send({ cmd: 'agents.health' }, payload);
  }

  private requireTenant(tenantId?: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
  }

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }
}
