import type { CustomerDeliveryTruth } from '@/lib/delivery-truth';

/** Same wire shape as every other delivery proof; kept as a name, not as a second copy. */
export type ReportDeliveryProof = CustomerDeliveryTruth;

export function formatReportJobState(state: string) {
  switch (state) {
    case 'queued':
      return 'Waiting to generate';
    case 'generating':
      return 'Generating report';
    case 'generated':
      return 'Report generated';
    case 'submitting':
      return 'Sending report';
    case 'submitted':
      return 'Submitted to messaging service';
    case 'delivered':
      return 'Delivered';
    case 'test_only':
    case 'test_mode':
      return 'Test mode — no message was sent';
    case 'retrying':
      return 'Will retry';
    case 'failed':
      return 'Could not be sent';
    default:
      return 'Report status unavailable';
  }
}

export type ReportDeliveryVerdict =
  | 'pending'
  | 'retrying'
  | 'test_mode'
  | 'submitted'
  | 'delivered'
  | 'unknown'
  | 'failed';

function normalizedState(delivery: ReportDeliveryProof) {
  return delivery.state?.trim().toLowerCase() ?? '';
}

function hasAuthenticatedDeliveryCallback(delivery: ReportDeliveryProof) {
  const state = normalizedState(delivery);
  return (
    (state === 'delivered' || state === 'read') &&
    delivery.callbackEvidence?.authenticatedCallback === true &&
    delivery.callbackEvidence.state?.trim().toLowerCase() === state
  );
}

export function resolveReportDeliveryVerdict(
  deliveries: readonly ReportDeliveryProof[],
): ReportDeliveryVerdict {
  if (deliveries.length === 0) return 'pending';
  const statuses = deliveries.map((delivery) => delivery.status?.trim().toLowerCase() ?? '');
  const states = deliveries.map(normalizedState);

  if (deliveries.every(hasAuthenticatedDeliveryCallback)) return 'delivered';
  // An ambiguous provider acknowledgement must not become "failed" from retry_dead.
  if (deliveries.some(delivery => normalizedState(delivery) === 'unknown' ||
    delivery.providerAcceptanceState === 'indeterminate')) return 'unknown';

  if (
    states.some((state) => state === 'failed') ||
    statuses.some((status) => status === 'failed' || status === 'retry_dead')
  )
    return 'failed';
  if (
    states.some((state) => state === 'retrying') ||
    statuses.some((status) => status === 'retry_scheduled')
  )
    return 'retrying';
  if (
    deliveries.every((delivery, index) => delivery.dryRun === true || states[index] === 'test_mode')
  )
    return 'test_mode';
  if (
    deliveries.every((delivery, index) => {
      const state = states[index];
      const status = statuses[index];
      return (
        state === 'submitted' ||
        state === 'accepted' ||
        hasAuthenticatedDeliveryCallback(delivery) ||
        (!state && status === 'sent')
      );
    })
  )
    return 'submitted';
  return 'pending';
}

export type DashboardReportFetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** Initial run results can refuse delivery before any job exists. Never poll an invented queue. */
export function resolveReportInitialDelivery(payload: unknown): {
  state: 'generated' | 'queued' | 'submitted' | 'delivered' | 'retrying' | 'test_mode' | 'failed' | 'unknown';
  poll: boolean;
} {
  const email = (payload as { delivery?: { email?: {
    requested?: boolean; status?: string; jobs?: ReportDeliveryProof[];
  } } } | null)?.delivery?.email;
  if (email?.requested === false || email?.status === 'not_requested') return { state: 'generated', poll: false };
  if (Array.isArray(email?.jobs) && email.jobs.length > 0) {
    const verdict = resolveReportDeliveryVerdict(email.jobs);
    if (verdict === 'pending' && !email.jobs.every(job => ['queued', 'sending'].includes(job.state ?? '') ||
      ['queued', 'sending'].includes(job.status ?? ''))) return { state: 'unknown', poll: false };
    return { state: verdict === 'pending' ? 'queued' : verdict,
      poll: verdict === 'pending' || verdict === 'retrying' || verdict === 'submitted' };
  }
  return { state: email?.status === 'failed' ? 'failed' : 'unknown', poll: false };
}

export async function requestDashboardReport(input: {
  fetcher: DashboardReportFetch;
  payload: Record<string, unknown>;
  missingReportIdMessage: string;
  onQueued?: (reportId: string) => void;
  onDelivery?: (reportId: string, outcome: ReturnType<typeof resolveReportInitialDelivery>) => void;
}): Promise<string> {
  const response = await input.fetcher('/web-api/reports/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input.payload),
  });
  if (!response.ok) throw new Error('Status ' + response.status);
  const payload = (await response.json()) as { reportId?: unknown };
  if (typeof payload.reportId !== 'string' || !payload.reportId.trim()) {
    throw new Error(input.missingReportIdMessage);
  }
  const reportId = payload.reportId.trim();
  const outcome = resolveReportInitialDelivery(payload);
  if (outcome.state === 'queued' && outcome.poll) input.onQueued?.(reportId);
  input.onDelivery?.(reportId, outcome);
  return reportId;
}

export async function pollDashboardReportDelivery(
  reportId: string,
  input: {
    fetcher: DashboardReportFetch;
    signal: AbortSignal;
    delaysMs?: readonly number[];
    wait?: (delayMs: number, signal: AbortSignal) => Promise<void>;
    onRetrying?: () => void;
    onTestMode?: () => void;
    onSubmitted?: () => void;
    onDelivered?: () => void;
    onFailed?: () => void;
    onUnknown?: () => void;
  },
): Promise<ReportDeliveryVerdict | 'stopped'> {
  const delaysMs = input.delaysMs ?? [
    1_000, 2_000, 3_000, 5_000, 8_000, 13_000, 21_000, 34_000, 34_000,
  ];
  const wait = input.wait ?? waitForReportPollDelay;
  let retryNoticeShown = false;
  let submittedNoticeShown = false;
  if (delaysMs.length === 0) throw new Error('At least one report polling delay is required');

  for (let attempt = 0; ; attempt += 1) {
    if (input.signal.aborted) return 'stopped';
    const delayMs = delaysMs[Math.min(attempt, delaysMs.length - 1)];
    await wait(delayMs, input.signal);
    if (input.signal.aborted) return 'stopped';
    let response: Awaited<ReturnType<DashboardReportFetch>>;
    try {
      response = await input.fetcher(
        '/web-api/reports/' + encodeURIComponent(reportId) + '/deliveries',
        { headers: { Accept: 'application/json' }, signal: input.signal },
      );
    } catch (error) {
      if (input.signal.aborted || isAbortError(error)) return 'stopped';
      continue;
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) return 'stopped';
      continue;
    }
    const payload = (await response.json()) as { data?: ReportDeliveryProof[] };
    const verdict = resolveReportDeliveryVerdict(Array.isArray(payload.data) ? payload.data : []);
    if (verdict === 'unknown') {
      input.onUnknown?.();
      return verdict;
    }
    if (verdict === 'test_mode') {
      input.onTestMode?.();
      return verdict;
    }
    if (verdict === 'submitted') {
      if (!submittedNoticeShown) input.onSubmitted?.();
      submittedNoticeShown = true;
      continue;
    }
    if (verdict === 'delivered') {
      input.onDelivered?.();
      return verdict;
    }
    if (verdict === 'failed') {
      input.onFailed?.();
      return verdict;
    }
    if (verdict === 'retrying' && !retryNoticeShown) {
      retryNoticeShown = true;
      input.onRetrying?.();
    }
  }
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError';
}

function waitForReportPollDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(resolve, delayMs);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timeout);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}
