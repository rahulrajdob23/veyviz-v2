import { Controller, UseFilters } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { CatalogRequestSchema, CatalogEventsRequestSchema, CatalogReadRequestSchema, CatalogCoverageRequestSchema, CatalogWindowEventsRequestSchema, RECORDING_CATALOG_COMMANDS } from '@veyviz/contracts/dist/recording-catalog';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import { RecordingCatalogService } from './recording-catalog.service';

@Controller()
@UseFilters(HttpRpcExceptionFilter)
export class RecordingCatalogController {
  constructor(private readonly catalog: RecordingCatalogService) {}
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.windowEvents })
  windowEvents(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Recordings');
    return this.catalog.windowEvents(CatalogWindowEventsRequestSchema.parse(payload));
  }
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.read })
  read(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Recordings');
    return this.catalog.read(CatalogReadRequestSchema.parse(payload));
  }
  @MessagePattern({ cmd: RECORDING_CATALOG_COMMANDS.coverage })
  coverage(@Payload() payload: unknown) {
    requireInternalServiceToken(payload as never, 'Recordings');
    return this.catalog.coverage(CatalogCoverageRequestSchema.parse(payload));
  }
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
