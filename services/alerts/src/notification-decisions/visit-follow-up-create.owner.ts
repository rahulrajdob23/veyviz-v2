import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import type {Connection} from 'mongoose';
import {ServiceUnavailableException} from '@nestjs/common';
import {businessTransitionClockBound} from '@veyviz/shared/dist/domain/kernel-clock-sample';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';
import {VisitFollowUpReceiptReadSchema,VisitFollowUpReceiptResultSchema} from '@veyviz/contracts/dist/visit-follow-up-v1';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {AppService} from '../app.service';
import {ALERTS_OUTBOX_MODEL} from '../workflow/alerts-outbox.store';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {actionableReference} from './notification-decisions.contract';
import {SOURCE_FACT_KIND,SourceFactRecordSchema,sourceControlPolicyId,sourceFactId} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {policyHash} from '../response-policy/response-policy.contract';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';

const unavailable=()=>new ServiceUnavailableException('visit_follow_up_source_unavailable');
/** Creates an actual Alerts source only from a retained, authenticated Ledger receipt. */
export class VisitFollowUpCreateOwner {
  private readonly store:MongoResponsePolicyStore;
  private readonly ledger=createInternalTcpClient({hostEnvKeys:['OPERATIONS_LEDGER_SERVICE_HOST'],portEnvKeys:['OPERATIONS_LEDGER_SERVICE_PORT'],tlsEnabledEnvKeys:['OPERATIONS_LEDGER_SERVICE_TLS_ENABLED'],defaultHost:'operations-ledger-service',defaultPort:7001});
  constructor(private readonly connection:Connection,private readonly app:AppService,private readonly bindings:VisitFollowUpBindingOwner,private readonly sources:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>){this.store=new MongoResponsePolicyStore(connection);}
  async create(raw:unknown){
    const request=VisitFollowUpReceiptReadSchema.parse(raw);requireInternalServiceToken(request);
    if(process.env.I3_VISIT_PATH_QUALIFIED!=='true'||process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')throw unavailable();
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),internalToken=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!internalToken)throw unavailable();
    const response=VisitFollowUpReceiptResultSchema.parse(await firstValueFrom(this.ledger.send({cmd:'operations.ledger.visit-follow-up.receipt.read.v1'},{tenantId:request.tenantId,factId:request.factId,internalToken}).pipe(timeout(5000))));
    const receipt=response.data;if(!receipt||receipt.tenantId!==request.tenantId||receipt.factId!==request.factId)throw unavailable();
    const bound=businessTransitionClockBound(receipt.clockProof.before,receipt.clockProof.after,receipt.occurredAt);
    if(!bound||bound.lowerAt<receipt.deadlineAt)throw unavailable();
    const {binding}=receipt,id=`visit-follow-up:${policyHash([receipt.tenantId,receipt.factId])}`;
    const visitFollowUp={version:1,factId:receipt.factId,visitId:receipt.visitId,areaId:receipt.areaId,cycleId:receipt.cycleId,visitVersion:receipt.visitVersion,
      deadlineAt:receipt.deadlineAt,occurredAt:receipt.occurredAt,sourceId:binding.sourceId,sourceRevision:binding.sourceRevision,receiptHash:policyHash(receipt)};
    const dto={id,cameraId:binding.registryId,ts:receipt.occurredAt,type:binding.typeKey,payload:{visitFollowUp}};
    const result=await this.app.create(dto,receipt.tenantId,undefined,undefined,async(session,existing)=>{
      if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
      await this.store.inSession(receipt.tenantId,binding.policyId,session,async tx=>{
        if(!await this.bindings.currentInSession(tx,receipt.tenantId,binding))throw unavailable();
        const admission={version:1,receiptHash:policyHash(receipt),bindingHash:policyHash(binding),eventId:id};
        const prior=await tx.get<unknown>('visit-create-admission',receipt.factId);
        if(existing){if(!prior||policyHash(prior)!==policyHash(admission))throw unavailable();}
        else{
          if(prior)throw unavailable();await tx.append('visit-create-admission',receipt.factId,admission);
          await tx.append('visit-owner-receipt',policyHash(receipt.factId),{version:1,receipt,receiptHash:policyHash(receipt),eventId:id});
          await this.connection.model(ALERTS_OUTBOX_MODEL).create([{tenantId:receipt.tenantId,eventType:'alerts.visit.follow-up.register.v1',aggregateId:binding.policyId,
            idempotencyKey:`visit-register:${policyHash([receipt.tenantId,receipt.factId])}`,payload:{tenantId:receipt.tenantId,policyId:binding.policyId,factId:receipt.factId},
            status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session});
        }
        if(existing&&(isTestReplay(existing)||existing.tenantId!==receipt.tenantId||existing.id!==id||existing.cameraId!==binding.registryId||existing.type!==binding.typeKey||existing.ts!==receipt.occurredAt||
          !existing.payload||typeof existing.payload!=='object'||policyHash(Reflect.get(existing.payload,'visitFollowUp'))!==policyHash(visitFollowUp)))throw unavailable();
        if(existing){
          const sourceId=sourceFactId(receipt.tenantId,binding.registryId,id,'exact_type');
          const row=await this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).findOne({tenantId:receipt.tenantId,policyId:sourceControlPolicyId(receipt.tenantId),kind:SOURCE_FACT_KIND,key:sourceId}).session(session).lean().exec();
          const saved=SourceFactRecordSchema.safeParse(row?.data);if(!saved.success)throw unavailable();
          const reference=actionableReference(saved.data.fact);
          if(reference.kind!=='source_actionable'||reference.id!==sourceId||reference.tenantId!==receipt.tenantId||reference.registryId!==binding.registryId||!await this.sources.readCurrentInSession(session,reference))throw unavailable();
        }
      });
    });
    if(!result||result.id!==id)throw unavailable();
    return {accepted:true,tenantId:receipt.tenantId,factId:receipt.factId,eventId:id};
  }
  onModuleDestroy(){this.ledger.close();}
}
