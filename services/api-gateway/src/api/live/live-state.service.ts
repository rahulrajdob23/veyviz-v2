import { Injectable, Logger } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { withInternalToken } from '../../common/internal-payload';
import type { InternalMessage } from '../../common/internal-payload';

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

  async upsert(body: Record<string, unknown>) {
    const tenantId =
      typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    if (!tenantId) {
      throw new Error('tenantId is required for live-state forwarding.');
    }
    const payload: LiveStateMessage = withInternalToken({
      tenantId,
      body,
    }) as LiveStateMessage;
    const result = await firstValueFrom(
      this.analyticsClient.send<unknown>({ cmd: 'live_state.upsert' }, payload),
    );
    this.logger.debug(
      `live state upsert request processed for ${body?.['agentId']}/${body?.['cameraId']}`,
    );
    return result;
  }
}
