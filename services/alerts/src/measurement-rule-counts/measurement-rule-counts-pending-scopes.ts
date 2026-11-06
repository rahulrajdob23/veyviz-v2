import {Types,type Connection,type Model} from 'mongoose';
import {z} from 'zod';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {CountScopeSchema,scopeKey,type CountScope} from './measurement-rule-counts.contract';
import type {CountPendingScopes} from './measurement-rule-counts-recovery';

const cursorSchema=z.object({dueAt:z.number().finite().nonnegative(),id:z.string().regex(/^[a-f0-9]{24}$/)}).strict();
const decode=(raw:string)=>{try{
  if(raw.length>1024||!/^[A-Za-z0-9_-]+$/.test(raw))throw new Error();
  const value=cursorSchema.parse(JSON.parse(Buffer.from(raw,'base64url').toString('utf8')));
  if(encode(value.dueAt,value.id)!==raw)throw new Error();return value;
}catch{throw new Error('count_pending_scope_cursor_invalid');}};
const encode=(dueAt:number,id:string)=>Buffer.from(JSON.stringify({dueAt,id})).toString('base64url');
/** Bounded discovery of due heads. Every consumer still performs its own tenant and source fences. */
export class MongoCountPendingScopes implements CountPendingScopes{
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(connection:Connection,private readonly clock:()=>number=Date.now){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private async assertIndex(){
    const indexes=await this.rows.collection.listIndexes().toArray();
    const index=indexes.find(item=>item.name==='response_policy_count_pending_due_v1');
    if(!index||JSON.stringify(index.key)!==JSON.stringify({'data.dueAt':1,_id:1})||
      JSON.stringify(index.partialFilterExpression)!==JSON.stringify({kind:'count_progress',key:'head','data.status':'pending'})||
      index.unique===true||index.sparse===true||index.hidden===true||index.expireAfterSeconds!==undefined||index.collation!==undefined)
      throw new Error('count_pending_scope_index_unavailable');
  }
  async page(after:string|null,limit:32){
    if(limit!==32)throw new Error('count_pending_scope_limit_invalid');
    await this.assertIndex();
    const now=this.clock();if(!Number.isSafeInteger(now)||now<0)throw new Error('count_pending_scope_clock_invalid');
    const cursor=after===null?null:decode(after),filter:Record<string,unknown>={kind:'count_progress',key:'head','data.status':'pending',
      'data.dueAt':{$type:'number',$gte:0,$lte:now},_id:{$type:'objectId'}};
    if(cursor)filter.$or=[{'data.dueAt':{$gt:cursor.dueAt}},{'data.dueAt':cursor.dueAt,_id:{$gt:new Types.ObjectId(cursor.id)}}];
    const rows=await this.rows.find(filter).sort({'data.dueAt':1,_id:1}).limit(limit+1).readConcern('majority').maxTimeMS(3000).lean().exec();
    const page=rows.slice(0,limit),scopes:CountScope[]=[];
    for(const row of page){const scope=CountScopeSchema.safeParse(row.data?.scope);
      if(!scope.success||scope.data.tenantId!==row.tenantId||row.policyId!==scopeKey(scope.data)||
        !Number.isSafeInteger(row.data?.dueAt)||row.data.dueAt<0||row.data.dueAt>now)continue;
      scopes.push(scope.data);
    }
    const last=page.at(-1),due=last?.data?.dueAt,id=last?String(last._id):'';
    if(rows.length>limit&&(typeof due!=='number'||!Number.isFinite(due)||due<0||!/^[a-f0-9]{24}$/.test(id)))throw new Error('count_pending_scope_row_invalid');
    return {scopes,next:rows.length>limit?encode(due,id):null};
  }
}
