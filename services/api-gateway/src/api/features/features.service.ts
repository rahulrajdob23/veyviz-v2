import { BadRequestException, Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';

type InternalMessage = {
  internalToken?: string;
};

type ForwardMessage = InternalMessage & {
  tenantId: string;
  payload?: Record<string, unknown>;
  id?: string;
};

@Injectable()
export class FeaturesService {
  private readonly alertsClient: ClientProxy;

  constructor() {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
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

  list(tenantId: string) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const payload: ForwardMessage = this.withInternalToken({
      tenantId: resolvedTenantId,
    });
    return this.alertsClient.send({ cmd: 'features.list' }, payload);
  }

  create(tenantId: string, payload: Record<string, unknown>) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const message: ForwardMessage = this.withInternalToken({
      tenantId: resolvedTenantId,
      payload,
    });
    return this.alertsClient.send({ cmd: 'features.create' }, message);
  }

  delete(tenantId: string, id: string) {
    const resolvedTenantId = this.requireTenant(tenantId);
    const resolvedId = id?.trim();
    if (!resolvedId) {
      throw new BadRequestException('id is required');
    }

    const message: ForwardMessage = this.withInternalToken({
      tenantId: resolvedTenantId,
      id: resolvedId,
    });
    return this.alertsClient.send({ cmd: 'features.delete' }, message);
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return resolvedTenantId;
  }
}
