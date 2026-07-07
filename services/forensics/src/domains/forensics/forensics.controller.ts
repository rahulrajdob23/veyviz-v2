import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import type { ForensicsSearchRecord } from '../../services/forensics.types';
import { ForensicsDomainService } from './forensics.service';

@Controller()
export class ForensicsDomainController {
  constructor(private readonly forensicsService: ForensicsDomainService) {}

  @MessagePattern({ cmd: 'forensics.searches.start' })
  start(
    @Payload() payload: Parameters<ForensicsDomainService['startSearch']>[0],
  ): Promise<{ data: ForensicsSearchRecord }> {
    return this.forensicsService.startSearch(payload);
  }

  @MessagePattern({ cmd: 'forensics.searches.get' })
  get(
    @Payload() payload: Parameters<ForensicsDomainService['getSearch']>[0],
  ): Promise<{ data: ForensicsSearchRecord | null }> {
    return this.forensicsService.getSearch(payload);
  }

  @MessagePattern({ cmd: 'forensics.callbacks.ingest' })
  ingestCallback(
    @Payload() payload: Parameters<ForensicsDomainService['ingestCallback']>[0],
  ): Promise<{ data: ForensicsSearchRecord }> {
    return this.forensicsService.ingestCallback(payload);
  }
}
