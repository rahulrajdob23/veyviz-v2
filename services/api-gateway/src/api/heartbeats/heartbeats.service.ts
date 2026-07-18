import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';

type InternalMessage = {
  internalToken?: string;
};

type HeartbeatCommandMessage = InternalMessage & {
  tenantId: string;
  body: Record<string, unknown>;
};

@Injectable()
export class HeartbeatsService {
  private readonly analyticsClient: ClientProxy;

  constructor() {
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

  async ingest(tenantId: string, body: Record<string, unknown>) {
    const requestTenantId = tenantId?.trim();
    if (!requestTenantId) {
      throw new UnauthorizedException('request tenantId is required');
    }

    const sourceTenantId =
      typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    if (!sourceTenantId) {
      throw new UnauthorizedException('machine telemetry tenantId is required');
    }
    if (sourceTenantId !== requestTenantId) {
      throw new UnauthorizedException('machine telemetry tenant mismatch');
    }

    const payload: HeartbeatCommandMessage = this.withInternalToken({
      tenantId: sourceTenantId,
      body,
    }) as HeartbeatCommandMessage;
    return firstValueFrom(
      this.analyticsClient.send({ cmd: 'agents.heartbeats.ingest' }, payload),
    );
  }
}
