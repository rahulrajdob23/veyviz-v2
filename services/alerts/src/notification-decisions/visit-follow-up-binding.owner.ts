import type {Connection} from 'mongoose';
import {VisitFollowUpBindingReadSchema,VisitFollowUpBindingResultSchema,VisitFollowUpChoicesRequestSchema,VisitFollowUpChoicesResultSchema,type VisitFollowUpBinding} from '@veyviz/contracts/dist/visit-follow-up-v1';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type Head,type PolicyTransaction} from '../response-policy/response-policy.contract';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {healthPolicyLocationInSession} from './health-policy-location';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {isVisitRuntimeCapability, type VisitRuntimeCapability} from './visit-runtime-capability';

/** Resolves only an already published, explicitly approved visit source. */
export class VisitFollowUpBindingOwner {
  private readonly store:MongoResponsePolicyStore;
  constructor(private readonly connection:Connection,private readonly approvals:ResponsePolicySourceOwner,private readonly capability?:()=>VisitRuntimeCapability|undefined){this.store=new MongoResponsePolicyStore(connection);}
  private available(){const capability=this.capability?.();return isVisitRuntimeCapability(capability)&&capability.supportsVisitSource();}
  async read(raw:unknown){
    const request=VisitFollowUpBindingReadSchema.parse(raw);requireInternalServiceToken(request);
    if(process.env.I3_VISIT_PATH_QUALIFIED!=='true'||!this.available())return {data:null};
    const {tenantId,binding}=request;
    const data=await this.store.transaction(tenantId,binding.policyId,tx=>this.currentInSession(tx,tenantId,binding));
    return VisitFollowUpBindingResultSchema.parse({data});
  }
  async choices(raw:unknown){
    const request=VisitFollowUpChoicesRequestSchema.parse(raw);requireInternalServiceToken(request);
    if(process.env.I3_VISIT_PATH_QUALIFIED!=='true'||!this.available())return {available:false,items:[],limited:false};
    const rows=this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);
    const heads=await rows.find({tenantId:request.tenantId,kind:'head','data.enabled':true}).limit(101).readConcern('majority').lean().exec();
    if(heads.length>100)throw new Error('visit_binding_choice_bound');
    const allowed=new Set(request.allowedCameraIds),items:Array<{binding:VisitFollowUpBinding;label:string}>=[];
    for(const row of heads){
      const found=await this.store.transaction(request.tenantId,row.policyId,async tx=>{
        const head=await tx.get<Head>('head','head');if(!head?.enabled||!head.publishedRevision||head.publishedRevision<=policyWithdrawalCutoff(head))return [];
        const parsed=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(head.publishedRevision)));if(!parsed.success)return [];
        const policy=parsed.data;if(policy.tenantId!==request.tenantId||policy.policyId!==row.policyId||policy.state!=='published'||policy.location.siteId!==request.siteId||
          policy.selectors.some(selector=>selector.registryIds.some(id=>!allowed.has(id))))return [];
        const results:Array<{binding:VisitFollowUpBinding;label:string}>=[];
        for(const selector of policy.selectors.filter(value=>value.kind==='external_alert'&&value.domainClass==='operational'&&value.registryIds.includes(request.registryId))){
          const approval=await this.approvals.current(request.tenantId,selector.sourceId,allowed,tx.session);
          if(!approval||approval.definition.kind!=='visit_state'||approval.definition.domainClass!=='operational'||approval.definition.siteId!==request.siteId||!approval.definition.registryIds.includes(request.registryId))continue;
          const label=`${approval.definition.name} · ${policy.name?.trim()||'Response policy'}`.slice(0,240);
          const binding:VisitFollowUpBinding={sourceId:approval.sourceId,sourceRevision:approval.revision,sourceApprovalHash:policyHash(approval),policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),label,location:policy.location,typeKey:approval.definition.typeKey,registryId:request.registryId,registryIds:[...new Set(policy.selectors.flatMap(value=>value.registryIds))].sort(),siteId:request.siteId};
          if(await this.currentInSession(tx,request.tenantId,binding))results.push({binding,label});
        }
        return results;
      });
      items.push(...found);
      if(items.length>50)break;
    }
    return VisitFollowUpChoicesResultSchema.parse({available:true,items:items.slice(0,50),limited:items.length>50});
  }

  async currentInSession(tx:PolicyTransaction,tenantId:string,binding:VisitFollowUpBinding){
      if(process.env.I3_VISIT_PATH_QUALIFIED!=='true'||!this.available())return null;
      if(!tx.session?.inTransaction())return null;
      await touchActiveAlertsTenant(this.connection,tx.session,tenantId);
      const head=await tx.get<Head>('head','head');
      if(!head?.enabled||head.publishedRevision!==binding.policyRevision||binding.policyRevision<=policyWithdrawalCutoff(head))return null;
      const parsed=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(binding.policyRevision)));
      if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.policyId!==binding.policyId||parsed.data.revision!==binding.policyRevision||
        parsed.data.state!=='published'||!parsed.data.selectors.some(value=>value.kind==='rule')||policyHash(parsed.data)!==binding.policyHash||policyHash(parsed.data.location)!==policyHash(binding.location)||
        policyHash([...new Set(parsed.data.selectors.flatMap(value=>value.registryIds))].sort())!==policyHash([...binding.registryIds].sort())||
        !await healthPolicyLocationInSession(tx,parsed.data,binding.registryId,binding.siteId))return null;
      const selector=parsed.data.selectors.find(value=>value.kind==='external_alert'&&value.domainClass==='operational'&&value.sourceId===binding.sourceId&&value.registryIds.includes(binding.registryId));
      if(!selector)return null;
      const approval=await this.approvals.current(tenantId,binding.sourceId,new Set(parsed.data.selectors.flatMap(value=>value.registryIds)),tx.session);
      if(!approval||approval.revision!==binding.sourceRevision||policyHash(approval)!==binding.sourceApprovalHash||approval.definition.kind!=='visit_state'||approval.definition.domainClass!=='operational'||
        approval.definition.typeKey!==binding.typeKey||binding.label!==`${approval.definition.name} · ${parsed.data.name?.trim()||'Response policy'}`.slice(0,240)||approval.definition.siteId!==binding.siteId||!approval.definition.registryIds.includes(binding.registryId)||
        policyHash(approval.definition.location)!==policyHash(binding.location))return null;
      return binding;
  }
}
