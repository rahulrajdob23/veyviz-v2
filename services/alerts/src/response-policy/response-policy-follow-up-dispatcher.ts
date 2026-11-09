import { StaffTaskAssignResultSchema, StaffWorkflowReadResultSchema, StaffTaskAssignV2BodySchema, StaffTaskAssignmentReadResultSchema,StaffTaskCurrentReadResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { ResponsePolicyFollowUpAuthorizer, readStaffOwner } from './response-policy-follow-up-authorizer';
import type { ResponsePolicyV1 } from './response-policy.contract';

export class ResponsePolicyFollowUpDispatcher {
  constructor(private readonly authority = new ResponsePolicyFollowUpAuthorizer(), private readonly send = readStaffOwner) {}
  async assign(policy: ResponsePolicyV1, decisionId: string, registryId: string, sourceEventId: string) {
    const followUp = policy.followUp;
    if (!followUp?.workflowId || !followUp.verificationRequired)
      throw new Error('response_policy_follow_up_settings_unsupported');
    if (!policy.selectors.some(selector => selector.registryIds.includes(registryId)) || !await this.authority.validate(policy)) throw new Error('response_policy_follow_up_authority_unavailable');
    const registryIds = [...new Set(policy.selectors.flatMap(selector => selector.registryIds))];
    const workflow = StaffWorkflowReadResultSchema.parse(await this.send('ledger', 'operations.ledger.staff-workflow.read.v1', policy.tenantId, { workflowId: followUp.workflowId, revision: followUp.taskPolicyRevision, registryIds }));
    if (followUp.backupId && workflow.acceptanceDueMs === undefined || followUp.acceptanceDueMs !== undefined && followUp.acceptanceDueMs !== workflow.acceptanceDueMs ||
      followUp.attendanceDueMs !== undefined && followUp.attendanceDueMs !== workflow.attendanceDueMs || followUp.reminderMs !== undefined && followUp.reminderMs !== workflow.reminderMs)
      throw new Error('response_policy_follow_up_settings_unsupported');
    return this.assignAuthorized(policy, decisionId, registryId, sourceEventId);
  }
  async assignAuthorized(policy: ResponsePolicyV1, decisionId: string, registryId: string, sourceEventId: string) {
    const followUp = policy.followUp;
    if (!followUp?.workflowId || !followUp.verificationRequired) throw new Error('response_policy_follow_up_settings_unsupported');
    const result = await this.send('ledger', 'operations.ledger.staff-task.assign.v1', policy.tenantId, { decisionId, registryId, sourceEventId,
      workflowId: followUp.workflowId, revision: followUp.taskPolicyRevision, ownerId: followUp.ownerId, ...(followUp.backupId ? { backupId: followUp.backupId } : {}) });
    return StaffTaskAssignResultSchema.parse(result);
  }
  async readAssignment(tenantId: string, decisionId: string, assignmentVersion: 1 | 2, digest: string) {
    return StaffTaskAssignmentReadResultSchema.parse(await this.send('ledger', 'operations.ledger.staff-task.assignment.read.v1', tenantId, { decisionId, assignmentVersion, digest }));
  }
  async assignV2(tenantId: string, raw: unknown) {
    const body = StaffTaskAssignV2BodySchema.parse(raw);
    return StaffTaskAssignResultSchema.parse(await this.send('ledger', 'operations.ledger.staff-task.assign.v2', tenantId, body));
  }
  async readCurrentTask(tenantId:string,eventId:string,taskCycleId:string,registryId:string){
    return StaffTaskCurrentReadResultSchema.parse(await this.send('ledger','operations.ledger.staff-task.current.read.v1',tenantId,{eventId,taskCycleId,registryId}));
  }
}
