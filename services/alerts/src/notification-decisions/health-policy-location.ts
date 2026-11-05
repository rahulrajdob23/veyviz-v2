import {PolicyLocationV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import {policyHash,type PolicyTransaction,type ResponsePolicyV1} from '../response-policy/response-policy.contract';
/** The policy's immutable selected membership proves historical scope, never current topology. */
export async function healthPolicyLocationInSession(tx:PolicyTransaction,policy:ResponsePolicyV1,registryId:string,siteId:string){
 if(!tx.session?.inTransaction()||siteId!==policy.location.siteId)return false;
 if(policy.location.kind==='camera')return policy.location.id===registryId;
 if(policy.location.kind!=='named_location')return false;
 const row=await tx.get<{tenantId?:unknown;policyId?:unknown;policyRevision?:unknown;policyHash?:unknown;location?:unknown}>('i3.location-membership',String(policy.revision));
 const parsed=PolicyLocationV1Schema.safeParse(row?.location);if(!parsed.success)return false;const location=parsed.data;
 const {payloadHash,revisionId,...body}=location;
 return row?.tenantId===policy.tenantId&&row.policyId===policy.policyId&&row.policyRevision===policy.revision&&row.policyHash===policyHash(policy)&&
   location.tenantId===policy.tenantId&&location.enabled&&location.locationId===policy.location.id&&location.siteId===siteId&&location.revisionId===policy.location.revision&&
   policyHash(body)===payloadHash&&revisionId===`policy-location-revision:${payloadHash}`&&location.members.some(member=>member.registryId===registryId);
}
