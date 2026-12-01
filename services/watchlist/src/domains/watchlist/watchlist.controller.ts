import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { WatchlistDomainService } from './watchlist.service';
import { WATCHLIST_RECOGNITION_COMMAND } from '@veyviz/contracts/dist/watchlist-recognition-v1';

type WatchlistControllerPayload<TMethod extends keyof WatchlistDomainService> =
  WatchlistDomainService[TMethod] extends (payload: infer TPayload) => unknown ? TPayload : never;

@Controller()
export class WatchlistDomainController {
  constructor(private readonly watchlistService: WatchlistDomainService) {}

  @MessagePattern({ cmd: WATCHLIST_RECOGNITION_COMMAND })
  ingestRecognition(@Payload() payload: WatchlistControllerPayload<'ingestRecognition'>) {
    return this.watchlistService.ingestRecognition(payload);
  }

  @MessagePattern({ cmd: 'watchlist.list' })
  list(@Payload() payload: WatchlistControllerPayload<'list'>) {
    return this.watchlistService.list(payload);
  }

  @MessagePattern({ cmd: 'watchlist.get' })
  get(@Payload() payload: WatchlistControllerPayload<'get'>) {
    return this.watchlistService.get(payload);
  }

  @MessagePattern({ cmd: 'watchlist.create' })
  create(@Payload() payload: WatchlistControllerPayload<'create'>) {
    return this.watchlistService.create(payload);
  }

  @MessagePattern({ cmd: 'watchlist.update' })
  update(@Payload() payload: WatchlistControllerPayload<'update'>) {
    return this.watchlistService.update(payload);
  }

  @MessagePattern({ cmd: 'watchlist.delete' })
  delete(@Payload() payload: WatchlistControllerPayload<'delete'>) {
    return this.watchlistService.delete(payload);
  }

  @MessagePattern({ cmd: 'watchlist.snapshot' })
  snapshot(@Payload() payload: WatchlistControllerPayload<'snapshot'>) {
    return this.watchlistService.snapshot(payload);
  }

  @MessagePattern({ cmd: 'watchlist.changes' })
  changes(@Payload() payload: WatchlistControllerPayload<'changes'>) {
    return this.watchlistService.changes(payload);
  }

  @MessagePattern({ cmd: 'watchlist.sync-config.get' })
  getSyncConfig(@Payload() payload: WatchlistControllerPayload<'getSyncConfig'>) {
    return this.watchlistService.getSyncConfig(payload);
  }

  @MessagePattern({ cmd: 'watchlist.sync-config.upsert' })
  upsertSyncConfig(@Payload() payload: WatchlistControllerPayload<'upsertSyncConfig'>) {
    return this.watchlistService.upsertSyncConfig(payload);
  }

  @MessagePattern({ cmd: 'watchlist.match_threshold.resolve' })
  resolveAlertMatchThreshold(
    @Payload() payload: WatchlistControllerPayload<'resolveAlertMatchThreshold'>,
  ) {
    return this.watchlistService.resolveAlertMatchThreshold(payload);
  }

  @MessagePattern({ cmd: 'watchlist.match.receipt.read.v1' })
  readMatchReceipt(@Payload() payload: WatchlistControllerPayload<'readMatchReceipt'>) {
    return this.watchlistService.readMatchReceipt(payload);
  }

  @MessagePattern({ cmd: 'watchlist.alert_match_ids' })
  listAlertMatchIds(@Payload() payload: WatchlistControllerPayload<'listAlertMatchIds'>) {
    return this.watchlistService.listAlertMatchIds(payload);
  }

  @MessagePattern({ cmd: 'watchlist.report_summary' })
  reportSummary(@Payload() payload: Parameters<WatchlistDomainService['reportSummary']>[0]) {
    return this.watchlistService.reportSummary(payload);
  }

  @MessagePattern({ cmd: 'watchlist.ingest_alert_match' })
  ingestAlertMatch(@Payload() payload: WatchlistControllerPayload<'ingestAlertMatch'>) {
    return this.watchlistService.ingestAlertMatch(payload);
  }

  @MessagePattern({ cmd: 'watchlist.policy.get' })
  getAlertPolicy(@Payload() payload: WatchlistControllerPayload<'getAlertPolicy'>) {
    return this.watchlistService.getAlertPolicy(payload);
  }

  @MessagePattern({ cmd: 'watchlist.policy.update' })
  updateAlertPolicy(@Payload() payload: WatchlistControllerPayload<'updateAlertPolicy'>) {
    return this.watchlistService.updateAlertPolicy(payload);
  }

  @MessagePattern({ cmd: 'watchlist.projection.health' })
  projectionHealth(@Payload() payload: WatchlistControllerPayload<'projectionHealth'>) {
    return this.watchlistService.projectionHealth(payload);
  }

  @MessagePattern({ cmd: 'watchlist.tenant.purge' })
  purgeTenant(@Payload() payload: WatchlistControllerPayload<'purgeTenant'>) {
    return this.watchlistService.purgeTenant(payload);
  }
}
