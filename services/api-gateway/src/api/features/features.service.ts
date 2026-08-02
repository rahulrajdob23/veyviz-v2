import { BadRequestException, Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { withInternalToken } from '../../common/internal-payload';
import type { InternalMessage } from '../../common/internal-payload';

type ForwardMessage = InternalMessage & {
  tenantId: string;
  payload?: Record<string, unknown>;
  id?: string;
};

@Injectable()
export class FeaturesService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  list(tenantId: string) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const payload: ForwardMessage = withInternalToken({
      tenantId: resolvedTenantId,
    });
    return this.topologyClient.send<unknown>({ cmd: 'features.list' }, payload);
  }

  create(tenantId: string, payload: Record<string, unknown>) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const message: ForwardMessage = withInternalToken({
      tenantId: resolvedTenantId,
      payload,
    });
    return this.topologyClient.send<unknown>(
      { cmd: 'features.create' },
      message,
    );
  }

  delete(tenantId: string, id: string) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const resolvedId = id?.trim();
    if (!resolvedId) {
      throw new BadRequestException('id is required');
    }

    const message: ForwardMessage = withInternalToken({
      tenantId: resolvedTenantId,
      id: resolvedId,
    });
    return this.topologyClient.send<unknown>(
      { cmd: 'features.delete' },
      message,
    );
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return resolvedTenantId;
  }
}
