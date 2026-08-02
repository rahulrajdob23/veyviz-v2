import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import type { RequestUser } from '../../auth/types';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds, requireTenant } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import type { InternalAuthContext } from '../../common/request-principal';

type AgentsListMessage = InternalMessage & {
  tenantId: string;
  query: Record<string, unknown>;
  authContext?: InternalAuthContext;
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

  list(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const principalIds = getPrincipalIds(user);
    const payload: AgentsListMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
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
    return this.topologyClient.send<unknown>({ cmd: 'agents.list' }, payload);
  }

  register(input: Record<string, unknown>, tenantId: string) {
    const payload: AgentsCommandMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      body: input,
    }) as AgentsCommandMessage;
    return this.topologyClient.send<unknown>({ cmd: 'agents.create' }, payload);
  }

  remove(id: string, tenantId: string) {
    const payload: AgentsCommandMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      id,
    }) as AgentsCommandMessage;
    return this.topologyClient.send<unknown>({ cmd: 'agents.delete' }, payload);
  }

  health(thresholdMs?: number | string, tenantId?: string) {
    const normalizedTenantId = requireTenant(tenantId);
    const payload: AgentsCommandMessage = withInternalToken({
      tenantId: normalizedTenantId,
      thresholdMs,
    }) as AgentsCommandMessage;
    return this.analyticsClient.send<unknown>(
      { cmd: 'agents.health' },
      payload,
    );
  }
}
