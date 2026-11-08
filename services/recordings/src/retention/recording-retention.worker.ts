import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { RecordingCleanupService } from './recording-cleanup.service';

@Injectable()
export class RecordingRetentionWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecordingRetentionWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  constructor(private readonly cleanup: RecordingCleanupService) {}
  onModuleInit() {
    // Release owner enables only after the old export-metadata TTL index migration has passed.
    if (process.env.RECORDING_RETENTION_WORKER_ENABLED !== 'true') return;
    this.timer = setInterval(() => { void this.tick(); }, 30_000);
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try { await this.cleanup.sweepDue(); }
    catch { this.logger.warn('Recording retention pass incomplete; persisted bindings preserved'); }
    finally { this.busy = false; }
  }
}
