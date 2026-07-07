import type {
  ForensicsAggregateOutcome,
  ForensicsSearchTask,
  ForensicsStatus,
  ForensicsTaskLifecycleStatus,
} from '../services/forensics.types';

const ACTIVE_INTERNAL_STATUSES = new Set<ForensicsTaskLifecycleStatus>([
  'accepted',
  'dispatch_pending',
  'submitted',
  'running',
]);

const FAILURE_INTERNAL_STATUSES = new Set<ForensicsTaskLifecycleStatus>([
  'failed',
  'timed_out',
  'cancelled',
]);

export function normalizeInternalTaskStatus(
  task: Pick<ForensicsSearchTask, 'status' | 'internalStatus'>,
): ForensicsTaskLifecycleStatus {
  if (task.internalStatus) {
    return task.internalStatus;
  }

  switch (task.status) {
    case 'queued':
      return 'dispatch_pending';
    case 'running':
      return 'running';
    case 'done':
      return 'completed';
    case 'error':
      return 'failed';
    default:
      return 'dispatch_pending';
  }
}

export function mapInternalTaskStatusToPublicStatus(
  internalStatus: ForensicsTaskLifecycleStatus,
): ForensicsStatus {
  switch (internalStatus) {
    case 'accepted':
    case 'dispatch_pending':
    case 'submitted':
      return 'queued';
    case 'running':
      return 'running';
    case 'completed':
      return 'done';
    case 'failed':
    case 'timed_out':
    case 'cancelled':
      return 'error';
    default:
      return 'queued';
  }
}

export function deriveSearchAggregateOutcome(
  tasks: Array<Pick<ForensicsSearchTask, 'status' | 'internalStatus'>>,
): ForensicsAggregateOutcome {
  if (!tasks.length) {
    return 'running';
  }

  const internalStatuses = tasks.map((task) => normalizeInternalTaskStatus(task));
  const hasActive = internalStatuses.some((status) =>
    ACTIVE_INTERNAL_STATUSES.has(status),
  );
  const completedCount = internalStatuses.filter(
    (status) => status === 'completed',
  ).length;
  const failedCount = internalStatuses.filter((status) =>
    FAILURE_INTERNAL_STATUSES.has(status),
  ).length;

  if (hasActive) {
    return 'running';
  }
  if (completedCount > 0 && failedCount > 0) {
    return 'partial';
  }
  if (completedCount === internalStatuses.length) {
    return 'success';
  }
  if (failedCount === internalStatuses.length) {
    return 'failed';
  }
  if (completedCount > 0) {
    return 'success';
  }
  if (failedCount > 0) {
    return 'failed';
  }
  return 'running';
}

export function derivePublicSearchStatus(
  tasks: Array<Pick<ForensicsSearchTask, 'status' | 'internalStatus'>>,
): ForensicsStatus {
  if (!tasks.length) {
    return 'queued';
  }

  const internalStatuses = tasks.map((task) => normalizeInternalTaskStatus(task));
  const hasRunning = internalStatuses.some((status) => status === 'running');
  const hasWaiting = internalStatuses.some((status) =>
    status === 'accepted' ||
    status === 'dispatch_pending' ||
    status === 'submitted',
  );
  const hasTerminal = internalStatuses.some(
    (status) => status === 'completed' || FAILURE_INTERNAL_STATUSES.has(status),
  );

  if (hasRunning) {
    return 'running';
  }
  if (hasWaiting) {
    return hasTerminal ? 'running' : 'queued';
  }

  const outcome = deriveSearchAggregateOutcome(tasks);
  if (outcome === 'failed') {
    return 'error';
  }
  return 'done';
}

export function isFailureInternalTaskStatus(
  status: ForensicsTaskLifecycleStatus,
): boolean {
  return FAILURE_INTERNAL_STATUSES.has(status);
}

export function isTimeoutEligibleInternalTaskStatus(
  status: ForensicsTaskLifecycleStatus,
): boolean {
  return status === 'submitted' || status === 'running';
}

export function isTerminalInternalTaskStatus(
  status: ForensicsTaskLifecycleStatus,
): boolean {
  return !ACTIVE_INTERNAL_STATUSES.has(status);
}
