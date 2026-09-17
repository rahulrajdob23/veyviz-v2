import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TopologyDomainService } from './topology.service';

type OwnerReadPayload = Parameters<TopologyDomainService['operatorFactConfiguration']>[0];
type AdminReadPayload = Parameters<TopologyDomainService['operatorFactConfigurationAdminRead']>[0];
type AdminSavePayload = Parameters<TopologyDomainService['operatorFactConfigurationAdminSave']>[0];

@Controller()
export class SiteOperatorFactConfigurationController {
  constructor(private readonly topologyService: TopologyDomainService) {}

  @MessagePattern({ cmd: 'topology.operator_facts.configuration' })
  ownerRead(@Payload() payload: OwnerReadPayload) {
    return this.topologyService.operatorFactConfiguration(payload);
  }

  @MessagePattern({ cmd: 'topology.operator_facts.configuration.admin.get' })
  adminRead(@Payload() payload: AdminReadPayload) {
    return this.topologyService.operatorFactConfigurationAdminRead(payload);
  }

  @MessagePattern({ cmd: 'topology.operator_facts.configuration.admin.save' })
  adminSave(@Payload() payload: AdminSavePayload) {
    return this.topologyService.operatorFactConfigurationAdminSave(payload);
  }
}
