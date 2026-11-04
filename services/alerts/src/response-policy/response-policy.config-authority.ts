import type { PolicyAuthority, PolicyTransaction, ResponsePolicyV1 } from './response-policy.contract';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';

/** Configuration-only authority bound to the verified Gateway envelope for one request. */
export class ResponsePolicyConfigAuthority implements PolicyAuthority {
  constructor(private readonly scope: { tenantId: string; actorRef: string; allowedCameraIds: ReadonlySet<string> },
    private readonly topology: ResponsePolicyTopologyScope) {}

  async authorizePolicy(_tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1) {
    return actorRef === this.scope.actorRef && policy.tenantId === this.scope.tenantId &&
      this.topology.allows(policy, this.scope.allowedCameraIds);
  }

  async validatePublication(_tx: PolicyTransaction, actorRef: string, policy: ResponsePolicyV1) {
    return actorRef === this.scope.actorRef && policy.tenantId === this.scope.tenantId &&
      this.topology.allows(policy, this.scope.allowedCameraIds, true);
  }

  async verifyMilestone() { return null; }
  async verifyExternal() { return null; }
  async assertCurrent() { return false; }
}
