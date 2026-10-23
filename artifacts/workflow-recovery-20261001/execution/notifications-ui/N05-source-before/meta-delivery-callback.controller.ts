import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ALERTS_OBJECT_INTERNAL_COMMANDS } from '@veyviz/contracts';
import {
  requireInternalServiceToken,
  type InternalMessage,
} from './internal-auth';
import {
  verifyMetaChallenge,
  verifyMetaStatuses,
} from '../services/meta-delivery-callback';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';

@Controller()
export class MetaDeliveryCallbackController {
  constructor(private readonly outbox: DeliveryOutboxService) {}

  @MessagePattern({ cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookVerify })
  verify(@Payload() payload: InternalMessage & Record<string, unknown>) {
    requireInternalServiceToken(payload);
    return verifyMetaChallenge(payload);
  }

  @MessagePattern({ cmd: ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookIngest })
  async ingest(
    @Payload()
    payload: InternalMessage & { rawBodyBase64?: string; signature?: string },
  ) {
    requireInternalServiceToken(payload);
    const statuses = verifyMetaStatuses(payload);
    for (const status of statuses)
      await this.outbox.recordMetaProviderCallback(status);
    return { accepted: statuses.length };
  }
}
