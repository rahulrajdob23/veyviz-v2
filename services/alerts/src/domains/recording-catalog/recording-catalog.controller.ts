import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CatalogSourceRequestSchema, CatalogAlertReadRequestSchema, CatalogAlertEventsRequestSchema, RECORDING_CATALOG_COMMANDS } from '@veyviz/contracts/dist/recording-catalog';
import { requireInternalServiceToken } from '../internal-auth';
import { AlertsRecordingCatalogService } from './recording-catalog.service';

@Controller()
export class AlertsRecordingCatalogController {
  constructor(private readonly catalog: AlertsRecordingCatalogService) {}
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.alertClips })
  clips(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Alerts');
    return this.catalog.clips(CatalogSourceRequestSchema.parse(payload));
  }
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.alertRead })
  read(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Alerts');
    return this.catalog.read(CatalogAlertReadRequestSchema.parse(payload));
  }
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.alertEvents })
  events(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Alerts');
    return this.catalog.events(CatalogAlertEventsRequestSchema.parse(payload));
  }
}
