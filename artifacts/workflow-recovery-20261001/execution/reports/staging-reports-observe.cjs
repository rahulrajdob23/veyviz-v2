const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { request } = require(require.resolve('@playwright/test', { paths: [`${process.cwd()}/apps/web`] }));

const baseURL = 'https://staging.veyviz.com';
const output = 'artifacts/workflow-recovery-20261001/execution/reports/staging-observation.json';
const cookies = JSON.parse(process.env.STAGING_QA_COOKIES || '[]').map(({ url, ...cookie }) => url
  ? { ...cookie, domain: new URL(url).hostname, path: new URL(url).pathname || '/' } : cookie);
const result = { tenant: 'gated-community', fixture: 'workflow-recovery-reports-20261002',
  observedAt: new Date().toISOString(), source: 'deployed pre-repair handlers', checks: [] };
const items = value => Array.isArray(value) ? value : value?.data ?? value?.sites ?? value?.items ?? [];
const safeResponse = async response => {
  const body = await response.json().catch(() => ({}));
  const rawMessage = typeof body.message === 'string' ? body.message : typeof body.error === 'string' ? body.error : '';
  const message = rawMessage.replace(/(?:https?|mongodb(?:\+srv)?):\/\/\S+/gi, '[redacted-url]')
    .replace(/\b(?:bearer|token|password|secret)\s*[:=]?\s*\S+/gi, '[redacted-secret]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]').slice(0, 240);
  return { status: response.status(), body,
    error: response.ok() ? undefined : { message, requestId: response.headers()['x-request-id'], fields: Object.keys(body) } };
};
const reportFields = body => {
  const data = body?.data ?? body;
  return { reportId: data?.meta?.reportId, generatedAt: data?.meta?.generatedAt,
    dateFrom: data?.meta?.dateFrom, dateTo: data?.meta?.dateTo,
    totals: { incidents: data?.alerts?.total, cameras: data?.kpis?.cameraTotal },
    ownerStatuses: Object.fromEntries(Object.entries(data?.siteFacts?.sources ?? {}).map(([key, value]) => [key, value.status])),
    pairedHtml: typeof body?.html === 'string' };
};

(async () => {
  const api = await request.newContext({ baseURL, ignoreHTTPSErrors: true, timeout: 120_000,
    storageState: { cookies, origins: [] },
    extraHTTPHeaders: { origin: baseURL, 'sec-fetch-site': 'same-origin', 'accept-language': 'en' } });
  try {
    const legal = await safeResponse(await api.get('/web-api/legal/me'));
    if (legal.status !== 200 || legal.body.productAccessAllowed !== true) throw new Error('product_access_prerequisite');
    const sites = await safeResponse(await api.get('/web-api/sites'));
    const records = items(sites.body);
    result.siteInventory = { status: sites.status, ids: records.map(site => String(site.id ?? site.siteId ?? site._id ?? '')).filter(Boolean) };
    const site = `${result.fixture}-${randomUUID().slice(0, 8)}-site`;
    if (result.siteInventory.ids.includes(site)) throw new Error('fixture_namespace_collision');
    const created = await safeResponse(await api.post('/web-api/sites', { data: { id: site, name: result.fixture } }));
    result.siteCreate = { status: created.status, id: site, error: created.error };
    const readback = await safeResponse(await api.get('/web-api/sites'));
    result.siteCreate.ownerReadback = items(readback.body).some(item => item.id === site);
    if (!created.body || !result.siteCreate.ownerReadback) throw new Error('authorized_site_prerequisite');
    result.siteId = site;
    const query = new URLSearchParams({ windowMs: '3600000', site });
    const data = await safeResponse(await api.get(`/web-api/reports/template-data?${query}`));
    result.checks.push({ id: 'R01-data', status: data.status, error: data.error, ...reportFields(data.body) });
    const html = await safeResponse(await api.get(`/web-api/reports/template-html?${query}`));
    const htmlId = typeof html.body.html === 'string' ? html.body.html.match(/RPT-[A-Za-z0-9-]+/)?.[0] : undefined;
    result.checks.push({ id: 'R01-html', status: html.status, error: html.error, reportId: htmlId,
      equalToData: htmlId !== undefined && htmlId === reportFields(data.body).reportId });
    const idempotencyKey = `workflow-recovery-reports-${randomUUID()}`;
    result.runKey = idempotencyKey;
    const body = { site, windowMs: 3_600_000, idempotencyKey, email: false,
      delivery: { email: { enabled: false, useConfiguredRecipients: false } },
      context: { source: 'reports', trigger: 'manual', reason: result.fixture } };
    const run = await safeResponse(await api.post('/web-api/reports/run', { data: body }));
    result.checks.push({ id: 'R02-first-run', status: run.status, error: run.error, reportId: run.body.reportId,
      window: run.body.window, emailRequested: run.body.delivery?.email?.requested,
      deliveryJobCount: run.body.delivery?.email?.jobs?.length });
    if (run.status === 200 && run.body.link) {
      const pdf = await api.get(run.body.link);
      const bytes = await pdf.body();
      result.checks.push({ id: 'R02-stored-pdf', status: pdf.status(), bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    await new Promise(resolve => setTimeout(resolve, 30_000));
    const retry = await safeResponse(await api.post('/web-api/reports/run', { data: body }));
    result.checks.push({ id: 'R02-delayed-retry', status: retry.status, error: retry.error, reportId: retry.body.reportId,
      sameReportId: Boolean(run.body.reportId) && retry.body.reportId === run.body.reportId,
      scopeConflict: JSON.stringify(retry.body).includes('different report scope') });
  } catch (error) {
    result.error = ['product_access_prerequisite', 'authorized_site_prerequisite'].includes(error.message)
      ? error.message : 'staging_report_observation_failed';
    process.exitCode = 1;
  } finally {
    await api.dispose();
    fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
  }
})();
