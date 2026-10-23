import { Controller, Inject, ServiceUnavailableException } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken } from '../domains/internal-auth';
import {
  SiteEstimateHistoryReader,
  type SiteEstimateHistoryRequest,
} from '../operator-facts/site-estimate-history-reader';
import { DashboardHistoryReader, type AreaHistoryRequest } from './dashboard-history-reader';

export const SITE_ESTIMATE_HISTORY_READER = Symbol('SITE_ESTIMATE_HISTORY_READER');

@Controller()
export class DashboardStreamController {
  constructor(
    private readonly history: DashboardHistoryReader,
    @Inject(SITE_ESTIMATE_HISTORY_READER)
    private readonly siteHistory: SiteEstimateHistoryReader | null,
  ) {}

  @MessagePattern({ cmd: 'analytics.dashboard.areas.history' })
  historyAreas(@Payload() payload: AreaHistoryRequest & { internalToken?: string }) {
    requireInternalServiceToken(payload);
    return this.history.read(payload);
  }

  @MessagePattern({ cmd: 'analytics.dashboard.site.history' })
  historySite(@Payload() payload: SiteEstimateHistoryRequest & { internalToken?: string }) {
    requireInternalServiceToken(payload);
    if (!this.siteHistory)
      throw new ServiceUnavailableException('Site estimate history unavailable');
    return this.siteHistory.read(payload);
  }
}
