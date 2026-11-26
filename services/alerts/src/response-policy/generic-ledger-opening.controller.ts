import {BadRequestException,Controller,ForbiddenException,Optional,ServiceUnavailableException} from '@nestjs/common';
import {readFileSync} from 'node:fs';
import {
  isTicketingNativeOpeningV3, parseTicketingNativeOpenSourceV3, parseTicketingOpenReservationReadV3,TICKETING_OPEN_RESERVATION_V3,verifyTicketingOpenReadV3,
} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import {TicketingOpeningReservationOwner} from './ticketing-opening-reservation.owner';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {ResolveGenericLedgerOpeningPayloadSchema,ResolveGenericLedgerOpeningResultSchema} from '@veyviz/contracts/dist/generic-staff-opening-v1';
import {AlertsLedgerFactsService} from '../services/alerts-ledger-facts.service';
import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {GenericLedgerFactPayloadSchema,GenericLedgerFactReceiptSchema} from '@veyviz/contracts/dist/generic-ledger-fact-v1';
import {ResponsePolicyGenericLedgerFactOwner} from './response-policy-generic-ledger-fact.owner';
import {policyHash} from './response-policy.contract';

@Controller()
export class GenericLedgerOpeningController {
  constructor(private readonly owner:ResponsePolicyV2GenericLedgerOpening,private readonly authority:AlertsLedgerFactsService,
    @Optional() private readonly ticketingReservation?:TicketingOpeningReservationOwner){}

  @MessagePattern({cmd:'alerts.ledger.ticket-opening.reservation.resolve.v3'})
  async resolveTicketingReservation(@Payload() raw:unknown){
    const path=process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
    if(process.env.TICKETING_GROUP_ROUTING_ENABLED!=='true'||process.env.ALERTS_TICKETING_TLS_PORT!=='7442'||!path)
      throw new ForbiddenException('TICKETING_RESERVATION_READ_DENIED');
    let key='';
    try{ key=readFileSync(path,'utf8').trim(); }catch{ /* fail closed */ }
    const lookup=verifyTicketingOpenReadV3(raw,TICKETING_OPEN_RESERVATION_V3.readReservation.command,key);
    const tenants = process.env.TICKETING_GROUP_ROUTING_TENANTS?.split(',').map(tenant => tenant.trim()) ?? [];
    if(!lookup || !tenants.includes(lookup.tenantId))throw new ForbiddenException('TICKETING_RESERVATION_READ_DENIED');
    if(!this.ticketingReservation)return {status:'unavailable' as const,lookup};
    const result=parseTicketingOpenReservationReadV3(lookup,await this.ticketingReservation.readCurrent(lookup));
    return result??{status:'unavailable' as const,lookup};
  }
  @MessagePattern({cmd:'alerts.ledger.ticket-opening.native-source.resolve.v3'})
  async resolveTicketingNativeSource(@Payload() raw:unknown) {
    const denied = () => new ForbiddenException('TICKETING_NATIVE_SOURCE_READ_DENIED');
    const path = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || process.env.ALERTS_TICKETING_TLS_PORT !== '7442' || !path)
      throw denied();
    let key: string;
    try { key = readFileSync(path, 'utf8').trim(); } catch { throw denied(); }
    const lookup = verifyTicketingOpenReadV3(raw, TICKETING_OPEN_RESERVATION_V3.readNativeSource.command, key);
    const tenants = process.env.TICKETING_GROUP_ROUTING_TENANTS?.split(',').map(tenant => tenant.trim()) ?? [];
    if (!lookup || !isTicketingNativeOpeningV3(lookup) || !tenants.includes(lookup.tenantId)) throw denied();

    const unavailable = { status: 'unavailable' as const, lookup };
    const source = await this.ticketingReservation?.readNativeSource(lookup);
    return source ? parseTicketingNativeOpenSourceV3(lookup, { status: 'available', lookup, source }) ?? unavailable : unavailable;
  }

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
