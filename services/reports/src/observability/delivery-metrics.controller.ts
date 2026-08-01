import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { timingSafeEqual } from 'node:crypto';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { DELIVERY_JOB_STATUSES } from '@veyviz/shared/dist/domain/delivery-outbox';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';

export const REPORTS_DELIVERY_METRICS_COMMAND = 'reports.observability.metrics';

@Controller()
export class ReportsDeliveryMetricsController {
  constructor(private readonly deliveryOutbox: DeliveryOutboxService) {}

  @MessagePattern({ cmd: REPORTS_DELIVERY_METRICS_COMMAND })
  async metrics(@Payload() payload: { internalToken?: string } = {}) {
    this.requireInternalToken(payload.internalToken);
    const summary = await this.deliveryOutbox.readRuntimeMetrics();
    const lines = [
      '# HELP veyviz_reports_delivery_jobs Durable report delivery jobs by status.',
      '# TYPE veyviz_reports_delivery_jobs gauge',
      ...DELIVERY_JOB_STATUSES.map(
        (status) =>
          `veyviz_reports_delivery_jobs{status="${status}"} ${summary.statusCounts[status] ?? 0}`,
      ),
      '# HELP veyviz_reports_delivery_due_jobs Report delivery jobs due for worker processing.',
      '# TYPE veyviz_reports_delivery_due_jobs gauge',
      `veyviz_reports_delivery_due_jobs ${summary.due}`,
      '# HELP veyviz_reports_delivery_indeterminate_jobs Report deliveries whose provider acceptance is indeterminate.',
      '# TYPE veyviz_reports_delivery_indeterminate_jobs gauge',
      `veyviz_reports_delivery_indeterminate_jobs ${summary.indeterminate}`,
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
