import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AlertsDomainService } from './alerts.service';

type AlertsControllerPayload<TMethod extends keyof AlertsDomainService> =
  AlertsDomainService[TMethod] extends (payload: infer TPayload) => unknown
    ? TPayload
    : never;

@Controller()
export class AlertsDomainController {
  constructor(private readonly alertsService: AlertsDomainService) {}

  @MessagePattern({ cmd: 'alerts.create' })
  create(@Payload() payload: AlertsControllerPayload<'create'>) {
    return this.alertsService.create(payload);
  }

  @MessagePattern({ cmd: 'alerts.list' })
  list(@Payload() payload: AlertsControllerPayload<'list'>) {
    return this.alertsService.list(payload);
  }

  @MessagePattern({ cmd: 'alerts.stats' })
  stats(@Payload() payload: AlertsControllerPayload<'stats'>) {
    return this.alertsService.stats(payload);
  }

  @MessagePattern({ cmd: 'alerts.notify' })
  notify(@Payload() payload: AlertsControllerPayload<'notify'>) {
    return this.alertsService.notify(payload);
  }

  @MessagePattern({ cmd: 'alerts.ingest' })
  alertsIngest(@Payload() payload: AlertsControllerPayload<'alertsIngest'>) {
    return this.alertsService.alertsIngest(payload);
  }

  @MessagePattern({ cmd: 'alerts.media_metadata' })
  mediaMetadata(@Payload() payload: AlertsControllerPayload<'mediaMetadata'>) {
    return this.alertsService.mediaMetadata(payload);
  }

  @MessagePattern({ cmd: 'alerts.acknowledge' })
  acknowledge(@Payload() payload: AlertsControllerPayload<'acknowledge'>) {
    return this.alertsService.acknowledge(payload);
  }

  @MessagePattern({ cmd: 'alert-types.list' })
  listAlertTypes(
    @Payload() payload: AlertsControllerPayload<'listAlertTypes'>,
  ) {
    return this.alertsService.listAlertTypes(payload);
  }

  @MessagePattern({ cmd: 'alert-types.create' })
  createAlertType(
    @Payload() payload: AlertsControllerPayload<'createAlertType'>,
  ) {
    return this.alertsService.createAlertType(payload);
  }

  @MessagePattern({ cmd: 'alert-types.update' })
  updateAlertType(
    @Payload() payload: AlertsControllerPayload<'updateAlertType'>,
  ) {
    return this.alertsService.updateAlertType(payload);
  }

  @MessagePattern({ cmd: 'alert-types.delete' })
  deleteAlertType(
    @Payload() payload: AlertsControllerPayload<'deleteAlertType'>,
  ) {
    return this.alertsService.deleteAlertType(payload);
  }

  @MessagePattern({ cmd: 'alert-types.load-defaults' })
  loadAlertTypeDefaults(
    @Payload() payload: AlertsControllerPayload<'loadAlertTypeDefaults'>,
  ) {
    return this.alertsService.loadAlertTypeDefaults(payload);
  }

  @MessagePattern({ cmd: 'alert-types.backfill' })
  backfillAlertTaxonomy(
    @Payload() payload: AlertsControllerPayload<'backfillAlertTaxonomy'>,
  ) {
    return this.alertsService.backfillAlertTaxonomy(payload);
  }

  @MessagePattern({ cmd: 'notification-routing.get' })
  getNotificationRouting(
    @Payload() payload: AlertsControllerPayload<'getNotificationRouting'>,
  ) {
    return this.alertsService.getNotificationRouting(payload);
  }

  @MessagePattern({ cmd: 'notification-routing.set' })
  setNotificationRouting(
    @Payload() payload: AlertsControllerPayload<'setNotificationRouting'>,
  ) {
    return this.alertsService.setNotificationRouting(payload);
  }
}
