import { Injectable, Logger } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';

type InternalMessage = {
  internalToken?: string;
};

type LiveStateMessage = InternalMessage & {
  body: Record<string, unknown>;
};

@Injectable()
export class LiveStateService {
  private readonly alertsClient: ClientProxy;
  private readonly logger = new Logger(LiveStateService.name);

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

  async upsert(body: Record<string, unknown>) {
    const payload: LiveStateMessage = this.withInternalToken({
      body,
    }) as LiveStateMessage;
    const result = await firstValueFrom(
      this.alertsClient.send({ cmd: 'live_state.upsert' }, payload),
    );
    this.logger.debug(
      `live state upsert request processed for ${body?.['agentId']}/${body?.['cameraId']}`,
    );
    return result;
  }
}
