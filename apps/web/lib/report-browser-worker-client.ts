export function createReportSummaryWorker() {
  return new Worker(
    /* webpackChunkName: "report-model-inference" */ new URL('../workers/report-summary.worker.ts', import.meta.url),
    { type: 'module', name: 'report-model-inference' },
  );
}
