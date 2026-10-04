import {readFileSync,writeFileSync} from 'node:fs';
import {expect,test} from '@playwright/test';
import {seedLocalSession} from '@/tests/e2e/helpers/local-auth';

const manifestPath=process.env.REPORTS_CONNECTED_MANIFEST;
const manifest=manifestPath?JSON.parse(readFileSync(manifestPath,'utf8')) as {gatewayUrl:string;tenantId:string;siteId:string;runNamespace:string}:undefined;
async function requireReportSuccess(response:{status():number;json():Promise<unknown>},label:string){
  if(response.status()===200)return;
  let body:Record<string,unknown>={};try{const value=await response.json();if(value&&typeof value==='object')body=value as Record<string,unknown>;}catch{}
  const detail={label,status:response.status(),...Object.fromEntries(['type','title','detail','code','error'].filter(key=>typeof body[key]==='string').map(key=>[key,(body[key] as string).slice(0,256)]))};
  writeFileSync(manifestPath!.replace('-manifest.json','-http-error.json'),JSON.stringify(detail,null,2));
  expect(response.status(),JSON.stringify(detail)).toBe(200);
}
test.use({serviceWorkers:'block'});
test.describe('connected Reports owner UI (local identity/IAM seams)',()=>{
  test.describe.configure({timeout:90000});
  test.skip(!manifest,'requires the actual owner harness; no report response mocks');
  test.beforeEach(async({page})=>{
    await seedLocalSession(page.context(),'admin');
    const session=await page.request.get('/api/auth/session');
    expect(session.status(),'native fixture realm/session admission must succeed before Reports').toBe(200);
    expect(await session.json()).toMatchObject({tenant:manifest!.tenantId,roles:['admin'],authMode:'local-e2e'});
    const effectiveAccess=await page.request.get('/web-api/iam/me');
    expect(effectiveAccess.status(),'existing local-session IAM leaf must load before Reports').toBe(200);
    const access=await effectiveAccess.json();
    expect(access).toMatchObject({principalType:'user',principalIds:['e2e-admin'],roles:['admin']});
    expect(access.permissions).toContain('report.template_data.read');
    const legal=await page.request.get('/web-api/legal/me');
    expect(legal.status(),'existing local-session legal leaf must load before Reports').toBe(200);
    expect(await legal.json()).toMatchObject({productAccessAllowed:true});
  });
  test('retries a committed preview after owner change and rotates the key for a new scope',async({page,request})=>{
    const keys:string[]=[];let committed:any;
    await page.route('**/web-api/reports/template-data**',async route=>{
      keys.push(new URL(route.request().url()).searchParams.get('idempotencyKey')!);
      if(!committed){const response=await route.fetch();await requireReportSuccess(response,'initial committed preview');committed=await response.json();await route.abort('failed');return;}
      await route.continue();
    });
    await page.goto(`/en/reports/template?site=${manifest!.siteId}`,{waitUntil:'domcontentloaded'});
    await expect(page.locator('main [role="alert"]')).toBeVisible({timeout:60000});
    expect(committed.data.incidentFacts.sourceAudit.selected).toBe('owner');
    expect(committed.data.forecast).toMatchObject({status:'unavailable',reason:'history_owner_unavailable'});
    const changed=await request.post(`${manifest!.gatewayUrl}/qa/observe`);await requireReportSuccess(changed,'actual owner observation fixture');expect((await changed.json()).revision).toBeGreaterThan(committed.data.incidentFacts.journalCursor.throughRevision);
    const retryResponse=page.waitForResponse(response=>response.url().includes('/web-api/reports/template-data'));
    await page.getByRole('button',{name:'Refresh preview',exact:true}).click();
    const retryPreview=await retryResponse;await requireReportSuccess(retryPreview,'same-key retry');
    const retry=await retryPreview.json();expect(keys[1]).toBe(keys[0]);expect(retry.data.meta).toEqual(committed.data.meta);expect(retry.data.incidentFacts).toEqual(committed.data.incidentFacts);expect(retry.html).toBe(committed.html);
    await expect(page.frameLocator('iframe').getByText('Forecast unavailable:',{exact:false})).toBeVisible();
    await expect(page.frameLocator('iframe').getByText(committed.data.meta.reportId,{exact:false}).first()).toBeVisible();
    const nextResponse=page.waitForResponse(response=>response.url().includes('/web-api/reports/template-data'));
    await page.locator('aside input').nth(0).fill('30');await page.getByRole('button',{name:'Refresh preview',exact:true}).click();
    const nextPreview=await nextResponse;await requireReportSuccess(nextPreview,'changed-scope preview');
    const next=await nextPreview.json();expect(keys[2]).not.toBe(keys[0]);expect(next.data.meta.reportId).not.toBe(committed.data.meta.reportId);
    expect(next.data.incidentFacts.journalCursor.throughRevision).toBeGreaterThan(committed.data.incidentFacts.journalCursor.throughRevision);
    const conflict=await request.get(`${manifest!.gatewayUrl}/api/reports/template-data`,{headers:{authorization:'Bearer local-e2e-access-token-admin','accept-language':'en'},params:{site:manifest!.siteId,windowMs:'1800000',idempotencyKey:keys[0]}});expect(conflict.status()).toBe(409);
    const anonymous=await request.get(`${manifest!.gatewayUrl}/api/reports/template-data`,{params:{site:manifest!.siteId}});expect(anonymous.status()).toBe(401);
    const denied=await request.post(`${manifest!.gatewayUrl}/api/reports/run`,{headers:{authorization:'Bearer local-e2e-access-token-viewer'},data:{site:manifest!.siteId,email:false}});expect(denied.status()).toBe(403);
    writeFileSync(manifestPath!.replace('-manifest.json','-browser-evidence.json'),JSON.stringify({status:'passed',oldRunId:committed.data.meta.reportId,newRunId:next.data.meta.reportId,frozenInterval:committed.data.meta.runContext,oldRevision:committed.data.incidentFacts.journalCursor.throughRevision,newRevision:next.data.incidentFacts.journalCursor.throughRevision,forecastStatus:retry.data.forecast.status,identityIAM:'controlled local seams',signedGeneration:'not tested'},null,2));
  });
  test('renders actual Arabic paired HTML at a mobile viewport without page overflow',async({page})=>{
    await page.setViewportSize({width:390,height:844});
    const response=page.waitForResponse(response=>response.url().includes('/web-api/reports/template-data'));
    await page.goto(`/ar/reports/template?site=${manifest!.siteId}`,{waitUntil:'domcontentloaded'});
    const preview=await response;await requireReportSuccess(preview,'Arabic preview');
    const result=await preview.json();expect(result.data.meta.locale).toBe('ar');expect(result.data.forecast.status).toBe('unavailable');
    await expect(page.frameLocator('iframe').locator('html')).toHaveAttribute('dir','rtl');
    await expect(page.frameLocator('iframe').getByText('التوقع غير متاح:',{exact:false})).toBeVisible();
    const size=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:window.innerWidth}));expect(size.scroll).toBeLessThanOrEqual(size.width+1);
  });
});
