import { BadRequestException, ConflictException, Controller, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ZodError } from 'zod';
import { ResponsePolicyOwner } from './response-policy.owner';
import {POLICY_PRODUCER_TIME_COMMANDS} from '@veyviz/contracts/dist/response-policy-producer-time-v1';

@Controller()
export class ResponsePolicyOwnerController {
  constructor(private readonly owner: ResponsePolicyOwner) {}

  @MessagePattern({cmd:POLICY_PRODUCER_TIME_COMMANDS.read})
  producerTimeRead(@Payload() payload:Parameters<ResponsePolicyOwner['readProducerTime']>[0]){return this.invoke(()=>this.owner.readProducerTime(payload));}

  @MessagePattern({cmd:POLICY_PRODUCER_TIME_COMMANDS.save})
  producerTimeSave(@Payload() payload:Parameters<ResponsePolicyOwner['saveProducerTime']>[0]){return this.invoke(()=>this.owner.saveProducerTime(payload));}

  @MessagePattern({ cmd: 'alerts.response-policy.list.v1' })
  list(@Payload() payload: Parameters<ResponsePolicyOwner['list']>[0]) { return this.invoke(() => this.owner.list(payload)); }

  @MessagePattern({ cmd: 'alerts.response-policy.read.v1' })
  read(@Payload() payload: Parameters<ResponsePolicyOwner['read']>[0]) { return this.invoke(() => this.owner.read(payload)); }

  @MessagePattern({ cmd: 'alerts.response-policy.catalog.v1' })
  catalog(@Payload() payload: Parameters<ResponsePolicyOwner['catalog']>[0]) { return this.invoke(() => this.owner.catalog(payload)); }

  @MessagePattern({ cmd: 'alerts.response-policy.cameras.v1' })
  cameras(@Payload() payload: Parameters<ResponsePolicyOwner['cameras']>[0]) { return this.invoke(() => this.owner.cameras(payload)); }

  @MessagePattern({ cmd: 'alerts.response-policy.save.v1' })
  save(@Payload() payload: Parameters<ResponsePolicyOwner['save']>[0]) { return this.invoke(() => this.owner.save(payload)); }

  @MessagePattern({ cmd: 'alerts.response-policy.withdraw.v1' })
  withdraw(@Payload() payload: Parameters<ResponsePolicyOwner['withdraw']>[0]) { return this.invoke(() => this.owner.withdraw(payload)); }

  @MessagePattern({ cmd: 'alerts.response-policy.preview.v1' })
  preview(@Payload() payload: Parameters<ResponsePolicyOwner['preview']>[0]) { return this.invoke(() => this.owner.preview(payload)); }

  private async invoke<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof ZodError) throw new BadRequestException('Invalid response policy request');
      if (!(error instanceof Error)) throw error;
      if (['response_policy_denied', 'preview_scope_denied'].includes(error.message)) throw new ForbiddenException('Response policy access denied');
      if (['response_policy_revision_conflict', 'response_policy_command_conflict', 'response_policy_case_conflict',
        'response_policy_input_conflict', 'response_policy_immutable_conflict','generic_producer_time_revision_conflict'].includes(error.message))
        throw new ConflictException('Response policy conflict');
      if(error.message==='response_policy_version_migration_required')throw new BadRequestException('This policy keeps its original timing version. Create a new configuration to use unrestricted timing.');
      if (['preview_source_limit', 'response_policy_record_too_large','response_policy_v2_preview_facts_unavailable'].includes(error.message))
        throw new BadRequestException('Invalid response policy request');
      if (['response_policy_unavailable', 'response_policy_transaction_unconfirmed', 'response_policy_transaction_conflict',
        'response_policy_transaction_ended_by_callback'].includes(error.message))
        throw new ServiceUnavailableException('Response policy unavailable');
      throw error;
    }
  }
}
