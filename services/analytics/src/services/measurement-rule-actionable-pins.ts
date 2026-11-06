import {ServiceUnavailableException} from '@nestjs/common';
import {z} from 'zod';
import type {ClientSession,Connection} from 'mongoose';
import {RuleActionableOwnedOperationV1Schema,RuleActionablePinV1Schema,RuleActionableStatusResultV1Schema,RuleActionableOwnedTerminalV1Schema,
  RuleActionableReleaseResultV1Schema,ruleActionableOperationHash,ruleActionablePinHash,ruleActionableTerminalHash,
  type RuleActionableOwnedOperationV1,type RuleActionablePinV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import type {RuleCheckpointV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {verifiedRuleCheckpoint} from './measurement-v2-rule-checkpoint';
import {touchMeasurementTenant} from './measurement-tenant-fence';
import {RuleActionableHeadV1Schema} from '@veyviz/contracts/dist/measurement-rule-actionable-head-v1';
import type {RuleImmutableOccurrenceEvidenceV1} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import {verifyNativeImmutableOccurrenceInSession} from './measurement-rule-immutable-cut';

const unavailable=()=>new ServiceUnavailableException('measurement_rule_actionable_pin_unavailable');
const marker=(pin:RuleActionablePinV1)=>({operationId:pin.operationId,inputHash:pin.inputHash,pinHash:pin.pinHash});
type StatusRead=(scope:{tenantId:string;operationId:string;inputHash:string})=>Promise<unknown>;
type Authorize=(session:ClientSession,operation:RuleActionableOwnedOperationV1,checkpoints:RuleCheckpointV1[],history:RuleImmutableOccurrenceEvidenceV1[])=>Promise<number>;
const WriterBarrierHeadSchema=RuleActionableHeadV1Schema.extend({episodeId:RuleActionableHeadV1Schema.shape.episodeId.optional()}).strict();
type WriterBarrierHead=z.infer<typeof WriterBarrierHeadSchema>;
const cuts=(operation:RuleActionableOwnedOperationV1)=>'immutableCuts' in operation?operation.immutableCuts??[]:[];
const ruleKey=(head:{registryId:string;ruleId:string})=>JSON.stringify([head.registryId,head.ruleId]);
const barrierIdentity=(checkpoint:RuleCheckpointV1):WriterBarrierHead=>WriterBarrierHeadSchema.parse({tenantId:checkpoint.tenantId,registryId:checkpoint.registryId,
  ruleId:checkpoint.ruleId,...(checkpoint.episodeId?{episodeId:checkpoint.episodeId}:{}),streamGeneration:checkpoint.streamGeneration,
  decisionThrough:checkpoint.decisionThrough,checkpointId:checkpoint.checkpointId,checkpointHash:checkpoint.payloadHash});

/** Both native writers call this before producing effects in their existing transaction. */
export async function fenceWritableRuleCheckpoint(connection:Connection,session:ClientSession,head:Record<string,any>){
  if(!session.inTransaction())throw unavailable();
  const updated=await connection.model('MeasurementRuleCheckpoint').updateOne({_id:head._id,tenantId:head.tenantId,
    registryId:head.registryId,ruleId:head.ruleId,streamGeneration:head.streamGeneration,decisionThrough:head.decisionThrough,
    currentActionablePin:{$exists:false}},{$inc:{writerUseFence:1}},{session}).exec();
  if(updated.matchedCount!==1)throw new ServiceUnavailableException('measurement_rule_checkpoint_pinned_or_changed');
}

/** No clock expiry removes a pin. Only a verified durable Alerts terminal can release it. */
export class MeasurementRuleActionablePins{
  constructor(private readonly connection:Connection,private readonly statusRead:StatusRead){}
  private operations(){return this.connection.model<Record<string,any>>('MeasurementRuleActionableOperation');}
  private heads(){return this.connection.model<Record<string,any>>('MeasurementRuleCheckpoint');}
  private async requireIndex(){
    const indexes=await this.operations().collection.indexes();
    if(!indexes.some(index=>index.name==='measurement_rule_actionable_operation_v1'&&index.unique===true&&
      index.sparse!==true&&index.partialFilterExpression===undefined&&index.expireAfterSeconds===undefined&&index.collation===undefined&&
      JSON.stringify(index.key)===JSON.stringify({tenantId:1,operationId:1})))
      throw new ServiceUnavailableException('measurement_rule_actionable_pin_index_unavailable');
  }
  private checked(raw:unknown){const operation=RuleActionableOwnedOperationV1Schema.parse(raw);
    if(ruleActionableOperationHash(operation)!==operation.inputHash)throw unavailable();return operation;}
  private writerBarriers(operation:RuleActionableOwnedOperationV1,row:Record<string,any>):WriterBarrierHead[]{
    if(!cuts(operation).length){if(row.writerBarrierHeads!==undefined||row.writerBarrierHash!==undefined)throw unavailable();return [];}
    const barriers=z.array(WriterBarrierHeadSchema).min(1).max(16).parse(row.writerBarrierHeads),keys=barriers.map(ruleKey),expected=[...new Set(cuts(operation).map(ruleKey))];
    if(barriers.some(head=>head.tenantId!==operation.tenantId)||new Set(keys).size!==keys.length||keys.length!==expected.length||
      expected.some(key=>!keys.includes(key))||row.writerBarrierHash!==ruleEpisodeHash([operation.inputHash,barriers]))throw unavailable();return barriers;
  }
  private async status(scope:{tenantId:string;operationId:string;inputHash:string}){
    const parsed=RuleActionableStatusResultV1Schema.parse(await this.statusRead({tenantId:scope.tenantId,operationId:scope.operationId,inputHash:scope.inputHash})).data;
    if(!parsed)return null;
    const operation=this.checked(parsed.operation);
    if(operation.tenantId!==scope.tenantId||operation.operationId!==scope.operationId||operation.inputHash!==scope.inputHash||
      parsed.terminal&&ruleActionableTerminalHash(operation,parsed.terminal)!==parsed.terminal.terminalHash)throw unavailable();
    return parsed;
  }
  private async transaction<T>(tenantId:string,work:(session:ClientSession)=>Promise<T>){
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchMeasurementTenant(this.connection,session,tenantId);
        const value=await work(session);return {value,active:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.active)throw unavailable();return result.value;
    }finally{await session.endSession();}
  }
  async acquire(raw:unknown,authorize:Authorize,expectedExistingPinHash?:string){
    if(expectedExistingPinHash!==undefined&&!/^[a-f0-9]{64}$/.test(expectedExistingPinHash))throw unavailable();
    await this.requireIndex();
    const operation=this.checked(raw),scope={tenantId:operation.tenantId,operationId:operation.operationId};
    // An OPEN read is preparation, not consumption. A concurrent abort is checked locally by Alerts.
    const status=await this.status({...scope,inputHash:operation.inputHash});
    if(!status||status.status!=='open'||ruleEpisodeHash(status.operation)!==ruleEpisodeHash(operation))throw unavailable();
    return this.transaction(operation.tenantId,async session=>{
      const existing=await this.operations().findOne(scope).session(session).lean().exec();
      if(existing&&(existing.inputHash!==operation.inputHash||ruleEpisodeHash(existing.operation)!==ruleEpisodeHash(operation)||existing.state!=='active'))throw unavailable();
      const retained=existing?RuleActionablePinV1Schema.parse(existing.pin):null;
      if(expectedExistingPinHash!==undefined&&(!retained||retained.pinHash!==expectedExistingPinHash))throw unavailable();
      if(retained&&(retained.pinHash!==ruleActionablePinHash(retained)||retained.validUntil<=Date.now()||
        retained.tenantId!==operation.tenantId||retained.operationId!==operation.operationId||retained.inputHash!==operation.inputHash||
        ruleEpisodeHash(retained.heads)!==ruleEpisodeHash(operation.heads)||ruleEpisodeHash(retained.immutableCuts??[])!==ruleEpisodeHash(cuts(operation))))throw unavailable();
      const checkpoints:RuleCheckpointV1[]=[],rows=new Map<string,{row:Record<string,any>;identity:WriterBarrierHead}>();
      const readHead=async(expected:{registryId:string;ruleId:string})=>{
        const head=await this.heads().findOne({tenantId:operation.tenantId,registryId:expected.registryId,ruleId:expected.ruleId}).session(session).lean().exec();
        if(!head||head.active!==true)throw unavailable();const checkpoint=verifiedRuleCheckpoint(head.checkpoint);
        if(checkpoint.tenantId!==operation.tenantId||checkpoint.registryId!==expected.registryId||checkpoint.ruleId!==expected.ruleId||
          head.streamGeneration!==checkpoint.streamGeneration||head.decisionThrough!==checkpoint.decisionThrough||
          (retained?(!head.currentActionablePin||ruleEpisodeHash(head.currentActionablePin)!==ruleEpisodeHash(marker(retained))):head.currentActionablePin!==undefined))throw unavailable();
        return {head,checkpoint};
      };
      for(const expected of operation.heads){
        const {head,checkpoint}=await readHead(expected);
        if(checkpoint.tenantId!==operation.tenantId||checkpoint.registryId!==expected.registryId||checkpoint.ruleId!==expected.ruleId||
          checkpoint.episodeId!==expected.episodeId||checkpoint.streamGeneration!==expected.streamGeneration||
          checkpoint.decisionThrough!==expected.decisionThrough||checkpoint.checkpointId!==expected.checkpointId||checkpoint.payloadHash!==expected.checkpointHash||
          head.streamGeneration!==checkpoint.streamGeneration||head.decisionThrough!==checkpoint.decisionThrough||
          (retained?(!head.currentActionablePin||ruleEpisodeHash(head.currentActionablePin)!==ruleEpisodeHash(marker(retained))):head.currentActionablePin!==undefined))throw unavailable();
        rows.set(ruleKey(expected),{row:head,identity:barrierIdentity(checkpoint)});checkpoints.push(checkpoint);
      }
      const history:RuleImmutableOccurrenceEvidenceV1[]=[],writerBarrierHeads:WriterBarrierHead[]=[];
      for(const cut of cuts(operation)){
        const verified=(await verifyNativeImmutableOccurrenceInSession(this.connection,session,cut)).data;history.push(verified);
        const {head,checkpoint}=await readHead(cut),identity=barrierIdentity(checkpoint);
        // This is the genuine current rule writer barrier, never an active evidence head for the old episode.
        if(checkpoint.ruleRevisionId!==verified.closing.checkpoint.ruleRevisionId||checkpoint.ruleHash!==verified.closing.checkpoint.ruleHash||
          ruleEpisodeHash(checkpoint.geometry)!==ruleEpisodeHash(verified.closing.checkpoint.geometry))throw unavailable();
        if(writerBarrierHeads.some(head=>ruleKey(head)===ruleKey(cut)))continue;
        writerBarrierHeads.push(identity);rows.set(ruleKey(cut),{row:head,identity});
      }
      if(existing&&ruleEpisodeHash(this.writerBarriers(operation,existing))!==ruleEpisodeHash(writerBarrierHeads))throw unavailable();
      const horizon=await authorize(session,operation,checkpoints,history),issuedAt=Date.now();
      if(!Number.isSafeInteger(horizon)||horizon<=issuedAt)throw unavailable();
      let pin=retained;
      if(!pin){const fields={version:1 as const,tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash,
        heads:operation.heads,...(cuts(operation).length?{immutableCuts:cuts(operation)}:{}),issuedAt,validUntil:Math.min(issuedAt+5000,horizon),pinHash:'0'.repeat(64)};
        pin=RuleActionablePinV1Schema.parse({...fields,pinHash:ruleActionablePinHash(fields)});}
      if(pin.validUntil<=Date.now()||pin.validUntil>horizon)throw unavailable();
      for(const {row:head,identity:expected} of rows.values()){
        const held=await this.heads().updateOne({_id:head._id,tenantId:operation.tenantId,registryId:expected.registryId,ruleId:expected.ruleId,
          streamGeneration:expected.streamGeneration,decisionThrough:expected.decisionThrough,
          'checkpoint.checkpointId':expected.checkpointId,'checkpoint.payloadHash':expected.checkpointHash,
          ...(retained?{currentActionablePin:marker(retained)}:{currentActionablePin:{$exists:false}})},
          {$set:{currentActionablePin:marker(pin)},$inc:{writerUseFence:1}},{session}).exec();
        if(held.matchedCount!==1)throw unavailable();
      }
      if(!existing)await this.operations().create([{...scope,inputHash:operation.inputHash,operation,state:'active',pin,
        ...(writerBarrierHeads.length?{writerBarrierHeads,writerBarrierHash:ruleEpisodeHash([operation.inputHash,writerBarrierHeads])}:{})}],{session});
      return {data:pin};
    });
  }
  private terminalResult(tenantId:string,operationId:string,inputHash:string,terminal:'committed'|'aborted'){
    return RuleActionableReleaseResultV1Schema.parse({data:{version:1,tenantId,operationId,inputHash,terminal}});
  }
  async release(input:{tenantId:string;operationId:string;inputHash:string;terminal:'committed'|'aborted'}){
    await this.requireIndex();
    const scope={tenantId:input.tenantId,operationId:input.operationId};
    const retained=await this.operations().findOne(scope).readConcern('majority').lean().exec();
    if(retained&&retained.state!=='active'){
      const operation=this.checked(retained.operation),terminal=RuleActionableOwnedTerminalV1Schema.parse(retained.terminal);
      RuleActionableStatusResultV1Schema.parse({data:{operation,status:retained.state,terminal}});
      if(operation.tenantId!==input.tenantId||operation.operationId!==input.operationId||operation.inputHash!==input.inputHash||
        retained.inputHash!==input.inputHash||retained.state!==input.terminal||terminal.status!==input.terminal||
        ruleActionableTerminalHash(operation,terminal)!==terminal.terminalHash)throw unavailable();
      return this.terminalResult(input.tenantId,input.operationId,input.inputHash,input.terminal);
    }
    const current=await this.status(input);
    if(!current||current.status==='open'||current.status!==input.terminal||!current.terminal)throw unavailable();
    const operation=current.operation,terminal=current.terminal,terminalState=current.status;
    const tenant=await this.connection.model<Record<string,any>>('MeasurementWorkFence')
      .findOne({tenantId:input.tenantId,kind:'tenant_control'}).readConcern('majority').lean().exec();
    if(tenant?.purgedAt){
      // A retained purge fence forbids delayed acquisition. A real Alerts terminal can settle a lost release ACK.
      if(await this.operations().exists({tenantId:input.tenantId,state:'active'}).readConcern('majority'))throw unavailable();
      return this.terminalResult(input.tenantId,input.operationId,input.inputHash,terminalState);
    }
    return this.transaction(input.tenantId,async session=>{
      const existing=await this.operations().findOne(scope).session(session).lean().exec();
      if(existing&&(existing.inputHash!==input.inputHash||ruleEpisodeHash(existing.operation)!==ruleEpisodeHash(operation)))throw unavailable();
      if(existing&&existing.state!=='active'){
        if(existing.state!==terminalState||ruleEpisodeHash(existing.terminal)!==ruleEpisodeHash(terminal))throw unavailable();
        return this.terminalResult(input.tenantId,input.operationId,input.inputHash,terminalState);
      }
      if(existing){
        const pin=RuleActionablePinV1Schema.parse(existing.pin);
        if(ruleActionablePinHash(pin)!==pin.pinHash||pin.tenantId!==input.tenantId||pin.operationId!==input.operationId||
          pin.inputHash!==input.inputHash||ruleEpisodeHash(pin.heads)!==ruleEpisodeHash(operation.heads)||
          ruleEpisodeHash(pin.immutableCuts??[])!==ruleEpisodeHash(cuts(operation)))throw unavailable();
        const held=new Map<string,WriterBarrierHead>();
        for(const head of [...operation.heads,...this.writerBarriers(operation,existing)]){
          const prior=held.get(ruleKey(head));if(prior&&ruleEpisodeHash(prior)!==ruleEpisodeHash(head))throw unavailable();held.set(ruleKey(head),head);
        }
        for(const head of held.values()){
          const cleared=await this.heads().updateOne({tenantId:input.tenantId,registryId:head.registryId,ruleId:head.ruleId,
            streamGeneration:head.streamGeneration,decisionThrough:head.decisionThrough,
            'checkpoint.checkpointId':head.checkpointId,'checkpoint.payloadHash':head.checkpointHash,currentActionablePin:marker(pin)},
            {$unset:{currentActionablePin:1},$inc:{writerUseFence:1}},{session}).exec();
          if(cleared.matchedCount!==1)throw unavailable();
        }
        const done=await this.operations().updateOne({...scope,inputHash:input.inputHash,state:'active'},
          {$set:{state:terminalState,terminal},$unset:{pin:1}},{session}).exec();
        if(done.matchedCount!==1)throw unavailable();
      }else{
        // This tombstone also serializes release-before-delayed-acquire on the unique operation key.
        await this.operations().create([{...scope,inputHash:input.inputHash,operation,state:terminalState,terminal}],{session});
      }
      return this.terminalResult(input.tenantId,input.operationId,input.inputHash,terminalState);
    });
  }
}
