import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { Types, type Connection, type Model } from 'mongoose';
import { z } from 'zod';
import { MongoResponsePolicyStore, RESPONSE_POLICY_MODEL, type ResponsePolicyRecord } from '../response-policy/response-policy.store';
import { ResponsePolicyV1Schema, locationKey, policyHash, policyWithdrawalCutoff, type Head } from '../response-policy/response-policy.contract';
import { sourceControlPolicyId } from './source-owner/notification-source-owner.contract';
import { PolicyCandidateSnapshotSchema } from './source-owner/notification-policy-manifest';
import { I4_PENDING_INDEX, I4_PENDING_INDEX_KEYS, I4_PENDING_INDEX_PARTIAL } from './notification-pending-owner';
import { LedgerDeadlineReceiptReader } from './ledger-deadline-receipt-reader';
import { LedgerDeadlineHistoricalOwner } from './ledger-deadline-historical-owner';
const pendingSchema=z.object({version:z.literal(1),tenantId:z.string().min(1).max(200),factId:z.string().min(1).max(200),bodyHash:z.string().regex(/^[a-f0-9]{64}$/),status:z.enum(['pending','complete']),nextAttemptAt:z.number().int().nonnegative().safe().optional()}).strict();
const unavailable=()=>new Error('ledger_registration_unavailable');
/** Replays only the immutable candidate snapshot captured with the original SOURCE. */
@Injectable()
export class LedgerDeadlineRegistrationDispatcher implements OnModuleInit,OnModuleDestroy {
 private readonly rows:Model<ResponsePolicyRecord<unknown>>;private readonly store:MongoResponsePolicyStore;
 private poller?:AdaptivePoller;private cursor:{time:number;id:string}|null=null;private draining=false;
 constructor(private readonly connection:Connection,private readonly reader:LedgerDeadlineReceiptReader|undefined,private readonly owner:LedgerDeadlineHistoricalOwner|undefined){
  this.rows=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);this.store=new MongoResponsePolicyStore(connection);
 }
 private async process(tenantId:string,factId:string,bodyHash:string){
  if(!this.reader||!this.owner)throw unavailable();
  const reader=this.reader,owner=this.owner,receiptScope=`i3-ledger-deadline:${policyHash(tenantId)}`;
  const found=await this.store.transaction(tenantId,receiptScope,async tx=>{
   const value=await reader.read(tx,tenantId,factId);if(!value||policyHash(value.receipt.body)!==bodyHash||!tx.session)throw unavailable();
   const snapshotRow=await this.rows.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-candidates',key:value.original.causalActionId}).session(tx.session).lean().exec();
   const snapshot=PolicyCandidateSnapshotSchema.parse(snapshotRow?.data);
   if(snapshot.tenantId!==tenantId||snapshot.registryId!==value.original.registryId||snapshot.causalActionId!==value.original.causalActionId)throw unavailable();
   return {body:value.receipt.body,snapshot};
  });
  const revisions=new Map<string,{policyId:string;revision:number;policyHash:string}>();
  for(const item of [...found.snapshot.candidates,...found.snapshot.pinnedCases]){
   const key=policyHash([item.policyId,item.revision]),old=revisions.get(key);
   if(old&&old.policyHash!==item.policyHash)throw unavailable();revisions.set(key,{policyId:item.policyId,revision:item.revision,policyHash:item.policyHash});
  }
  for(const item of revisions.values()){
   const candidate=await this.store.transaction(tenantId,item.policyId,async tx=>{
    const head=await tx.get<Head>('head','head');if(!head)throw unavailable();
    if(item.revision<=policyWithdrawalCutoff(head))return {kind:'withdrawn' as const};
    const parsed=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(item.revision)));
    if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.policyId!==item.policyId||parsed.data.revision!==item.revision||policyHash(parsed.data)!==item.policyHash)throw unavailable();
    const policy=parsed.data,registryId=found.body.registryId??found.body.cameraId;
    const selectors=policy.selectors.filter(selector=>selector.kind==='ledger_overdue'&&selector.sourceId===`ledger-deadline:${found.body.deadline.kind}`&&selector.domainClass==='operational'&&selector.registryIds.includes(registryId));
    if(!selectors.length)return {kind:'ineligible' as const};
    if(!head.enabled||head.publishedRevision!==item.revision)throw unavailable();
    const state=await tx.latestCase(locationKey(policy.location));
    if(!state||state.status!=='active'||state.revision!==item.revision)throw unavailable();
    return {kind:'eligible' as const,caseId:state.id,selectors:selectors.map(selector=>selector.id)};
   });
   if(candidate.kind!=='eligible')continue;
   for(const selectorId of candidate.selectors){
    const result=await owner.register({tenantId,policyId:item.policyId,selectorId,factId,caseId:candidate.caseId});
    if(!result||!['registered','duplicate'].includes(result.status))throw unavailable();
   }
  }
 }
 async tick(now=new Date()){
  if(process.env.I3_LEDGER_PATH_QUALIFIED!=='true'||!this.reader||!this.owner||this.draining)return false;
  this.draining=true;
  try{
   const indexes=await this.rows.collection.indexes();
   if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)&&!index.unique&&!index.sparse&&!index.collation&&index.hidden!==true&&index.expireAfterSeconds===undefined))throw unavailable();
   const tail=this.cursor?{$or:[{'data.nextAttemptAt':{$gt:this.cursor.time}},{'data.nextAttemptAt':this.cursor.time,_id:{$gt:new Types.ObjectId(this.cursor.id)}}]}:{};
   const rows=await this.rows.find({kind:'i3.ledger-registration','data.status':'pending','data.nextAttemptAt':{$lte:now.getTime()},...tail}).sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).lean().exec();
   for(const row of rows){
    const parsed=pendingSchema.safeParse(row.data);if(!parsed.success||parsed.data.status!=='pending'||row.tenantId!==parsed.data.tenantId||row.policyId!==`i3-ledger-deadline:${policyHash(row.tenantId)}`||row.key!==policyHash(parsed.data.factId))continue;
    let complete=false;try{await this.process(row.tenantId,parsed.data.factId,parsed.data.bodyHash);complete=true;}catch{/* Preserve the obligation and retry later. */}
    try{await this.store.transaction(row.tenantId,row.policyId,async tx=>{
      const current=pendingSchema.safeParse(await tx.get('i3.ledger-registration',row.key));
      if(!current.success||current.data.status!=='pending'||current.data.bodyHash!==parsed.data.bodyHash||current.data.factId!==parsed.data.factId)return;
      await tx.put('i3.ledger-registration',row.key,{...current.data,status:complete?'complete':'pending',...(complete?{}:{nextAttemptAt:now.getTime()+30000})});
    });}catch{/* Tenant fence or storage failure leaves the original obligation. */}
   }
   const last=rows.at(-1),data=last&&pendingSchema.safeParse(last.data);
   this.cursor=rows.length===32&&last&&data?.success&&Number.isSafeInteger(data.data.nextAttemptAt)?{time:data.data.nextAttemptAt!,id:String(Reflect.get(last,'_id'))}:null;
   return rows.length>0;
  }finally{this.draining=false;}
 }
 onModuleInit(){if(process.env.I3_LEDGER_PATH_QUALIFIED==='true'&&this.reader&&this.owner)this.poller=startAdaptivePoller({activeIntervalMs:5000,maxIdleIntervalMs:30000},async()=>{try{return await this.tick();}catch{this.cursor=null;return false;}});}
 onModuleDestroy(){this.poller?.stop();}
}
