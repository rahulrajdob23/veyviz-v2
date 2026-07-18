import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { RECORDING_EXPORT_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { RecordingExportsDomainService } from './recording-exports.service';

type RecordingExportPayload<TMethod extends keyof RecordingExportsDomainService> =
  RecordingExportsDomainService[TMethod] extends (payload: infer TPayload) => unknown
    ? TPayload
    : never;

@Controller()
export class RecordingExportsController {
  constructor(private readonly exports: RecordingExportsDomainService) {}

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.request })
  request(@Payload() payload: RecordingExportPayload<'request'>) {
    return this.exports.request(payload);
  }

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.read })
  read(@Payload() payload: RecordingExportPayload<'read'>) {
    return this.exports.read(payload);
  }

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.status })
  status(@Payload() payload: RecordingExportPayload<'status'>) {
    return this.exports.status(payload);
  }

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.claim })
  claim(@Payload() payload: RecordingExportPayload<'claim'>) {
    return this.exports.claim(payload);
  }

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.renew })
  renew(@Payload() payload: RecordingExportPayload<'renew'>) {
    return this.exports.renew(payload);
  }

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.complete })
  complete(@Payload() payload: RecordingExportPayload<'complete'>) {
    return this.exports.complete(payload);
  }

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.fail })
  fail(@Payload() payload: RecordingExportPayload<'fail'>) {
    return this.exports.fail(payload);
  }

  @MessagePattern({ cmd: RECORDING_EXPORT_INTERNAL_COMMANDS.expire })
  expire(@Payload() payload: RecordingExportPayload<'expire'>) {
    return this.exports.expire(payload);
  }
}
