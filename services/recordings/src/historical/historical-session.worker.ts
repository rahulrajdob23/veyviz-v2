import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { HistoricalSessionService } from './historical-session.service';

@Injectable()
export class HistoricalSessionWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HistoricalSessionWorker.name);
  private poller?: AdaptivePoller;
  private pending?: Promise<number>;
  private stopping = true;
  constructor(private readonly sessions: HistoricalSessionService) {}
  onModuleInit() {
    this.stopping = false;
    this.poller = startAdaptivePoller({ activeIntervalMs: 2_000, maxIdleIntervalMs: 15_000 }, () => this.drain());
  }
  async onModuleDestroy() { this.stopping = true; this.poller?.stop(); await this.pending; }
  private async drain() {
    if (this.stopping) return false;
    if (!this.pending) this.pending = this.sessions.expire().then(result => result.inspected).catch(() => {
      this.logger.warn('historical reader cleanup deferred'); return 0;
    }).finally(() => { this.pending = undefined; });
    return (await this.pending) > 0;
  }
}
