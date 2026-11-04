import type {ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ServiceUnavailableException} from '@nestjs/common';
import {Types,type Connection,type Model} from 'mongoose';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {TriggerSchema,occurrenceId,occurrencePolicyId,type Trigger} from './notification-decisions.contract';
import type {PendingNotificationOccurrences} from './notification-decisions.recovery';

export const I4_PENDING_INDEX='i4_pending_occurrence_due_v1';
export const I4_PENDING_INDEX_KEYS={kind:1,'data.status':1,'data.nextAttemptAt':1,_id:1} as const;
// $exists is supported by older Mongo partial indexes; kind is an equality prefix in every query.
export const I4_PENDING_INDEX_PARTIAL={'data.nextAttemptAt':{$exists:true}} as const;
/** Native Alerts owner page only. The separately admitted index is checked, never created here. */
export class MongoPendingNotificationOccurrences implements PendingNotificationOccurrences {
  private readonly rows:Model<ResponsePolicyRecord>;private nextStatus=0;
  private readonly statuses=['collecting','held','resolved'] as const;
  constructor(connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  async page(after:string|null,limit:32):Promise<{triggers:Trigger[];next:string|null}>{
    if(limit!==32)throw new Error('notification_pending_bound_invalid');
    const indexes=await this.rows.collection.indexes();
    const expected=JSON.stringify(I4_PENDING_INDEX_KEYS),partial=JSON.stringify(I4_PENDING_INDEX_PARTIAL);
    if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===expected&&JSON.stringify(index.partialFilterExpression)===partial))
      throw new ServiceUnavailableException('notification_pending_index_unavailable');
    let status: 'collecting'|'held'|'resolved',cursor:{time:number;id:string}|undefined;
    if(after===null)status=this.statuses[this.nextStatus++%this.statuses.length];
    else{
      let parsed:unknown;try{parsed=JSON.parse(Buffer.from(after,'base64url').toString('utf8'));}catch{throw new Error('notification_pending_cursor_invalid');}
      if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('notification_pending_cursor_invalid');
      const value=parsed as Record<string,unknown>;
      const found=this.statuses.find(item=>item===value.status);
      if(Object.keys(value).sort().join(',')!=='id,status,time'||!found||!Number.isSafeInteger(value.time)||
        typeof value.id!=='string'||!/^[a-f0-9]{24}$/.test(value.id)||!Types.ObjectId.isValid(value.id))throw new Error('notification_pending_cursor_invalid');
      status=found;cursor={time:value.time as number,id:value.id};
    }
    const tail=cursor?{$or:[{'data.nextAttemptAt':{$gt:cursor.time}},
      {'data.nextAttemptAt':cursor.time,_id:{$gt:new Types.ObjectId(cursor.id)}}]}:{};
    const rows=await this.rows.find({kind:'i4.intent',key:'head','data.status':status,'data.nextAttemptAt':{$lte:Date.now()},...tail})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).lean().exec();
    const triggers:Trigger[]=[];
    for(const row of rows){const parsed=TriggerSchema.safeParse(row.data?.trigger);
      // A malformed row is never authority; skip it while retaining its cursor position so it cannot starve other tenants.
      if(!parsed.success||parsed.data.tenantId!==row.tenantId||row.policyId!==occurrencePolicyId(occurrenceId(parsed.data))||!Number.isSafeInteger(row.data?.nextAttemptAt))continue;
      triggers.push(parsed.data);
    }
    const last=rows.at(-1);
    return {triggers,next:rows.length===32&&last?Buffer.from(JSON.stringify({status,time:last.data.nextAttemptAt,id:String(last._id)})).toString('base64url'):null};
  }
}




/** Same admitted index, independently bounded configured-effect candidate page. */
export class MongoPendingConfiguredActionJoins {
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(private readonly connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  async page(after:string|null,limit:32){
    if(limit!==32)throw new Error('notification_pending_bound_invalid');
    const indexes=await this.rows.collection.indexes();
    if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)))throw new ServiceUnavailableException('notification_pending_index_unavailable');
    let cursor:{time:number;id:string}|undefined;
    if(after!==null){let raw:unknown;try{raw=JSON.parse(Buffer.from(after,'base64url').toString('utf8'));}catch{throw new Error('notification_pending_cursor_invalid');}
      if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('notification_pending_cursor_invalid');
      const item=raw as Record<string,unknown>;
      if(Object.keys(item).sort().join(',')!=='id,time'||!Number.isSafeInteger(item.time)||typeof item.id!=='string'||!/^[a-f0-9]{24}$/.test(item.id))throw new Error('notification_pending_cursor_invalid');
      cursor={time:item.time as number,id:item.id};
    }
    const tail=cursor?{$or:[{'data.nextAttemptAt':{$gt:cursor.time}},{'data.nextAttemptAt':cursor.time,_id:{$gt:new Types.ObjectId(cursor.id)}}]}:{};
    const rows=await this.rows.find({kind:'i4.configured-effect-pending','data.status':'awaiting_effect_and_source','data.nextAttemptAt':{$lte:Date.now()},...tail})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).lean().exec();
    const items=rows.filter(row=>typeof row.tenantId==='string'&&row.tenantId.length>0&&typeof row.policyId==='string'&&
      row.policyId.startsWith('i4-configured-detection:')&&typeof row.key==='string'&&Number.isSafeInteger(row.data?.nextAttemptAt))
      .map(row=>({tenantId:row.tenantId,policyId:row.policyId,key:row.key}));
    const last=rows.at(-1);
    return {items,next:rows.length===32&&last?Buffer.from(JSON.stringify({time:last.data.nextAttemptAt,id:String(last._id)})).toString('base64url'):null};
  }
  async defer(item:{tenantId:string;policyId:string;key:string}){
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,item.tenantId);
        await this.rows.updateOne({...item,kind:'i4.configured-effect-pending','data.status':'awaiting_effect_and_source'},
          {$set:{'data.nextAttemptAt':Date.now()+30000}},{session}).exec();return {completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('notification_pending_defer_unconfirmed');
    }finally{await session.endSession();}
  }
}

/** Same admitted index; exact bounded policy continuation page. */
export class MongoPendingConfiguredPolicyDecisions {
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(private readonly connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  async page(after:string|null,limit:32){
    if(limit!==32)throw new Error('notification_pending_bound_invalid');
    const indexes=await this.rows.collection.indexes();
    if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)))throw new ServiceUnavailableException('notification_pending_index_unavailable');
    let cursor:{time:number;id:string}|undefined;
    if(after!==null){let raw:unknown;try{raw=JSON.parse(Buffer.from(after,'base64url').toString('utf8'));}catch{throw new Error('notification_pending_cursor_invalid');}
      if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('notification_pending_cursor_invalid');
      const item=raw as Record<string,unknown>;
      if(Object.keys(item).sort().join(',')!=='id,time'||!Number.isSafeInteger(item.time)||typeof item.id!=='string'||!/^[a-f0-9]{24}$/.test(item.id))throw new Error('notification_pending_cursor_invalid');
      cursor={time:item.time as number,id:item.id};
    }
    const tail=cursor?{$or:[{'data.nextAttemptAt':{$gt:cursor.time}},{'data.nextAttemptAt':cursor.time,_id:{$gt:new Types.ObjectId(cursor.id)}}]}:{};
    const rows=await this.rows.find({kind:'i4.configured-policy-pending','data.status':'pending','data.nextAttemptAt':{$lte:Date.now()},...tail})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).lean().exec();
    const items=rows.filter(row=>typeof row.tenantId==='string'&&row.tenantId.length>0&&typeof row.policyId==='string'&&
      row.policyId.startsWith('i4-configured-detection:')&&typeof row.key==='string'&&Number.isSafeInteger(row.data?.nextAttemptAt))
      .map(row=>({tenantId:row.tenantId,policyId:row.policyId,key:row.key}));
    const last=rows.at(-1);
    return {items,next:rows.length===32&&last?Buffer.from(JSON.stringify({time:last.data.nextAttemptAt,id:String(last._id)})).toString('base64url'):null};
  }
  async defer(item:{tenantId:string;policyId:string;key:string}){
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,item.tenantId);
        await this.rows.updateOne({...item,kind:'i4.configured-policy-pending','data.status':'pending'},
          {$set:{'data.nextAttemptAt':Date.now()+30000}},{session}).exec();return {completed:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('notification_pending_defer_unconfirmed');
    }finally{await session.endSession();}
  }
}
