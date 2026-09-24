import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { DashboardHistoryReader, type AreaHistoryRequest } from './dashboard-history-reader';

@Controller()
export class DashboardStreamController {
  constructor(private readonly history: DashboardHistoryReader) {}

  @MessagePattern({ cmd: 'analytics.dashboard.areas.history' })
  historyAreas(@Payload() payload: AreaHistoryRequest & { internalToken?: string }) {
    requireInternalServiceToken(payload);
    return this.history.read(payload);
  }
}
