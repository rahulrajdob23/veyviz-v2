import { ForbiddenException } from '@nestjs/common';
import { requireInternalServiceToken, type InternalMessage } from '../domains/internal-auth';
import { ResponsePolicyV1Schema, ref } from './response-policy.contract';
import { ResponsePolicyService } from './response-policy.service';

// Implementations must verify a delegated human assertion and resolve scope from current owner state.
export interface PolicyRequestAuthority {
  resolveActor(input: { tenantId: string; assertion: string }): Promise<string | null>;
}
export interface PolicyCatalog {
  listAuthorized(input: { tenantId: string; actorRef: string; cursor: string; limit: number }):
    Promise<{ policyIds: string[]; nextCursor: string }>;
}
type PolicyRequest = InternalMessage & { assertion?: string };

export class ResponsePolicyOwner {
  constructor(private readonly policies: ResponsePolicyService, private readonly requestAuthority: PolicyRequestAuthority,
    private readonly catalog: PolicyCatalog) {}

  private async actor(payload: PolicyRequest) {
    requireInternalServiceToken(payload);
    const tenantId = ref.parse(payload.tenantId);
    if (typeof payload.assertion !== 'string' || !payload.assertion || payload.assertion.length > 8192)
      throw new ForbiddenException('response_policy_denied');
    const actorRef = await this.requestAuthority.resolveActor({ tenantId, assertion: payload.assertion });
    if (!actorRef) throw new ForbiddenException('response_policy_denied');
    return { tenantId, actorRef: ref.parse(actorRef) };
  }

  async list(payload: PolicyRequest & { cursor?: string; limit?: number }) {
    const scope = await this.actor(payload);
    const cursor = payload.cursor ?? '', limit = payload.limit ?? 50;
    if (typeof cursor !== 'string' || cursor.length > 200 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new ForbiddenException('response_policy_denied');
    const page = await this.catalog.listAuthorized({ ...scope, cursor, limit });
    if (!Array.isArray(page.policyIds) || page.policyIds.length > limit || typeof page.nextCursor !== 'string' || page.nextCursor.length > 200 ||
      new Set(page.policyIds).size !== page.policyIds.length) throw new ForbiddenException('response_policy_denied');
    const policies = [];
    for (const id of page.policyIds) policies.push(await this.policies.readPolicy(scope.tenantId, ref.parse(id), scope.actorRef));
    return { policies, nextCursor: page.nextCursor };
  }

  async read(payload: PolicyRequest & { policyId: string; revision?: number }) {
    const scope = await this.actor(payload);
    return this.policies.readPolicy(scope.tenantId, ref.parse(payload.policyId), scope.actorRef, payload.revision);
  }

  async save(payload: PolicyRequest & { policy: unknown; expectedRevision: number; commandId: string }) {
    const scope = await this.actor(payload), policy = ResponsePolicyV1Schema.parse(payload.policy);
    if (policy.tenantId !== scope.tenantId) throw new ForbiddenException('response_policy_denied');
    return this.policies.savePolicy(policy, payload.expectedRevision, scope.actorRef, ref.parse(payload.commandId));
  }

  async withdraw(payload: PolicyRequest & { policyId: string; expectedRevision: number }) {
    const scope = await this.actor(payload);
    return this.policies.withdraw(scope.tenantId, ref.parse(payload.policyId), scope.actorRef, payload.expectedRevision);
  }

  async preview(payload: PolicyRequest & { policy: unknown; facts: unknown[]; now: number }) {
    const scope = await this.actor(payload), policy = ResponsePolicyV1Schema.parse(payload.policy);
    if (policy.tenantId !== scope.tenantId || !Array.isArray(payload.facts) || !Number.isSafeInteger(payload.now) || payload.now < 0)
      throw new ForbiddenException('response_policy_denied');
    return this.policies.previewForActor(scope.actorRef, policy, payload.facts, payload.now);
  }
}
