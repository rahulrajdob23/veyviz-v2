import type {ResponsePolicyRuntimeAdmission} from './response-policy-runtime-admission';
import type { PolicyAuthority, PolicyTransaction, ResponsePolicyV1 } from './response-policy.contract';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import {policyHash} from './response-policy.contract';
import { ResponsePolicyFollowUpAuthorizer } from './response-policy-follow-up-authorizer';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {isV2GenericPointNoEffectShape,isV2GenericPointInitialEffectShape,isV2GenericOrderedNoEffectShape,isV2GenericOrderedInitialEffectShape} from './response-policy-v2-generic-shape';

/** Configuration-only authority bound to the verified Gateway envelope for one request. */
export class ResponsePolicyConfigAuthority implements PolicyAuthority {
  constructor(private readonly scope: { tenantId: string; actorRef: string; allowedCameraIds: ReadonlySet<string> },
    private readonly topology: ResponsePolicyTopologyScope,private readonly runtime?:ResponsePolicyRuntimeAdmission,
    private readonly followUp = new ResponsePolicyFollowUpAuthorizer()) {}

  async authorizePolicy(_tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1) {
    return actorRef === this.scope.actorRef && policy.tenantId === this.scope.tenantId &&
      this.topology.allows(policy, this.scope.allowedCameraIds,false,this.scope.actorRef);
  }

  async authorizePolicyV2(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2){
    return actorRef===this.scope.actorRef&&policy.tenantId===this.scope.tenantId&&
      this.topology.allowsV2(policy,this.scope.allowedCameraIds,false,this.scope.actorRef,tx);
  }
  async validateFollowUpChangeV2(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2){
    return await this.authorizePolicyV2(tx,actorRef,policy)&&await this.followUp.validateConfigurator(policy,actorRef)&&await this.followUp.validate(policy);
  }
  async validateFollowUpPublicationV2(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2){
    return (isV2GenericPointInitialEffectShape(policy)||isV2GenericOrderedInitialEffectShape(policy))&&!!this.runtime&&await this.runtime.currentV2(policy.tenantId,policy,tx,this.scope.allowedCameraIds)&&
      await this.validateFollowUpChangeV2(tx,actorRef,policy);
  }
  async validatePublicationV2(tx:PolicyTransaction,actorRef:string,policy:ResponsePolicyV2){
    if(actorRef!==this.scope.actorRef||policy.tenantId!==this.scope.tenantId||policy.state!=='published'||!this.runtime||typeof this.runtime.currentV2!=='function')return false;
    const allowed=isV2GenericPointNoEffectShape(policy)||isV2GenericPointInitialEffectShape(policy)||isV2GenericOrderedNoEffectShape(policy)||isV2GenericOrderedInitialEffectShape(policy)?
      await this.topology.allowsGenericPointV2(policy,this.scope.allowedCameraIds,actorRef,tx):
      typeof this.topology.allowsNativeOccurrenceV2==='function'&&await this.topology.allowsNativeOccurrenceV2(policy,this.scope.allowedCameraIds,actorRef,tx);
    return allowed&&
      await this.runtime.currentV2(policy.tenantId,policy,tx,this.scope.allowedCameraIds);
  }

  async validateFollowUpChange(_tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1) {
    return actorRef === this.scope.actorRef && policy.tenantId === this.scope.tenantId &&
      await this.topology.allows(policy, this.scope.allowedCameraIds, false, this.scope.actorRef) &&
      await this.followUp.validateConfigurator(policy, actorRef) && await this.followUp.validate(policy);
  }

  async validateFollowUpPublication(tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1) {
    return !!policy.followUp && !!this.runtime && await this.runtime.current(policy.tenantId, policy, tx, this.scope.allowedCameraIds) &&
      await this.validateFollowUpChange(tx, actorRef, policy);
  }

  async validatePublication(tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1) {
    if(actorRef!==this.scope.actorRef||policy.tenantId!==this.scope.tenantId||policy.state!=='published'||
      !await this.topology.allows(policy,this.scope.allowedCameraIds,true,this.scope.actorRef))return false;
    if(!this.runtime||!await this.runtime.current(policy.tenantId,policy,tx,this.scope.allowedCameraIds))return false;
    if(policy.location.kind==='named_location'){
      if(!tx.session?.inTransaction())return false;
      const location=await this.topology.namedLocationSnapshot(policy,this.scope.actorRef,this.scope.allowedCameraIds);
      if(!location)return false;
      await tx.append('i3.location-membership',String(policy.revision),{version:1,tenantId:policy.tenantId,policyId:policy.policyId,
        policyRevision:policy.revision,policyHash:policyHash(policy),location});
    }
    return true;
  }

  async verifyMilestone() { return null; }
  async verifyExternal() { return null; }
  async assertCurrent() { return false; }
}
