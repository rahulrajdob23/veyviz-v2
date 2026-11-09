import {BadRequestException,Controller,ServiceUnavailableException} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {ResolveGenericLedgerOpeningPayloadSchema,ResolveGenericLedgerOpeningResultSchema} from '@veyviz/contracts/dist/generic-staff-opening-v1';
import {AlertsLedgerFactsService} from '../services/alerts-ledger-facts.service';
import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {GenericLedgerFactPayloadSchema,GenericLedgerFactReceiptSchema} from '@veyviz/contracts/dist/generic-ledger-fact-v1';
import {ResponsePolicyGenericLedgerFactOwner} from './response-policy-generic-ledger-fact.owner';
import {policyHash} from './response-policy.contract';

@Controller()
export class GenericLedgerOpeningController {
  constructor(private readonly owner:ResponsePolicyV2GenericLedgerOpening,private readonly authority:AlertsLedgerFactsService){}
  @MessagePattern({cmd:'alerts.ledger.generic-task.opening.resolve.v1'})
  async resolve(@Payload() raw:unknown){
    const input=ResolveGenericLedgerOpeningPayloadSchema.safeParse(raw);
    if(!input.success)throw new BadRequestException('Invalid generic Ledger opening request');
    this.authority.authorizeLedgerFact(input.data.internalToken);
    const result=ResolveGenericLedgerOpeningResultSchema.parse(await this.owner.resolve({tenantId:input.data.tenantId,...input.data.body}));
    if(result.tenantId!==input.data.tenantId||result.opening.incidentId!==input.data.body.incidentId||
      result.opening.sourceActionableId!==input.data.body.sourceActionableId||!input.data.body.allowedCameraIds.includes(result.opening.registryId))
      throw new ServiceUnavailableException('generic_incident_opening_unavailable');
    return result;
  }
}

@Controller()
export class GenericLedgerFactController {
  constructor(private readonly owner:ResponsePolicyGenericLedgerFactOwner,private readonly authority:AlertsLedgerFactsService){}
  @MessagePattern({cmd:'alerts.ledger.generic-fact.accept.v1'})
  async accept(@Payload() raw:unknown){
    const input=GenericLedgerFactPayloadSchema.safeParse(raw);
    if(!input.success)throw new BadRequestException('Invalid generic Ledger fact');
    this.authority.authorizeLedgerFact(input.data.internalToken);
    const result=GenericLedgerFactReceiptSchema.parse(await this.owner.accept(input.data.body)),fact=input.data.body;
    if(result.tenantId!==fact.tenantId||result.factId!==fact.factId||result.incidentId!==fact.incidentId||result.eventId!==fact.eventId||
      result.bodyHash!==policyHash(fact))
      throw new ServiceUnavailableException('generic_ledger_fact_receipt_unavailable');
    if(fact.eventType==='operations.ledger.task.transition.v1'){
      if(!result.taskTransition||policyHash(result.taskTransition)!==policyHash(fact.taskTransition))throw new ServiceUnavailableException('generic_ledger_fact_receipt_unavailable');
    }else{
      const {clockProof:_clock,...deadline}=fact.deadline;
      if(!result.deadline||policyHash(result.deadline)!==policyHash(deadline))throw new ServiceUnavailableException('generic_ledger_fact_receipt_unavailable');
    }
    return result;
  }
}
