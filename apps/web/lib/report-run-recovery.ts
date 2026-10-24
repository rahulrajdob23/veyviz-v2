import { reportArtifactHistoryResponseSchema } from '@veyviz/contracts/dist/report-artifact-access';

/** Look up the exact committed run; a lost response must never send another email. */
export async function recoverSavedReportRun(
  tenant: string | undefined,
  key: string,
  site: string,
  fetcher: (url: string, signal: AbortSignal) => Promise<Response>,
  signal: AbortSignal,
) {
  if (!tenant?.trim() || !key.trim()) return null;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  // Match the Reports owner's existing tenant/key identity; history still enforces access.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${tenant.trim()}:${key.trim()}`));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 24);
  const prefix = tenant.trim().toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 10) || 'tenant';
  const reportId = `RPT-${prefix}-IDEM-${hash}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    deadline.throwIfAborted();
    const response = await fetcher(`/web-api/reports/history?${new URLSearchParams({ site })}`, deadline);
    deadline.throwIfAborted();
    if (!response.ok) return null;
    const history = reportArtifactHistoryResponseSchema.parse(await response.json());
    deadline.throwIfAborted();
    const saved = history.data.find(row => row.reportId === reportId && row.siteId === site);
    if (saved) return saved;
    if (attempt < 3) await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(deadline.reason); };
      const timer = setTimeout(() => { deadline.removeEventListener('abort', abort); resolve(); }, 2_000);
      deadline.addEventListener('abort', abort, { once: true });
      if (deadline.aborted) abort();
    });
  }
  return null;
}
