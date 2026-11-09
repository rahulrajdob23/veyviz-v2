import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { StaffEnabledReadResultSchema, StaffWorkflowReadResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { ResponsePolicyV1 } from './response-policy.contract';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';

type Owner = 'iam' | 'ledger';
type Read = (owner: Owner, command: string, tenantId: string, body: Record<string, unknown>) => Promise<unknown>;
const token = (file: string | undefined, fallback: string | undefined) => file?.trim() ? readFileSync(file.trim(), 'utf8').trim() : fallback?.trim();
export async function readStaffOwner(owner: Owner, command: string, tenantId: string, body: Record<string, unknown>) {
  if (owner === 'iam' && process.env.IAM_SERVICE_TLS_ENABLED?.trim().toLowerCase() !== 'true') throw new Error('staff_authority_unavailable');
  if (owner === 'ledger' && (process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED ?? process.env.OPERATIONS_LEDGER_TLS_ENABLED)?.trim().toLowerCase() !== 'true') throw new Error('staff_authority_unavailable');
  const internalToken = owner === 'iam' ? token(process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE, process.env.IAM_INTERNAL_SERVICE_TOKEN) : token(process.env.INTERNAL_SERVICE_TOKEN_FILE, process.env.INTERNAL_SERVICE_TOKEN);
  if (!internalToken) throw new Error('staff_authority_unavailable');
  const client = createInternalTcpClient(owner === 'iam' ? { hostEnvKeys: ['IAM_SERVICE_HOST'], portEnvKeys: ['IAM_SERVICE_PORT'], tlsEnabledEnvKeys: ['IAM_SERVICE_TLS_ENABLED'], defaultHost: 'iam-service', defaultPort: 7013 } : { hostEnvKeys: ['OPERATIONS_LEDGER_SERVICE_HOST', 'OPERATIONS_LEDGER_HOST'], portEnvKeys: ['OPERATIONS_LEDGER_SERVICE_PORT', 'OPERATIONS_LEDGER_PORT'], tlsEnabledEnvKeys: ['OPERATIONS_LEDGER_SERVICE_TLS_ENABLED', 'OPERATIONS_LEDGER_TLS_ENABLED'], defaultHost: 'operations-ledger-service', defaultPort: 7001 });
  try { return await firstValueFrom(client.send({ cmd: command }, { tenantId, internalToken, body, ...(command === 'operations.ledger.staff-task.assign.v2' ? { version: 2 } : {}) }).pipe(timeout(5000))); }
  finally { client.close(); }
}
const membership = z.object({ activeRoleIds: z.array(z.string()), matchedRoleIds: z.array(z.string()) }).passthrough();
const permissions = z.object({ data: z.array(z.string()) }).passthrough();

export class ResponsePolicyFollowUpAuthorizer {
  constructor(private readonly read: Read = readStaffOwner) {}
  async validateConfigurator(policy: ResponsePolicyV1|ResponsePolicyV2, actorId: string): Promise<boolean> {
    const registryIds = [...new Set(policy.selectors.flatMap(selector => selector.registryIds))];
    if (!actorId || !registryIds.length || registryIds.length > 64) return false;
    try {
      const enabled = StaffEnabledReadResultSchema.safeParse(await this.read('iam', 'iam.staff-enabled.read.v1', policy.tenantId, { ids: [actorId] }));
      const global = permissions.safeParse(await this.read('iam', 'iam.permissions.resolve', policy.tenantId, { principalType: 'user', principalId: actorId }));
      if (!enabled.success || !enabled.data.available || enabled.data.items.length !== 1 || enabled.data.items[0].id !== actorId || !enabled.data.items[0].enabled || !global.success || !global.data.data.includes('iam.bindings.read') || !global.data.data.includes('operations.rules.write')) return false;
      for (const cameraId of registryIds) {
        const scoped = permissions.safeParse(await this.read('iam', 'iam.permissions.resolve', policy.tenantId, { principalType: 'user', principalId: actorId, context: { cameraId } }));
        if (!scoped.success || !scoped.data.data.includes('alerts.response_policies.configure')) return false;
      }
      return true;
    } catch { return false; }
  }
  async validate(policy: ResponsePolicyV1|ResponsePolicyV2): Promise<boolean> {
    const followUp = policy.followUp;
    if (!followUp?.workflowId) return false;
    const registryIds = [...new Set(policy.selectors.flatMap(selector => selector.registryIds))];
    const ids = [followUp.ownerId, ...(followUp.backupId ? [followUp.backupId] : [])];
    if (!registryIds.length || registryIds.length > 64 || new Set(ids).size !== ids.length) return false;
    const reference = { workflowId: followUp.workflowId, revision: followUp.taskPolicyRevision, registryIds };
    try {
      const selected = StaffWorkflowReadResultSchema.safeParse(await this.read('ledger', 'operations.ledger.staff-workflow.read.v1', policy.tenantId, reference));
      const enabled = StaffEnabledReadResultSchema.safeParse(await this.read('iam', 'iam.staff-enabled.read.v1', policy.tenantId, { ids }));
      if (!selected.success || !enabled.success || !enabled.data.available) return false;
      if (followUp.backupId && selected.data.acceptanceDueMs === undefined || followUp.acceptanceDueMs !== undefined && followUp.acceptanceDueMs !== selected.data.acceptanceDueMs ||
        followUp.attendanceDueMs !== undefined && followUp.attendanceDueMs !== selected.data.attendanceDueMs || followUp.reminderMs !== undefined && followUp.reminderMs !== selected.data.reminderMs || !followUp.verificationRequired) return false;
      const enabledItems = enabled.data.items;
      if (enabledItems.length !== ids.length || ids.some(id => !enabledItems.some(item => item.id === id && item.enabled))) return false;
      const roles = selected.data.transitionRoles, roleIds = [...new Set([...roles.accept, ...roles.attend, ...roles.resolve])];
      if (!roleIds.length || roleIds.length > 16) return false;
      for (const principalId of ids) for (const cameraId of registryIds) {
        const [roleResult, permissionResult] = await Promise.all([
          this.read('iam', 'iam.task-roles.resolve.v1', policy.tenantId, { mode: 'membership', roleIds, principalId, cameraId }),
          this.read('iam', 'iam.permissions.resolve', policy.tenantId, { principalType: 'user', principalId, context: { cameraId } }),
        ]);
        const matched = membership.safeParse(roleResult), granted = permissions.safeParse(permissionResult);
        if (!matched.success || !granted.success || !granted.data.data.includes('operations.ledger.read') || !granted.data.data.includes('operations.events.review')) return false;
        const matchedRoles = matched.data.matchedRoleIds;
        if (![roles.accept, roles.attend, roles.resolve].every(actionRoles => actionRoles.some(role => matchedRoles.includes(role)))) return false;
      }
      const fresh = StaffWorkflowReadResultSchema.safeParse(await this.read('ledger', 'operations.ledger.staff-workflow.read.v1', policy.tenantId, reference));
      return fresh.success && JSON.stringify(fresh.data) === JSON.stringify(selected.data);
    } catch { return false; }
  }
}
