import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { SupervisionConfigurationService } from '../../services/supervision-configuration.service';

@Controller()
export class SupervisionConfigurationController {
  constructor(private readonly owner: SupervisionConfigurationService) {}
  @MessagePattern({ cmd: 'topology.supervision.list.v1' })
  list(@Payload() payload: Parameters<SupervisionConfigurationService['list']>[0]) { return this.owner.list(payload); }
  @MessagePattern({ cmd: 'topology.supervision.read.v1' })
  read(@Payload() payload: Parameters<SupervisionConfigurationService['read']>[0]) { return this.owner.read(payload); }
  @MessagePattern({ cmd: 'topology.supervision.save.v1' })
  save(@Payload() payload: Parameters<SupervisionConfigurationService['save']>[0]) { return this.owner.save(payload); }
}
