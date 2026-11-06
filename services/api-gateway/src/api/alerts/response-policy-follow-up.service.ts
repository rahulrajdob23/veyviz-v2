import { ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { StaffEnabledReadResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { StaffLabelReadResultSchema } from '@veyviz/contracts/dist/staff-label-read-v1';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { expandPermissionAliases } from '../../auth/permission-aliases';
import { getPrincipalIds, resolvePrincipalCameraScope } from '../../common/request-principal';
import { IamService } from '../iam/iam.service';
import { OperationsLedgerService } from '../operations-ledger/operations-ledger.service';

const ref = z.string().trim().min(1).max(200);
const directory = z.object({ data: z.array(z.object({ id: ref, sub: ref, enabled: z.boolean(), username: z.string().optional(), firstName: z.string().optional(), lastName: z.string().optional() }).passthrough()).max(50), degraded: z.boolean().optional() }).passthrough();
const taskPolicy = z.object({ policy: z.object({ revision: ref, attendanceDueMs: z.number().int().positive().safe(), acceptanceDueMs: z.number().int().positive().safe().optional(), reminderMs: z.number().int().positive().safe().optional(), transitionRoles: z.object({ accept: z.array(ref).min(1).max(16), attend: z.array(ref).min(1).max(16), resolve: z.array(ref).min(1).max(16) }).passthrough() }).passthrough(), workflow: z.object({ id: ref, cameraIds: z.array(ref).min(1).max(64) }).passthrough() }).passthrough();

@Injectable()
export class ResponsePolicyFollowUpChoicesService {
  constructor(private readonly ledger: OperationsLedgerService, private readonly iam: IamService, private readonly permissions: PermissionsResolverService) {}

  private async validatedSelection(policy: ResponsePolicyV1, tenantId: string, user?: RequestUser, sourceIp?: string): Promise<z.infer<typeof taskPolicy> | null> {
    const followUp = policy.followUp;
    if (!followUp?.workflowId || policy.tenantId !== tenantId || !user?.roles?.includes('admin') || user.principalType && user.principalType !== 'user') return null;
    try {
      const actorIds = getPrincipalIds(user);
      const grants = await Promise.all(actorIds.map(id => this.permissions.resolvePermissions(tenantId, 'user', id, sourceIp ? { sourceIp } : undefined, user.jti)));
      if (!grants.some(value => expandPermissionAliases(value).has('iam.bindings.read'))) return null;
      const cameras = [...new Set(policy.selectors.flatMap(selector => selector.registryIds))];
      const scope = await resolvePrincipalCameraScope(this.permissions, tenantId, 'alerts.response_policies.configure', user, sourceIp);
      if (!cameras.length || !scope || cameras.some(id => !scope.includes(id))) return null;
      const input = { tenantId, user, sourceIp, workflowId: followUp.workflowId };
      const selected = taskPolicy.safeParse(await this.ledger.taskPolicyRead(input));
      if (!selected.success || selected.data.workflow.id !== followUp.workflowId || selected.data.policy.revision !== followUp.taskPolicyRevision || cameras.some(id => !selected.data.workflow.cameraIds.includes(id))) return null;
      if (followUp.backupId && selected.data.policy.acceptanceDueMs === undefined || followUp.acceptanceDueMs !== undefined && followUp.acceptanceDueMs !== selected.data.policy.acceptanceDueMs || followUp.attendanceDueMs !== undefined && followUp.attendanceDueMs !== selected.data.policy.attendanceDueMs || followUp.reminderMs !== undefined && followUp.reminderMs !== selected.data.policy.reminderMs || !followUp.verificationRequired) return null;
      const ids = [followUp.ownerId, ...(followUp.backupId ? [followUp.backupId] : [])];
      if (new Set(ids).size !== ids.length) return null;
      const enabled = StaffEnabledReadResultSchema.safeParse(await this.iam.readStaffEnabled(tenantId, ids));
      if (!enabled.success || !enabled.data.available) return null;
      const enabledItems = enabled.data.items;
      if (enabledItems.length !== ids.length || ids.some(id => !enabledItems.some(item => item.id === id && item.enabled))) return null;
      const roles = selected.data.policy.transitionRoles, roleIds = [...new Set([...roles.accept, ...roles.attend, ...roles.resolve])];
      if (!roleIds.length || roleIds.length > 16) return null;
      for (const principalId of ids) for (const cameraId of cameras) {
        const [matched, permissions] = await Promise.all([
          this.iam.resolveTaskRoles(tenantId, { mode: 'membership', roleIds, principalId, cameraId }),
          this.permissions.resolvePermissions(tenantId, 'user', principalId, { cameraId }),
        ]);
        const available = expandPermissionAliases(permissions);
        if (!available.has('operations.ledger.read') || !available.has('operations.events.review') || ![roles.accept, roles.attend, roles.resolve].every(actionRoles => actionRoles.some(role => matched.matchedRoleIds?.includes(role)))) return null;
      }
      const fresh = taskPolicy.safeParse(await this.ledger.taskPolicyRead(input));
      const freshScope = await resolvePrincipalCameraScope(this.permissions, tenantId, 'alerts.response_policies.configure', user, sourceIp);
      return fresh.success && JSON.stringify(fresh.data) === JSON.stringify(selected.data) && !!freshScope && cameras.every(id => freshScope.includes(id)) ? fresh.data : null;
    } catch { return null; }
  }


  async validate(policy: ResponsePolicyV1, tenantId: string, user?: RequestUser, sourceIp?: string): Promise<boolean> {
    return !!await this.validatedSelection(policy,tenantId,user,sourceIp);
  }

  async list(body: { policy: ResponsePolicyV1; cursor?: string; query?: string; validateSelection?: boolean }, tenantId: string, user?: RequestUser, sourceIp?: string) {
    if (!tenantId || body.policy.tenantId !== tenantId || !user?.roles?.includes('admin') || user.principalType && user.principalType !== 'user') throw new ForbiddenException('Staff choices unavailable');
    const principalIds = getPrincipalIds(user);
    const grants = await Promise.all(principalIds.map(id => this.permissions.resolvePermissions(tenantId, 'user', id, sourceIp ? { sourceIp } : undefined, user.jti)));
    if (!grants.some(value => expandPermissionAliases(value).has('iam.bindings.read'))) throw new ForbiddenException('Staff choices unavailable');
    const cameras = [...new Set(body.policy.selectors.flatMap(selector => selector.registryIds))];
    const scope = await resolvePrincipalCameraScope(this.permissions, tenantId, 'alerts.response_policies.configure', user, sourceIp);
    if (!cameras.length || !scope || cameras.some(id => !scope.includes(id))) throw new ForbiddenException('Staff choices unavailable');
    if (body.validateSelection === true) {
      const empty = { items: [], nextCursor: null, principalSearchLimited: false };
      const initial=await this.validatedSelection(body.policy,tenantId,user,sourceIp);
      if (!initial) return { ...empty, selectionValid: false };
      const followUp=body.policy.followUp!; const ids=[followUp.ownerId,...(followUp.backupId?[followUp.backupId]:[])];
      let labels: unknown; try { labels=await this.iam.readStaffLabels(tenantId,ids); } catch { labels=undefined; }
      const parsed=StaffLabelReadResultSchema.safeParse(labels);
      const selected=await this.validatedSelection(body.policy,tenantId,user,sourceIp);
      if(!selected || JSON.stringify(selected)!==JSON.stringify(initial)) return { ...empty, selectionValid:false };
      const name=z.string().trim().min(1).max(100).safeParse(selected.workflow.name);
      if(!name.success || name.data===followUp.workflowId) return { ...empty, selectionValid:false };
      const selectedLabels=parsed.success && parsed.data.available && parsed.data.items.length===ids.length && new Set(parsed.data.items.map(item=>item.id)).size===ids.length && parsed.data.items.every(item=>ids.includes(item.id) && item.label!==item.id && !item.label.includes('@')) ? parsed.data.items : undefined;
      const policy=selected.policy;const workflow={workflowId:selected.workflow.id,name:name.data,revision:policy.revision,cameraIds:selected.workflow.cameraIds,attendanceDueMs:policy.attendanceDueMs,...(policy.acceptanceDueMs===undefined?{}:{acceptanceDueMs:policy.acceptanceDueMs}),...(policy.reminderMs===undefined?{}:{reminderMs:policy.reminderMs}),principals:selectedLabels??[]};
      return { ...empty, items:[workflow], selectionValid: true, ...(selectedLabels?{selectedLabels}:{}) };
    }
    const input = { tenantId, user, sourceIp };
    const [page, rawUsers] = await Promise.all([
      this.ledger.taskPolicyList({ ...input, body: { limit: 10, ...(body.cursor ? { cursor: body.cursor } : {}) } }),
      this.iam.listUserPrincipals(tenantId, body.query, 50),
    ]);
    const parsedUsers = directory.safeParse(rawUsers);
    if (!parsedUsers.success || parsedUsers.data.degraded || page.items.length * parsedUsers.data.data.length * cameras.length > 256) throw new ServiceUnavailableException('Staff choices unavailable; narrow the staff search');
    const items = [];
    for (const workflow of page.items) {
      if (cameras.some(id => !workflow.cameraIds.includes(id))) continue;
      const parsed = taskPolicy.safeParse(await this.ledger.taskPolicyRead({ ...input, workflowId: workflow.workflowId }));
      if (!parsed.success || parsed.data.workflow.id !== workflow.workflowId || parsed.data.policy.revision !== workflow.revision || cameras.some(id => !parsed.data.workflow.cameraIds.includes(id))) throw new ServiceUnavailableException('Staff choices unavailable');
      const roles = parsed.data.policy.transitionRoles;
      const roleIds = [...new Set([...roles.accept, ...roles.attend, ...roles.resolve])];
      if (roleIds.length > 16) continue;
      const principals = [];
      for (const principal of parsedUsers.data.data) {
        if (!principal.enabled || principal.id !== principal.sub) continue;
        const label = [principal.firstName, principal.lastName].filter(Boolean).join(' ').trim() || principal.username?.trim() || '';
        if (!label || label === principal.id || label.length > 200) continue;
        const checks = await Promise.all(cameras.map(async cameraId => {
          const [matched, permissions] = await Promise.all([
            this.iam.resolveTaskRoles(tenantId, { mode: 'membership', roleIds, principalId: principal.id, cameraId }),
            this.permissions.resolvePermissions(tenantId, 'user', principal.id, { cameraId }),
          ]);
          const available = expandPermissionAliases(permissions);
          return available.has('operations.ledger.read') && available.has('operations.events.review') && [roles.accept, roles.attend, roles.resolve].every(actionRoles => actionRoles.some(role => matched.matchedRoleIds?.includes(role)));
        }));
        if (checks.every(Boolean)) principals.push({ id: principal.id, label });
      }
      const freshPolicy = taskPolicy.safeParse(await this.ledger.taskPolicyRead({ ...input, workflowId: workflow.workflowId }));
      if (!freshPolicy.success || freshPolicy.data.workflow.id !== workflow.workflowId || freshPolicy.data.policy.revision !== workflow.revision || JSON.stringify(freshPolicy.data) !== JSON.stringify(parsed.data)) throw new ServiceUnavailableException('Staff choices unavailable');
      items.push({ ...workflow, attendanceDueMs: parsed.data.policy.attendanceDueMs, ...(parsed.data.policy.acceptanceDueMs === undefined ? {} : { acceptanceDueMs: parsed.data.policy.acceptanceDueMs }), ...(parsed.data.policy.reminderMs === undefined ? {} : { reminderMs: parsed.data.policy.reminderMs }), principals });
    }
    const fresh = await resolvePrincipalCameraScope(this.permissions, tenantId, 'alerts.response_policies.configure', user, sourceIp);
    if (!fresh || cameras.some(id => !fresh.includes(id))) throw new ForbiddenException('Staff choices unavailable');
    return { items, nextCursor: page.nextCursor, principalSearchLimited: parsedUsers.data.data.length === 50 };
  }
}
