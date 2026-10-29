export function createReportSummaryWorker() {
  return new Worker(new URL('../workers/report-summary.worker.ts', import.meta.url), { type: 'module' });
}
