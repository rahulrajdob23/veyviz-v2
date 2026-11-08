import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CatalogRequestSchema, CatalogEventsRequestSchema, RECORDING_CATALOG_COMMANDS } from '@veyviz/contracts/dist/recording-catalog';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { RecordingCatalogService } from './recording-catalog.service';

@Controller()
export class RecordingCatalogController {
  constructor(private readonly catalog: RecordingCatalogService) {}
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.list })
  list(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Recordings');
    return this.catalog.list(CatalogRequestSchema.parse(payload));
  }
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.events })
  events(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Recordings');
    return this.catalog.events(CatalogEventsRequestSchema.parse(payload));
  }
}
