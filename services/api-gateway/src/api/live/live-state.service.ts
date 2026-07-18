import { Injectable, Logger } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';

type InternalMessage = {
  internalToken?: string;
};

type LiveStateMessage = InternalMessage & {
  tenantId: string;
  body: Record<string, unknown>;
};

@Injectable()
export class LiveStateService {
  private readonly analyticsClient: ClientProxy;
  private readonly logger = new Logger(LiveStateService.name);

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

  async upsert(body: Record<string, unknown>) {
    const tenantId =
      typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    if (!tenantId) {
      throw new Error('tenantId is required for live-state forwarding.');
    }
    const payload: LiveStateMessage = this.withInternalToken({
      tenantId,
      body,
    }) as LiveStateMessage;
    const result = await firstValueFrom(
      this.analyticsClient.send({ cmd: 'live_state.upsert' }, payload),
    );
    this.logger.debug(
      `live state upsert request processed for ${body?.['agentId']}/${body?.['cameraId']}`,
    );
    return result;
  }
}
