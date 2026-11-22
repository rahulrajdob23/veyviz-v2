import type { TenantOperationEntity } from './models/tenant-operation.model';

export const TENANT_REMOVAL_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
export const TENANT_REMOVAL_POLICY = 'standard-30d';

export const TENANT_RETENTION_ERROR_CODES = {
  purgeRetentionInvalid: 'tenancy_purge_retention_invalid',
  purgeRetentionActive: 'tenancy_purge_retention_active',
  purgeApprovalBeforeRetention: 'tenancy_purge_approval_before_retention',
} as const;

type RemovalClock = Pick<
  TenantOperationEntity,
  'deletionRequestedAt' | 'retentionUntil' | 'deletionRetentionPolicy'
>;

export function newRemovalClock(policy: string, requestedAt: Date): RemovalClock {
  if (policy !== TENANT_REMOVAL_POLICY) return { deletionRequestedAt: requestedAt };
  return {
    deletionRetentionPolicy: policy,
    deletionRequestedAt: requestedAt,
    retentionUntil: new Date(requestedAt.getTime() + TENANT_REMOVAL_RETENTION_MS),
  };
}

/** Legacy or malformed clocks cannot establish permission to destroy data. */
export function removalRetentionWindow(policy: string, requests: readonly RemovalClock[]) {
  if (policy !== TENANT_REMOVAL_POLICY || requests.length === 0) return undefined;
  let first: { deletionRequestedAt: Date; retentionUntil: Date } | undefined;
  for (const request of requests) {
    const { deletionRequestedAt, retentionUntil } = request;
    if (
      request.deletionRetentionPolicy !== TENANT_REMOVAL_POLICY ||
      !(deletionRequestedAt instanceof Date) ||
      !(retentionUntil instanceof Date) ||
      !Number.isFinite(deletionRequestedAt.getTime()) ||
      !Number.isFinite(retentionUntil.getTime()) ||
      retentionUntil.getTime() - deletionRequestedAt.getTime() !== TENANT_REMOVAL_RETENTION_MS
    ) {
      return undefined;
    }
    if (!first || deletionRequestedAt.getTime() < first.deletionRequestedAt.getTime()) {
      first = { deletionRequestedAt, retentionUntil };
    }
  }
  return first;
}

export function purgeRetentionRefusal(
  policy: string,
  requests: readonly RemovalClock[],
  now: Date,
  approvedAt?: Date,
): (typeof TENANT_RETENTION_ERROR_CODES)[keyof typeof TENANT_RETENTION_ERROR_CODES] | undefined {
  const window = removalRetentionWindow(policy, requests);
  if (!window || !Number.isFinite(now.getTime())) {
    return TENANT_RETENTION_ERROR_CODES.purgeRetentionInvalid;
  }
  if (now.getTime() < window.retentionUntil.getTime()) {
    return TENANT_RETENTION_ERROR_CODES.purgeRetentionActive;
  }
  if (
    approvedAt !== undefined &&
    (!(approvedAt instanceof Date) ||
      !Number.isFinite(approvedAt.getTime()) ||
      approvedAt.getTime() < window.retentionUntil.getTime() ||
      approvedAt.getTime() > now.getTime())
  ) {
    return TENANT_RETENTION_ERROR_CODES.purgeApprovalBeforeRetention;
  }
  return undefined;
}
