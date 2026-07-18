export type ReportDeliveryProof = {
  status?: string;
};

export type ReportDeliveryVerdict = 'pending' | 'retrying' | 'accepted' | 'failed';

export function resolveReportDeliveryVerdict(
  deliveries: readonly ReportDeliveryProof[],
): ReportDeliveryVerdict {
  if (deliveries.length === 0) return 'pending';

  const statuses = deliveries.map((delivery) => delivery.status?.trim().toLowerCase() ?? '');

  if (statuses.some((status) => status === 'failed' || status === 'retry_dead')) {
    return 'failed';
  }
  if (statuses.some((status) => status === 'retry_scheduled')) {
    return 'retrying';
  }
  if (statuses.every((status) => status === 'sent')) {
    return 'accepted';
  }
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

export async function requestDashboardReport(input: {
  fetcher: DashboardReportFetch;
  payload: Record<string, unknown>;
  missingReportIdMessage: string;
  onQueued?: (reportId: string) => void;
}): Promise<string> {
  const response = await input.fetcher('/web-api/reports/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input.payload),
  });
  if (!response.ok) throw new Error(`Status ${response.status}`);
  const payload = (await response.json()) as { reportId?: unknown };
  if (typeof payload.reportId !== 'string' || !payload.reportId.trim()) {
    throw new Error(input.missingReportIdMessage);
  }
  const reportId = payload.reportId.trim();
  input.onQueued?.(reportId);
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
    onAccepted?: () => void;
    onFailed?: () => void;
  },
): Promise<'accepted' | 'failed' | 'pending' | 'stopped'> {
  const delaysMs = input.delaysMs ?? [
    1_000, 2_000, 3_000, 5_000, 8_000, 13_000, 21_000, 34_000, 34_000,
  ];
  const wait = input.wait ?? waitForReportPollDelay;
  let retryNoticeShown = false;

  if (delaysMs.length === 0) throw new Error('At least one report polling delay is required');

  // A queued report is durable owner state. Keep following it until the owner
  // reports a terminal result or the caller explicitly aborts this tracker.
  // After the backoff schedule is exhausted, retain its final bounded cadence
  // instead of silently forgetting an otherwise still-pending report.
  for (let attempt = 0; ; attempt += 1) {
    if (input.signal.aborted) return 'stopped';
    const delayMs = delaysMs[Math.min(attempt, delaysMs.length - 1)];
    await wait(delayMs, input.signal);
    if (input.signal.aborted) return 'stopped';
    let response: Awaited<ReturnType<DashboardReportFetch>>;
    try {
      response = await input.fetcher(
        `/web-api/reports/${encodeURIComponent(reportId)}/deliveries`,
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
    if (verdict === 'accepted') {
      input.onAccepted?.();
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
