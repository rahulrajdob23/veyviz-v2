import { StaffTaskAssignResultSchema } from '@veyviz/contracts/dist/staff-follow-up-v1';
import { ResponsePolicyFollowUpAuthorizer, readStaffOwner } from './response-policy-follow-up-authorizer';
import type { ResponsePolicyV1 } from './response-policy.contract';

export class ResponsePolicyFollowUpDispatcher {
  constructor(private readonly authority = new ResponsePolicyFollowUpAuthorizer(), private readonly send = readStaffOwner) {}
  async assign(policy: ResponsePolicyV1, decisionId: string, registryId: string, sourceEventId: string) {
    const followUp = policy.followUp;
    if (!followUp?.workflowId || followUp.backupId || followUp.acceptanceDueMs !== undefined || followUp.attendanceDueMs !== undefined || followUp.reminderMs !== undefined || !followUp.verificationRequired)
      throw new Error('response_policy_follow_up_settings_unsupported');
    if (!policy.selectors.some(selector => selector.registryIds.includes(registryId)) || !await this.authority.validate(policy)) throw new Error('response_policy_follow_up_authority_unavailable');
    const result = await this.send('ledger', 'operations.ledger.staff-task.assign.v1', policy.tenantId, { decisionId, registryId, sourceEventId,
      workflowId: followUp.workflowId, revision: followUp.taskPolicyRevision, ownerId: followUp.ownerId });
    return StaffTaskAssignResultSchema.parse(result);
  }
}
