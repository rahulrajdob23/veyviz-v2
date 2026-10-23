import type {
  AiInboxGrant,
  AiInboxRequest,
  AiInboxResult,
  AiForensicsFaceSearchInput,
  AiWakeNotice,
  AiWorkerIdentity,
} from '@veyviz/contracts';
import type { PoolClient } from 'pg';
export { AiInboxGrantSchema, AiInboxRequestSchema, AiInboxResultSchema } from '@veyviz/contracts';
export type {
  AiClaimedJob,
  AiInboxGrant,
  AiInboxRequest,
  AiInboxResult,
  AiWorkerIdentity,
  AiWorkerLease,
} from '@veyviz/contracts';

/** Real identity/source owners supply these ports. Source authorization includes source existence. */
export interface AiInboxAuthority {
  resolveWorker(identity: AiWorkerIdentity): Promise<AiInboxGrant>;
  authorizeSourceRequest(request: AiInboxRequest): Promise<AiInboxGrant>;
  getClaimInput?(request: AiInboxRequest): Promise<AiForensicsFaceSearchInput | undefined>;
  authorizeNotice(notice: AiWakeNotice): Promise<boolean>;
  validateResult(request: AiInboxRequest, result: AiInboxResult): Promise<void>;
  applyResult(request: AiInboxRequest, result: AiInboxResult, client: PoolClient): Promise<void>;
}
export const AI_INBOX_TARGET_ROUTES = Object.freeze({
  status: 'TARGET_NOT_DEPLOYED',
  claim: '/api/ai-jobs/claim',
  accept: '/api/ai-jobs/:id/accept',
  renew: '/api/ai-jobs/:id/renew',
  result: '/api/ai-jobs/:id/result',
  reject: '/api/ai-jobs/:id/reject',
});
