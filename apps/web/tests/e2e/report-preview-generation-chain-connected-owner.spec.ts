import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {expect,test,type APIRequestContext} from '@playwright/test';
import {seedLocalSession} from '@/tests/e2e/helpers/local-auth';
import en from '@/i18n/messages/en.json';
import {REPORTS_MESSAGES} from '@/i18n/messages/reports';

const file=process.env.REPORT_PREVIEW_GENERATION_CHAIN_MANIFEST;
if(!file)throw Error('Requires R01-R03-joined-connected-owner.cjs');
const f=JSON.parse(readFileSync(file,'utf8'));
const sha=(value:unknown)=>createHash('sha256').update(Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
async function leaf(request:APIRequestContext,operation?:string){const response=await request[operation?'post':'get'](`${f.gatewayUrl}/qa/report-chain${operation?'?operation='+operation:''}`,{headers:{'x-qa-leaf-control':f.leafControl}});expect(response.status()).toBe(200);return response.json();}
test.use({serviceWorkers:'block'});
test('one chosen timezone preview freezes generation, original PDF download and SMTP; actual observe only appears after explicit refresh',async({page})=>{
 test.setTimeout(120000);const evidence:any={completed:false,observations:[]};
 try{
  await seedLocalSession(page.context(),'admin');
  expect((await page.request.get('/api/auth/session')).status()).toBe(200);
  expect((await page.request.get('/web-api/iam/me')).status()).toBe(200);
  expect((await page.request.get('/web-api/legal/me')).status()).toBe(200);
  const previewResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/web-api/reports/template-data');
  await page.goto('/en/reports/template?site=siteA&windowMs=3600000&timezone=America%2FNew_York',{waitUntil:'domcontentloaded'});
  const first=await previewResponse;expect(first.status()).toBe(200);const preview=await first.json(),query=new URL(first.url()).searchParams,key=query.get('idempotencyKey')!;
  evidence.preview={key,data:preview.data,htmlSha256:sha(preview.html)};
  expect(query.get('timezone')).toBe('America/New_York');expect(preview.data.meta.runContext).toMatchObject({tenantId:f.tenantId,site:'siteA',timezone:'America/New_York'});
  expect(preview.data.incidentFacts.detectionTotal).toBe(1);
  await expect(page.getByRole('textbox',{name:REPORTS_MESSAGES.en.reports.template.timezoneLabel,exact:true})).toHaveValue('America/New_York');
  await expect(page.frameLocator('iframe').getByText(preview.data.meta.reportId,{exact:false}).first()).toBeVisible();
  const toReports=page.getByRole('link',{name:en.reports.template.backToReports,exact:true});
  expect(new URL((await toReports.getAttribute('href'))!,'http://fixture.invalid').searchParams.get('idempotencyKey')).toBe(key);
  await toReports.click();await expect(page.getByRole('textbox',{name:REPORTS_MESSAGES.en.reports.page.timezoneLabel,exact:true})).toHaveValue('America/New_York');
  await expect(page.locator('#report-email-recipient-status')).toHaveText(REPORTS_MESSAGES.en.reports.page.emailRecipientsAvailable);
  await page.locator('input[type="checkbox"][aria-describedby="report-email-recipient-status"]').check();
  const generatedResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/web-api/reports/run'&&r.request().method()==='POST');
  await page.getByRole('button',{name:en.reports.page.run,exact:true}).click();
  const response=await generatedResponse;expect([200,201]).toContain(response.status());const generated=await response.json();
  expect(response.request().postDataJSON()).toMatchObject({site:'siteA',timezone:'America/New_York',idempotencyKey:key,email:true});expect(generated.reportId).toBe(preview.data.meta.reportId);
  await leaf(page.request,'drain');const baseline=await leaf(page.request);evidence.generated={response:generated,cold:baseline};
  expect(baseline.runs).toHaveLength(1);expect(baseline.objects).toHaveLength(1);expect(baseline.jobs).toHaveLength(1);expect(baseline.attempts).toHaveLength(1);
  const row=baseline.runs[0];expect(row.snapshot.template.incidentFacts).toEqual(preview.data.incidentFacts);expect(row.snapshot.template.meta.runContext).toEqual(preview.data.meta.runContext);expect(baseline.renderInput).toEqual(preview.data);
  expect(row.artifact.sha256).toBe(baseline.smtp.submissions[0].pdfSha256);expect(baseline.smtp.accepted).toBe(1);expect(baseline.jobs[0]).toMatchObject({sourceId:row.reportRunId,status:'sent',providerAcceptanceState:'accepted'});
  const download=await page.request.get(`/web-api/reports/${encodeURIComponent(row.reportRunId)}/artifact`);expect(download.status()).toBe(200);const bytes=await download.body();expect(bytes.subarray(0,5).toString()).toBe('%PDF-');expect(sha(bytes)).toBe(row.artifact.sha256);
  evidence.downloadSha256=sha(bytes);
  const mutation=await leaf(page.request,'observe');evidence.mutation=mutation;expect(mutation.ack.data.status).toBe('accepted');
  const same=await page.request.get(`/web-api/reports/template-data?site=siteA&windowMs=3600000&timezone=America%2FNew_York&idempotencyKey=${encodeURIComponent(key)}`);expect(same.status()).toBe(200);expect(await same.json()).toEqual(preview);
  const reopened=page.waitForResponse(r=>new URL(r.url()).pathname==='/web-api/reports/template-data');
  await page.goto(`/en/reports/template?site=siteA&windowMs=3600000&timezone=America%2FNew_York&idempotencyKey=${encodeURIComponent(key)}`,{waitUntil:'domcontentloaded'});expect(await (await reopened).json()).toEqual(preview);
  const refreshResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/web-api/reports/template-data');await page.getByRole('button',{name:en.reports.template.refresh,exact:true}).click();
  const refreshed=await refreshResponse;expect(refreshed.status()).toBe(200);const updated=await refreshed.json();evidence.refreshed=updated;
  expect(new URL(refreshed.url()).searchParams.get('idempotencyKey')).not.toBe(key);expect(updated.data.meta.reportId).not.toBe(row.reportRunId);expect(updated.data.meta.runContext).toMatchObject({site:'siteA',timezone:'America/New_York'});expect(updated.data.incidentFacts.detectionTotal).toBe(2);
  await expect(page.frameLocator('iframe').getByText(updated.data.meta.reportId,{exact:false}).first()).toBeVisible();
  await page.goto('/en/reports',{waitUntil:'domcontentloaded'});await expect(page.getByTestId('report-artifact-history').locator(`[data-report-id="${row.reportRunId}"]`)).toBeVisible();
  const original=await page.request.get(`/web-api/reports/${encodeURIComponent(row.reportRunId)}/artifact`);expect(original.status()).toBe(200);expect(sha(await original.body())).toBe(row.artifact.sha256);
  const final=await leaf(page.request);evidence.finalCold=final;expect(final.runs.find((r:any)=>r.reportRunId===row.reportRunId)).toEqual(row);expect(final.objects).toEqual(baseline.objects);expect(final.jobs).toEqual(baseline.jobs);expect(final.attempts).toEqual(baseline.attempts);expect(final.smtp.accepted).toBe(1);expect(final.sourceCounts).toEqual({alerts:2,journal:2});evidence.completed=true;
 }finally{writeFileSync(`${f.evidencePrefix}-chain.json`,JSON.stringify(evidence,null,2),{flag:'wx'});}
});
