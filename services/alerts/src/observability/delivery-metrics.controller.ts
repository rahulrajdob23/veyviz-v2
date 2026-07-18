import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { timingSafeEqual } from 'node:crypto';
import { DELIVERY_JOB_STATUSES } from '@veyviz/shared';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';

export const ALERTS_DELIVERY_METRICS_COMMAND = 'alerts.observability.metrics';

@Controller()
export class AlertsDeliveryMetricsController {
  constructor(private readonly deliveryOutbox: DeliveryOutboxService) {}

  @MessagePattern({ cmd: ALERTS_DELIVERY_METRICS_COMMAND })
  async metrics(@Payload() payload: { internalToken?: string } = {}) {
    this.requireInternalToken(payload.internalToken);
    const summary = await this.deliveryOutbox.readRuntimeMetrics();
    const lines = [
      '# HELP veyviz_alerts_delivery_jobs Durable alert delivery jobs by status.',
      '# TYPE veyviz_alerts_delivery_jobs gauge',
      ...DELIVERY_JOB_STATUSES.map(
        (status) =>
          `veyviz_alerts_delivery_jobs{status="${status}"} ${summary.statusCounts[status] ?? 0}`,
      ),
      '# HELP veyviz_alerts_delivery_due_jobs Alert delivery jobs due for worker processing.',
      '# TYPE veyviz_alerts_delivery_due_jobs gauge',
      `veyviz_alerts_delivery_due_jobs ${summary.due}`,
      '# HELP veyviz_alerts_delivery_indeterminate_jobs Alert deliveries whose provider acceptance is indeterminate.',
      '# TYPE veyviz_alerts_delivery_indeterminate_jobs gauge',
      `veyviz_alerts_delivery_indeterminate_jobs ${summary.indeterminate}`,
      '',
    ];
    return lines.join('\n');
  }

  private requireInternalToken(provided: string | undefined) {
    const expected = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!provided || !expected) throw new RpcException('metrics access denied');
    const providedBytes = Buffer.from(provided.trim());
    const expectedBytes = Buffer.from(expected);
    if (
      providedBytes.length !== expectedBytes.length ||
      !timingSafeEqual(providedBytes, expectedBytes)
    ) {
      throw new RpcException('metrics access denied');
    }
  }
}
