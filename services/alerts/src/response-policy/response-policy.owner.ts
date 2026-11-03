import { ForbiddenException } from '@nestjs/common';
import { requireInternalServiceToken, type InternalMessage } from '../domains/internal-auth';
import { ResponsePolicyV1Schema, ref, type PolicyStore } from './response-policy.contract';
import { ResponsePolicyService } from './response-policy.service';
import { MongoResponsePolicyCatalog } from './response-policy.store';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import { ResponsePolicyConfigAuthority } from './response-policy.config-authority';

type PolicyRequest = InternalMessage & { actorId?: string; actorType?: string; permissionId?: string; allowedCameraIds?: string[] };

export class ResponsePolicyOwner {
  constructor(private readonly store: PolicyStore, private readonly catalog: MongoResponsePolicyCatalog,
    private readonly topology: ResponsePolicyTopologyScope) {}

  private actor(payload: PolicyRequest, permissionId: 'alerts.response_policies.read' | 'alerts.response_policies.configure') {
    requireInternalServiceToken(payload);
    const tenantId = ref.parse(payload.tenantId);
    if (payload.actorType !== 'user' || payload.permissionId !== permissionId || !Array.isArray(payload.allowedCameraIds) ||
      payload.allowedCameraIds.length > 1000)
      throw new ForbiddenException('response_policy_denied');
    const actorRef = ref.parse(payload.actorId);
    const allowedCameraIds = new Set(payload.allowedCameraIds.map(id => ref.parse(id)));
    return { tenantId, actorRef, allowedCameraIds };
  }

  private service(scope: { tenantId: string; actorRef: string; allowedCameraIds: ReadonlySet<string> }) {
    return new ResponsePolicyService(this.store, new ResponsePolicyConfigAuthority(scope, this.topology));
  }

  async list(payload: PolicyRequest & { cursor?: string; limit?: number }) {
    const scope = this.actor(payload, 'alerts.response_policies.read');
    const cursor = payload.cursor ?? '', limit = payload.limit ?? 50;
    if (cursor !== '' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new ForbiddenException('response_policy_denied');
    const service = this.service(scope);
    const policies = [];
    for (const id of await this.catalog.listCandidates(scope.tenantId)) {
      try { policies.push(await service.readPolicy(scope.tenantId, id, scope.actorRef)); }
      catch (error) { if (!(error instanceof Error) || error.message !== 'response_policy_denied') throw error; }
      if (policies.length > limit) throw new Error('response_policy_unavailable');
    }
    return { data: { policies, nextCursor: '' }, runtimeAvailable: false as const };
  }

  async read(payload: PolicyRequest & { policyId: string; revision?: number }) {
    const scope = this.actor(payload, 'alerts.response_policies.read');
    return { data: await this.service(scope).readPolicy(scope.tenantId, ref.parse(payload.policyId), scope.actorRef, payload.revision),
      runtimeAvailable: false as const };
  }

  async catalog(payload: PolicyRequest & { registryId: string }) {
    const scope = this.actor(payload, 'alerts.response_policies.read');
    const registryId = ref.parse(payload.registryId);
    if (!scope.allowedCameraIds.has(registryId)) throw new ForbiddenException('response_policy_denied');
    return { data: await this.topology.catalog(scope.tenantId, registryId), runtimeAvailable: false as const };
  }

  async save(payload: PolicyRequest & { policy: unknown; expectedRevision: number; commandId: string }) {
    const scope = this.actor(payload, 'alerts.response_policies.configure'), policy = ResponsePolicyV1Schema.parse(payload.policy);
    if (policy.tenantId !== scope.tenantId) throw new ForbiddenException('response_policy_denied');
    return { data: await this.service(scope).savePolicy(policy, payload.expectedRevision, scope.actorRef, ref.parse(payload.commandId)),
      runtimeAvailable: false as const };
  }

  async withdraw(payload: PolicyRequest & { policyId: string; expectedRevision: number }) {
    const scope = this.actor(payload, 'alerts.response_policies.configure');
    return { data: await this.service(scope).withdraw(scope.tenantId, ref.parse(payload.policyId), scope.actorRef, payload.expectedRevision),
      runtimeAvailable: false as const };
  }

  async preview(payload: PolicyRequest & { policy: unknown; facts: unknown[]; now: number }) {
    const scope = this.actor(payload, 'alerts.response_policies.read'), policy = ResponsePolicyV1Schema.parse(payload.policy);
    if (policy.tenantId !== scope.tenantId || !Array.isArray(payload.facts) || !Number.isSafeInteger(payload.now) || payload.now < 0)
      throw new ForbiddenException('response_policy_denied');
    return { data: await this.service(scope).previewForActor(scope.actorRef, policy, payload.facts, payload.now),
      runtimeAvailable: false as const };
  }
}
