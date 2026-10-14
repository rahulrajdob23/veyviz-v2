import { Controller, UseFilters } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { RecordingsDomainService } from './recordings.service';
import { HttpRpcExceptionFilter } from '../../http-rpc-exception.filter';
import { RECORDING_SITE_ARCHIVE_COMMAND } from '@veyviz/contracts';

type RecordingsControllerPayload<TMethod extends keyof RecordingsDomainService> =
  RecordingsDomainService[TMethod] extends (payload: infer TPayload) => unknown ? TPayload : never;

@Controller()
@UseFilters(HttpRpcExceptionFilter)
export class RecordingsDomainController {
  constructor(private readonly recordingsService: RecordingsDomainService) {}

  @MessagePattern({ cmd: 'recordings.list' })
  list(@Payload() payload: RecordingsControllerPayload<'list'>) {
    return this.recordingsService.list(payload);
  }

  @MessagePattern({ cmd: 'recordings.report_summary' })
  reportSummary(@Payload() payload: RecordingsControllerPayload<'reportSummary'>) {
    return this.recordingsService.reportSummary(payload);
  }

  @MessagePattern({ cmd: 'recordings.get' })
  get(@Payload() payload: RecordingsControllerPayload<'get'>) {
    return this.recordingsService.get(payload);
  }

  @MessagePattern({ cmd: 'recordings.signed_url' })
  signedUrl(@Payload() payload: RecordingsControllerPayload<'signedUrl'>) {
    return this.recordingsService.signedUrl(payload);
  }

  @MessagePattern({ cmd: 'recordings.media_metadata' })
  mediaMetadata(@Payload() payload: RecordingsControllerPayload<'mediaMetadata'>) {
    return this.recordingsService.mediaMetadata(payload);
  }

  @MessagePattern({ cmd: 'recordings.thumbnail_metadata' })
  thumbnailMetadata(@Payload() payload: RecordingsControllerPayload<'thumbnailMetadata'>) {
    return this.recordingsService.thumbnailMetadata(payload);
  }
  @MessagePattern({ cmd: 'recordings.delete' })
  delete(@Payload() payload: RecordingsControllerPayload<'delete'>) {
    return this.recordingsService.delete(payload);
  }

  @MessagePattern({ cmd: 'recordings.ingest' })
  ingest(@Payload() payload: RecordingsControllerPayload<'ingest'>) {
    return this.recordingsService.ingest(payload);
  }

  @MessagePattern({ cmd: RECORDING_SITE_ARCHIVE_COMMAND })
  archiveSite(@Payload() payload: RecordingsControllerPayload<'archiveSite'>) {
    return this.recordingsService.archiveSite(payload);
  }

  @MessagePattern({ cmd: 'recordings.tenant.purge' })
  purgeTenant(@Payload() payload: RecordingsControllerPayload<'purgeTenant'>) {
    return this.recordingsService.purgeTenant(payload);
  }
}
