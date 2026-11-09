import { Injectable, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { RecordingThumbnailService } from './recording-thumbnail.service';
@Injectable()
export class RecordingThumbnailWorker implements OnModuleInit, OnModuleDestroy {
  private poller?: AdaptivePoller;
  private draining?: Promise<boolean>;
  constructor(private readonly thumbnails: RecordingThumbnailService) {}
  onModuleInit() {
    if (!/^(true|1|on)$/i.test(process.env.RECORDING_THUMBNAIL_WORKER_ENABLED?.trim() ?? 'false')) return;
    this.poller = startAdaptivePoller({ activeIntervalMs: 2000, maxIdleIntervalMs: 30000 }, () => this.draining ??= this.thumbnails.runNext().finally(() => { this.draining = undefined; }));
  }
  async onModuleDestroy() { this.poller?.stop(); await this.draining; }
}
