import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import type {Connection} from 'mongoose';
import {z} from 'zod';
import {businessTransitionClockBound} from '@veyviz/shared/dist/domain/kernel-clock-sample';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';
import {VisitFollowUpReceiptSchema,VisitFollowUpReceiptResultSchema} from '@veyviz/contracts/dist/visit-follow-up-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {AlertEntity} from '../models/alert.model';
import {AlertsIncidentJournalEntity} from '../models/alerts-incident-journal.model';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {policyHash,type PolicyTransaction,type ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {actionableReference} from './notification-decisions.contract';
import {SOURCE_FACT_KIND,SourceFactRecordSchema,sourceControlPolicyId,sourceFactId} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
const savedSchema=z.object({version:z.literal(1),receipt:VisitFollowUpReceiptSchema,receiptHash:z.string().regex(/^[a-f0-9]{64}$/),eventId:z.string().min(1).max(200)}).strict();
/** Reconstructs the committed visit receipt and its genuine Alerts SOURCE, never camera absence. */
export class VisitFollowUpReceiptReader{
  private readonly ledger=createInternalTcpClient({hostEnvKeys:['OPERATIONS_LEDGER_SERVICE_HOST'],portEnvKeys:['OPERATIONS_LEDGER_SERVICE_PORT'],tlsEnabledEnvKeys:['OPERATIONS_LEDGER_SERVICE_TLS_ENABLED'],defaultHost:'operations-ledger-service',defaultPort:7001});
  constructor(private readonly connection:Connection,private readonly sources:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>){}
  async confirmLedger(tenantId:string,factId:string,expectedHash:string){
    if(process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')return false;
    try{const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),internalToken=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!internalToken)return false;
      const raw=await firstValueFrom(this.ledger.send({cmd:'operations.ledger.visit-follow-up.receipt.read.v1'},{tenantId,factId,internalToken}).pipe(timeout(5000)));
      const parsed=VisitFollowUpReceiptResultSchema.safeParse(raw);return parsed.success&&!!parsed.data.data&&parsed.data.data.tenantId===tenantId&&parsed.data.data.factId===factId&&policyHash(parsed.data.data)===expectedHash;
    }catch{return false;}
  }
  async read(tx:PolicyTransaction,policy:ResponsePolicyV1,factId:string){
    const session=tx.session;if(!session?.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())return null;
    const parsed=savedSchema.safeParse(await tx.get('visit-owner-receipt',policyHash(factId)));if(!parsed.success)return null;
    const saved=parsed.data,receipt=saved.receipt,binding=receipt.binding,bound=businessTransitionClockBound(receipt.clockProof.before,receipt.clockProof.after,receipt.occurredAt);
    if(receipt.tenantId!==policy.tenantId||receipt.factId!==factId||saved.receiptHash!==policyHash(receipt)||saved.eventId!==`visit-follow-up:${policyHash([receipt.tenantId,factId])}`||
      !bound||bound.lowerAt<receipt.deadlineAt||bound.errorMs>policy.maxClockErrorMs||binding.policyId!==policy.policyId||binding.policyRevision!==policy.revision||binding.policyHash!==policyHash(policy))return null;
    const admission={version:1,receiptHash:saved.receiptHash,bindingHash:policyHash(binding),eventId:saved.eventId};
    if(policyHash(await tx.get('visit-create-admission',factId))!==policyHash(admission))return null;
    const id=sourceFactId(receipt.tenantId,binding.registryId,saved.eventId,'exact_type'),rows=this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);
    const sourceRow=await rows.findOne({tenantId:receipt.tenantId,policyId:sourceControlPolicyId(receipt.tenantId),kind:SOURCE_FACT_KIND,key:id}).session(session).lean().exec();
    const source=SourceFactRecordSchema.safeParse(sourceRow?.data);if(!source.success)return null;
    const reference=actionableReference(source.data.fact);if(reference.kind!=='source_actionable'||reference.id!==id||reference.tenantId!==receipt.tenantId||reference.registryId!==binding.registryId)return null;
    const original=await this.sources.readCurrentInSession(session,reference);if(!original||original.eventId!==saved.eventId||original.registryId!==binding.registryId||original.typeKey!==binding.typeKey||original.edge!=='exact_type')return null;
    const alert=await this.connection.model<AlertEntity>(AlertEntity.name).findOne({tenantId:receipt.tenantId,id:saved.eventId,incidentId:original.incidentId,cameraId:binding.registryId,incidentJournalRevision:original.sourceRevision,type:binding.typeKey,severity:original.severity,ts:receipt.occurredAt}).session(session).lean().exec();
    if(!alert||isTestReplay(alert)||!alert.payload||typeof alert.payload!=='object')return null;
    const payload={version:1,factId:receipt.factId,visitId:receipt.visitId,areaId:receipt.areaId,cycleId:receipt.cycleId,visitVersion:receipt.visitVersion,deadlineAt:receipt.deadlineAt,occurredAt:receipt.occurredAt,sourceId:binding.sourceId,sourceRevision:binding.sourceRevision,receiptHash:saved.receiptHash};
    if(policyHash(Reflect.get(alert.payload,'visitFollowUp'))!==policyHash(payload))return null;
    const journal=await this.connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name).findOne({tenantId:receipt.tenantId,sourceEventId:saved.eventId,incidentId:original.incidentId,cameraId:binding.registryId,revision:original.sourceRevision,type:binding.typeKey,severity:original.severity,occurredAt:receipt.occurredAt}).session(session).lean().exec();
    return journal?{receipt,receiptHash:saved.receiptHash,reference,original,alert,bound}:null;
  }
  onModuleDestroy(){this.ledger.close();}
}
