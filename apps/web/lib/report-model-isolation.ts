import { REPORT_MODELS, type ReportModelId } from './report-model-assets';

/** Run with untouched native fetch, before installing the asset broker. Header proof is also required. */
export async function verifyReportModelNetworkIsolation(modelId: ReportModelId, nativeFetch: typeof fetch = fetch) {
  const model = REPORT_MODELS[modelId];
  const urls = ['data:text/plain,report-model-isolation-probe',
    `https://huggingface.co/${model.repo}/resolve/${model.revision}/config.json`];
  for (const url of urls) {
    let blocked = false;
    try { await nativeFetch(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' }); }
    catch { blocked = true; }
    if (!blocked) throw new Error('Worker network policy unavailable');
  }
}
