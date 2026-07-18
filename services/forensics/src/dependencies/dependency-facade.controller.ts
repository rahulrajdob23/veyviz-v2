import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ForensicsDependencyFacadeService } from './dependency-facade.service';

@Controller()
export class ForensicsDependencyFacadeController {
  constructor(private readonly facade: ForensicsDependencyFacadeService) {}

  @MessagePattern({ cmd: 'forensics.dependencies.execute' })
  execute(@Payload() payload: Parameters<ForensicsDependencyFacadeService['execute']>[0]) {
    return this.facade.execute(payload);
  }
}
