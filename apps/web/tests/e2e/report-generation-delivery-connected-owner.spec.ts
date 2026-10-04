import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {expect,test,type Page,type APIRequestContext} from '@playwright/test';
import {seedLocalSession} from '@/tests/e2e/helpers/local-auth';
import {REPORTS_MESSAGES} from '@/i18n/messages/reports';
import {DASHBOARD_MESSAGES} from '@/i18n/messages/dashboard';
import en from '@/i18n/messages/en.json';

const file=process.env.REPORT_GENERATION_DELIVERY_MANIFEST;
if(!file)throw new Error('Requires generation-delivery-connected-browser.cjs actual native owner fixture');
const f=JSON.parse(readFileSync(file,'utf8')) as {tenantId:string;webUrl:string;gatewayUrl:string;leafControl:string;evidencePrefix:string};
const messages=en.reports.page,sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
type Frozen={reportId:string;filename:string;version:string;sizeBytes:number;frozenHash:string;objectHash:string;pdfSha256:string;scope:{siteId:string;cameraIds:string[]}};
type Cold={rows:Frozen[];barriers:Array<{caseName:string;reportId:string;version:string;frozenHash:string;objectHash:string;assignment:string[];scope:Frozen['scope']}>;
 counts:{runs:number;objects:number;jobs:number;attempts:number};effects:{writes:number;signs:number;renders:number;smtpConnections:number}};
const record=(name:string,value:unknown)=>writeFileSync(`${f.evidencePrefix}-${name}.json`,JSON.stringify(value,null,2),{flag:'wx'});
async function admit(page:Page){await seedLocalSession(page.context(),'admin');const session=await page.request.get('/api/auth/session');expect(session.status()).toBe(200);expect(await session.json()).toMatchObject({tenant:f.tenantId,roles:['admin'],authMode:'local-e2e'});
 const iam=await page.request.get('/web-api/iam/me');expect(iam.status()).toBe(200);expect((await iam.json()).permissions).toContain('report.jobs.execute');const legal=await page.request.get('/web-api/legal/me');expect(legal.status()).toBe(200);expect(await legal.json()).toMatchObject({productAccessAllowed:true});}
async function leaf(request:APIRequestContext,arm?:'reports'|'dashboard'|'prepare'):Promise<Cold>{const url=`${f.gatewayUrl}/qa/generation-leaf${arm==='prepare'?'?prepare=true':arm?`?arm=${arm}`:''}`;
 const response=arm?await request.post(url,{headers:{'x-qa-leaf-control':f.leafControl}}):await request.get(url,{headers:{'x-qa-leaf-control':f.leafControl}});expect(response.status()).toBe(200);return response.json();}
async function original(request:APIRequestContext,row:Frozen){const response=await request.get(`/web-api/reports/${encodeURIComponent(row.reportId)}/artifact`);expect(response.status()).toBe(200);expect(response.headers()['content-type']).toContain('application/pdf');const bytes=await response.body();expect(bytes.subarray(0,5).toString()).toBe('%PDF-');expect(bytes.length).toBe(row.sizeBytes);expect(sha(bytes)).toBe(row.version);return row.version;}
function observeDeliveryReads(page:Page){const calls:string[]=[];page.on('request',request=>{const p=new URL(request.url()).pathname;if(/^\/web-api\/reports\/[^/]+\/deliveries(?:\/retry)?$/.test(p))calls.push(`${request.method()} ${p}`);});return calls;}
async function generate(page:Page,caseName:'reports'|'dashboard',click:()=>Promise<void>){const calls=observeDeliveryReads(page);await leaf(page.request,caseName);
 const pending=page.waitForResponse(r=>new URL(r.url()).pathname==='/web-api/reports/run'&&r.request().method()==='POST');await click();const response=await pending;
 expect([200,201]).toContain(response.status());const submitted=response.request().postDataJSON();expect(submitted).toMatchObject({site:'siteA',email:true});const body=await response.json();
 expect(body.reportId).toEqual(expect.any(String));expect(body.site).toBe('siteA');expect(body.delivery.email).toMatchObject({requested:true,status:'failed',retryable:false,recipientCount:0,jobs:[]});
 // Configured-list revocation yields native BadRequest/no-eligible-recipient. No provider was contacted;
 // retaining unspecified provider acceptance is the truthful source contract, not synthetic rejection.
 expect(body.delivery.email.providerAcceptanceState).toBeUndefined();
 const cold=await leaf(page.request),row=cold.rows.find(r=>r.reportId===body.reportId)!;expect(row).toBeDefined();expect(row.pdfSha256).toBe(row.version);expect(row.scope.siteId).toBe('siteA');expect(row.scope.cameraIds.length).toBeGreaterThan(0);
 const barrier=cold.barriers.find(b=>b.caseName===caseName)!;expect(barrier.reportId).toBe(body.reportId);expect(barrier.assignment).toEqual(['siteB']);expect(row.frozenHash).toBe(barrier.frozenHash);expect(row.objectHash).toBe(barrier.objectHash);expect(row.version).toBe(barrier.version);
 expect(cold.counts.jobs).toBe(0);expect(cold.counts.attempts).toBe(0);expect(cold.effects.smtpConnections).toBe(0);await original(page.request,row);
 return {body,row,cold,calls};}
async function noEmptyPolling(page:Page,calls:string[]){await page.waitForTimeout(2500);expect(calls,'No immediate read, first polling retry, or resend for nonexistent delivery job').toEqual([]);}
async function coldHistory(page:Page,row:Frozen){const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/web-api/reports/history');await page.goto('/en/reports',{waitUntil:'domcontentloaded'});expect((await response).status()).toBe(200);
 const item=page.getByTestId('report-artifact-history').locator(`[data-report-id="${row.reportId}"]`);await expect(item).toBeVisible();await expect(item.getByRole('link',{name:REPORTS_MESSAGES.en.reports.page.openArtifact,exact:true})).toHaveAttribute('href',`/web-api/reports/${encodeURIComponent(row.reportId)}/artifact`);await original(page.request,row);}

test.use({serviceWorkers:'block'});
test.describe('actual generated report survives native post-commit recipient refusal',()=>{
 test.describe.configure({mode:'serial'});test.setTimeout(90000);
 test('Reports email-enabled run commits PDF, shows separate refusal, suppresses empty-job controls/polls, and survives cold reopen',async({page,browser})=>{
  await admit(page);await leaf(page.request,'prepare');await page.goto('/en/reports',{waitUntil:'domcontentloaded'});
  await page.locator('form').getByRole('textbox').nth(1).fill('siteA');await expect(page.locator('#report-email-recipient-status')).toHaveText(REPORTS_MESSAGES.en.reports.page.emailRecipientsAvailable);
  const email=page.locator('input[type="checkbox"][aria-describedby="report-email-recipient-status"]');await expect(email).toBeEnabled();await email.check();
  const result=await generate(page,'reports',()=>page.getByRole('button',{name:messages.run,exact:true}).click());
  await expect(page.getByText(REPORTS_MESSAGES.en.reports.page.generatedDeliveryFailed,{exact:true})).toBeVisible();await expect(page.getByText(messages.stateCouldNotSend,{exact:true})).toBeVisible();
  await expect(page.getByText(messages.reportCreateFailed,{exact:true})).toHaveCount(0);await expect(page.getByText(messages.waitingToSend,{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:messages.retryReport,exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:messages.reloadStatus,exact:true})).toHaveCount(0);
  await expect(page.locator('details').getByText(result.row.reportId,{exact:true})).toHaveCount(1);await noEmptyPolling(page,result.calls);
  await coldHistory(page,result.row);await page.reload({waitUntil:'domcontentloaded'});await expect(page.getByTestId('report-artifact-history').locator(`[data-report-id="${result.row.reportId}"]`)).toBeVisible();await original(page.request,result.row);
  const context=await browser.newContext({baseURL:f.webUrl,serviceWorkers:'block'});try{const fresh=await context.newPage();await admit(fresh);await coldHistory(fresh,result.row);}finally{await context.close();}
  const after=await leaf(page.request),saved=after.rows.find(r=>r.reportId===result.row.reportId);expect(saved).toEqual(result.row);expect(after.counts).toEqual({runs:1,objects:1,jobs:0,attempts:0});expect(after.effects.smtpConnections).toBe(0);
  record('reports',{passed:true,response:{reportId:result.body.reportId,delivery:result.body.delivery},row:result.row,cold:after,noDeliveryReads:result.calls,barrier:'Actual native assignment siteA→siteB after committed original artifact'});
 });

 test('Dashboard native site selector and Send report honor the same refusal with no queue toast/poll and retain original report history',async({page})=>{
  await admit(page);await leaf(page.request,'prepare');await page.goto('/en',{waitUntil:'domcontentloaded'});
  const selector=page.getByRole('combobox').filter({hasText:/all sites/i});await expect(selector).toBeEnabled();await selector.click();await page.getByRole('option',{name:'Synthetic Site A',exact:true}).click();
  const send=page.getByRole('button',{name:DASHBOARD_MESSAGES.en.dashboard.header.sendReport,exact:true});await expect(send).toBeEnabled();
  const result=await generate(page,'dashboard',()=>send.click());await expect(page.getByText(DASHBOARD_MESSAGES.en.dashboard.header.reportGeneratedDeliveryFailedDescription,{exact:true})).toBeVisible();
  await expect(page.getByText(DASHBOARD_MESSAGES.en.dashboard.header.reportSentTitle,{exact:true})).toHaveCount(0);await expect(page.getByText(DASHBOARD_MESSAGES.en.dashboard.header.reportSentDescription,{exact:true})).toHaveCount(0);
  await expect(page.getByText(DASHBOARD_MESSAGES.en.dashboard.header.reportFailedDescription,{exact:true})).toHaveCount(0);await noEmptyPolling(page,result.calls);
  await coldHistory(page,result.row);const after=await leaf(page.request);expect(after.rows.find(r=>r.reportId===result.row.reportId)).toEqual(result.row);expect(after.counts).toEqual({runs:2,objects:2,jobs:0,attempts:0});expect(after.effects.smtpConnections).toBe(0);
  record('dashboard',{passed:true,response:{reportId:result.body.reportId,delivery:result.body.delivery},row:result.row,cold:after,noDeliveryReads:result.calls,nativeSiteSelection:'Synthetic Site A'});
 });
});
