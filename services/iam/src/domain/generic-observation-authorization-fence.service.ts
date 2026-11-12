import {ref} from '@veyviz/contracts/dist/response-policy-v1';
import {createHash,randomUUID} from 'node:crypto';
import type {ClientSession,Connection} from 'mongoose';
import {GenericObservationGrantAckSchema,GenericObservationGrantBlockSchema,type GenericObservationGrantBlock,type GenericObservationGrantConfirm} from '@veyviz/contracts/dist/generic-observation-grant-v1';

/** The transport must authenticate Alerts and the receiver must reread this owner's command. */
export interface GenericObservationBlockTransport { block(input:GenericObservationGrantBlock):Promise<unknown>; confirm?(input:GenericObservationGrantConfirm):Promise<unknown>; }
type Guard={_id:string;revision?:number;globalPending?:string|null;pending?:string|null;activeTenants?:number};
type Cohort={_id:string;tenantId:string;registryId:string;clientId:string;generation:number;enabled:boolean};
type Command={_id:string;scope:string;phase:'reserved'|'blocked'|'applied'|'cancelled';blocks:GenericObservationGrantBlock[];confirmations?:GenericObservationGrantConfirm[]};
const unavailable=()=>new Error('generic_observation_authorization_unavailable');
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * IAM-owned durable reservation. An unknown BLOCK or mutation result remains pending: recovery
 * can redeliver the blocks or explicitly cancel, but never replays a user mutation callback.
 * All enrollment and relevant IAM mutations contend on the same global revision row.
 */
export class GenericObservationAuthorizationFence {
 constructor(private readonly connection:Connection,private readonly transport:GenericObservationBlockTransport){}
 private get database(){if(!this.connection.db)throw unavailable();return this.connection.db;}
 private get guards(){return this.database.collection<Guard>('generic_observation_authorization_guards');}
 private get cohorts(){return this.database.collection<Cohort>('generic_observation_authorization_cohorts');}
 private get commands(){return this.database.collection<Command>('generic_observation_authorization_commands');}
 async onModuleInit(){await this.guards.updateOne({_id:'global'},{$setOnInsert:{revision:0,globalPending:null,activeTenants:0}},{upsert:true});await this.guards.createIndex({pending:1},{name:'generic_observation_pending_guard',partialFilterExpression:{pending:{$type:'string'}}});await this.cohorts.createIndex({enabled:1,tenantId:1,_id:1},{name:'generic_observation_tenant_cohorts'});await this.cohorts.createIndex({enabled:1,_id:1},{name:'generic_observation_global_cohorts'});}
 private async transaction<T>(fn:(session:ClientSession)=>Promise<T>){const session=await this.connection.startSession();try{let result!:T;await session.withTransaction(async()=>{result=await fn(session);},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});return result;}finally{await session.endSession();}}
 private async touchGlobal(session:ClientSession){const changed=await this.guards.updateOne({_id:'global'},{$inc:{revision:1}},{session});if(changed.matchedCount!==1)throw unavailable();const row=await this.guards.findOne({_id:'global'},{session});if(!row||row.globalPending||!Number.isSafeInteger(row.activeTenants)||row.activeTenants!<0)throw unavailable();}
 /** Enrollment is called only after current IAM and camera/client authority have been verified. */
 async enroll(tenantId:string,registryId:string,clientId:string){ref.parse(tenantId);ref.parse(registryId);ref.parse(clientId);return this.transaction(async session=>{await this.touchGlobal(session);const guard=await this.guards.findOne({_id:`tenant:${tenantId}`},{session});if(guard?.pending)throw unavailable();const id=digest([tenantId,registryId,clientId]);await this.cohorts.updateOne({_id:id},{$setOnInsert:{tenantId,registryId,clientId,generation:0,enabled:true}},{upsert:true,session});return id;});}
 /** Current authorization is checked both before reservation and while its global guard is held. */
 async arm(tenantId:string,registryId:string,clientId:string,requestId:string,authorize:()=>Promise<boolean>,payloadHash:string){
  ref.parse(requestId);if(!/^[a-f0-9]{64}$/.test(payloadHash)||!await authorize())throw unavailable();const commandId=`observation-arm:${digest([tenantId,clientId,requestId,'iam'])}`,scopeKey=`tenant:${tenantId}`;
  let command=await this.commands.findOne({_id:commandId},{readConcern:{level:'majority'}});
  if(command){const block=command.blocks[0];if(command.blocks.length!==1||block?.tenantId!==tenantId||block.registryId!==registryId||block.clientId!==clientId||block.issuer!=='iam'||block.requestHash!==digest({version:1,tenantId:block.tenantId,registryId:block.registryId,clientId:block.clientId,issuer:block.issuer,generation:block.generation,commandId:block.commandId,operation:'enroll',payloadHash}))throw unavailable();if(command.phase==='cancelled')throw unavailable();if(command.phase==='applied')return this.redeliverConfirmation(commandId);}
  else {await this.enroll(tenantId,registryId,clientId);command=await this.transaction(async session=>{await this.touchGlobal(session);const guard=await this.guards.updateOne({_id:scopeKey,$or:[{pending:null},{pending:{$exists:false}}]},{$set:{pending:commandId}},{upsert:true,session});if(guard.matchedCount+guard.upsertedCount!==1)throw unavailable();await this.guards.updateOne({_id:'global'},{$inc:{activeTenants:1}},{session});
   const id=digest([tenantId,registryId,clientId]),cohort=await this.cohorts.findOne({_id:id,enabled:true},{session});if(!cohort)throw unavailable();const generation=cohort.generation+1;if(!Number.isSafeInteger(generation))throw unavailable();
   const changed=await this.cohorts.updateOne({_id:id,generation:cohort.generation},{$set:{generation}},{session});if(changed.modifiedCount!==1)throw unavailable();
   const base={version:1 as const,tenantId,registryId,clientId,issuer:'iam' as const,generation,commandId};const block=GenericObservationGrantBlockSchema.parse({...base,requestHash:digest({...base,operation:'enroll',payloadHash})});const saved:Command={_id:commandId,scope:scopeKey,phase:'reserved',blocks:[block]};await this.commands.insertOne(saved,{session});return saved;});}
  await this.redeliverBlocks(commandId);if(!await authorize())throw unavailable();
  await this.transaction(async session=>{const serial=await this.guards.updateOne({_id:'global',globalPending:null,activeTenants:{$gt:0}},{$inc:{revision:1}},{session});if(serial.modifiedCount!==1)throw unavailable();const guard=await this.guards.findOne({_id:scopeKey,pending:commandId},{session}),current=await this.commands.findOne({_id:commandId,phase:'blocked'},{session});if(!guard||!current)throw unavailable();
   const value:GenericObservationGrantConfirm={...command.blocks[0],enabled:true,outcome:'applied',authorityHash:digest({version:1,block:command.blocks[0],authority:'current-machine-ingest'})};
   const changed=await this.commands.updateOne({_id:commandId,phase:'blocked'},{$set:{phase:'applied',confirmations:[value]}},{session});if(changed.modifiedCount!==1)throw unavailable();return value;});
  return this.redeliverConfirmation(commandId);
 }
 async redeliverConfirmation(commandId:string){const command=await this.readCommand(commandId);if(command.phase!=='applied'||command.confirmations?.length!==1||!this.transport.confirm)throw unavailable();const confirm=command.confirmations[0],ack=GenericObservationGrantAckSchema.parse(await this.transport.confirm(confirm));
  if(ack.tenantId!==confirm.tenantId||ack.registryId!==confirm.registryId||ack.clientId!==confirm.clientId||ack.issuer!==confirm.issuer||ack.generation!==confirm.generation||ack.commandId!==commandId||ack.requestHash!==confirm.requestHash||ack.currentGeneration!==confirm.generation||(ack.state!=='confirmed'||ack.result==='stale'))throw unavailable();
  await this.transaction(async session=>{const changed=await this.guards.updateOne({_id:command.scope,pending:commandId},{$set:{pending:null}},{session});if(changed.modifiedCount!==1){const guard=await this.guards.findOne({_id:command.scope},{session});if(!guard||guard.pending)throw unavailable();return;}const count=await this.guards.updateOne({_id:'global',activeTenants:{$gt:0}},{$inc:{activeTenants:-1,revision:1}},{session});if(count.modifiedCount!==1)throw unavailable();});return confirm;
 }
 /** A single IAM-owned snapshot; later effects must still fence the Alerts generation. */
 async readCurrentArm(input:{tenantId:string;registryId:string;clientId:string;requestId:string;payloadHash:string}){
  if(!/^[a-f0-9]{64}$/.test(input.payloadHash))throw unavailable();const commandId=`observation-arm:${digest([input.tenantId,input.clientId,input.requestId,'iam'])}`;
  return this.transaction(async session=>{const global=await this.guards.findOne({_id:'global'},{session}),guard=await this.guards.findOne({_id:`tenant:${input.tenantId}`},{session});
   if(!global||global.globalPending||!guard||guard.pending)throw unavailable();
   const command=await this.commands.findOne({_id:commandId,phase:'applied'},{session}),cohort=await this.cohorts.findOne({_id:digest([input.tenantId,input.registryId,input.clientId]),enabled:true},{session});
   if(!command||command.blocks.length!==1||command.confirmations?.length!==1||!cohort||cohort.tenantId!==input.tenantId||cohort.registryId!==input.registryId||cohort.clientId!==input.clientId)throw unavailable();const block=command.blocks[0],confirmed=command.confirmations[0];
   const requestHash=digest({version:1,tenantId:input.tenantId,registryId:input.registryId,clientId:input.clientId,issuer:'iam',generation:block.generation,commandId,operation:'enroll',payloadHash:input.payloadHash});
   if(block.tenantId!==input.tenantId||block.registryId!==input.registryId||block.clientId!==input.clientId||block.issuer!=='iam'||block.commandId!==commandId||block.requestHash!==requestHash||cohort.generation!==block.generation||!confirmed.enabled||confirmed.outcome!=='applied'||confirmed.tenantId!==input.tenantId||confirmed.registryId!==input.registryId||confirmed.clientId!==input.clientId||confirmed.issuer!=='iam'||confirmed.commandId!==commandId||confirmed.generation!==block.generation||confirmed.requestHash!==requestHash||confirmed.authorityHash!==digest({version:1,block:{version:1,tenantId:block.tenantId,registryId:block.registryId,clientId:block.clientId,issuer:block.issuer,generation:block.generation,commandId:block.commandId,requestHash:block.requestHash},authority:'current-machine-ingest'}))throw unavailable();
   return {version:1 as const,...input,generation:block.generation,commandId,requestHash};});
 }
 async readCommand(commandId:string){const command=await this.commands.findOne({_id:commandId},{readConcern:{level:'majority'}});if(!command)throw unavailable();return command;}
 /** Recovery redelivers only the retained BLOCK command, never the user mutation. */
 async redeliverBlocks(commandId:string){
  const command=await this.commands.findOne({_id:commandId});if(!command||!['reserved','blocked'].includes(command.phase))throw unavailable();
  if(command.phase==='blocked')return;
  for(const block of command.blocks){const ack=GenericObservationGrantAckSchema.parse(await this.transport.block(block));if(ack.tenantId!==block.tenantId||ack.registryId!==block.registryId||ack.clientId!==block.clientId||ack.issuer!==block.issuer||ack.generation!==block.generation||ack.commandId!==block.commandId||ack.requestHash!==block.requestHash||ack.currentGeneration!==block.generation||ack.state!=='blocked'||ack.result==='stale')throw unavailable();}
  await this.transaction(async session=>{const changed=await this.commands.updateOne({_id:commandId,phase:'reserved'},{$set:{phase:'blocked'}},{session});if(changed.modifiedCount!==1)throw unavailable();});
 }
 /** Authorized abort releases only the reservation; already blocked projections stay blocked. */
 async cancelPending(commandId:string){return this.transaction(async session=>{const command=await this.commands.findOne({_id:commandId,phase:{$in:['reserved','blocked']}},{session});if(!command)throw unavailable();const changed=await this.commands.updateOne({_id:commandId,phase:command.phase},{$set:{phase:'cancelled'}},{session});if(changed.modifiedCount!==1)throw unavailable();const global=command.scope==='global';const guard=global?{_id:'global',globalPending:commandId}:{_id:command.scope,pending:commandId};const update=global?{$set:{globalPending:null}}:{$set:{pending:null}};const released=await this.guards.updateOne(guard,update,{session});if(released.modifiedCount!==1)throw unavailable();if(!global){const count=await this.guards.updateOne({_id:'global',activeTenants:{$gt:0}},{$inc:{activeTenants:-1,revision:1}},{session});if(count.modifiedCount!==1)throw unavailable();}});}
 async run<T>(scope:{tenantId:string}|{global:true},operation:string,handler:(session:ClientSession)=>Promise<T>):Promise<T>{
  if('tenantId' in scope)ref.parse(scope.tenantId);
  const commandId=randomUUID();const scopeKey='global' in scope?'global':`tenant:${scope.tenantId}`;
  const reservation=await this.transaction(async session=>{await this.touchGlobal(session);
   if('global' in scope){const global=await this.guards.findOne({_id:'global'},{session});if(!global||global.activeTenants!==0||await this.guards.findOne({pending:{$type:'string'}},{session}))throw unavailable();await this.guards.updateOne({_id:'global'},{$set:{globalPending:commandId}},{session});}
   else {const result=await this.guards.updateOne({_id:scopeKey,$or:[{pending:null},{pending:{$exists:false}}]},{$set:{pending:commandId}},{upsert:true,session});if(result.matchedCount+result.upsertedCount!==1)throw unavailable();await this.guards.updateOne({_id:'global'},{$inc:{activeTenants:1}},{session});}
   const query='global' in scope?{enabled:true}:{enabled:true,tenantId:scope.tenantId};const members=await this.cohorts.find(query,{session}).sort({_id:1}).limit(5001).toArray();if(members.length>5000)throw unavailable();
   if(members.length===0){const result=await handler(session);const guard='global' in scope?{_id:'global',globalPending:commandId}:{_id:scopeKey,pending:commandId};const update='global' in scope?{$set:{globalPending:null}}:{$set:{pending:null}};const released=await this.guards.updateOne(guard,update,{session});if(released.modifiedCount!==1)throw unavailable();if(!('global' in scope)){const count=await this.guards.updateOne({_id:'global',activeTenants:{$gt:0}},{$inc:{activeTenants:-1,revision:1}},{session});if(count.modifiedCount!==1)throw unavailable();}return {done:true as const,result};}
   const blocks:GenericObservationGrantBlock[]=[];for(const member of members){const generation=member.generation+1;if(!Number.isSafeInteger(generation)||generation<1)throw unavailable();const changed=await this.cohorts.updateOne({_id:member._id,generation:member.generation,enabled:true},{$set:{generation}},{session});if(changed.modifiedCount!==1)throw unavailable();const base={version:1 as const,tenantId:member.tenantId,registryId:member.registryId,clientId:member.clientId,issuer:'iam' as const,generation,commandId};blocks.push(GenericObservationGrantBlockSchema.parse({...base,requestHash:digest({...base,operation})}));}
   const saved:Command={_id:commandId,scope:scopeKey,phase:'reserved',blocks};await this.commands.insertOne(saved,{session});return {done:false as const};});
  if(reservation.done)return reservation.result;
  await this.redeliverBlocks(commandId);
  return this.transaction(async session=>{const current=await this.commands.findOne({_id:commandId,phase:'blocked'},{session});if(!current)throw unavailable();const result=await handler(session);const changed=await this.commands.updateOne({_id:commandId,phase:'blocked'},{$set:{phase:'applied'}},{session});if(changed.modifiedCount!==1)throw unavailable();const guard='global' in scope?{_id:'global',globalPending:commandId}:{_id:scopeKey,pending:commandId};const update='global' in scope?{$set:{globalPending:null}}:{$set:{pending:null}};const released=await this.guards.updateOne(guard,update,{session});if(released.modifiedCount!==1)throw unavailable();if(!('global' in scope)){const count=await this.guards.updateOne({_id:'global',activeTenants:{$gt:0}},{$inc:{activeTenants:-1,revision:1}},{session});if(count.modifiedCount!==1)throw unavailable();}return result;});
 }
}
