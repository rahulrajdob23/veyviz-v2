import {test,expect} from '../../../../apps/web/node_modules/@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {seedLocalSession} from '../../../../apps/web/tests/e2e/helpers/local-auth';

const fixture=JSON.parse(readFileSync(process.env.R08_CASE_MANIFEST!,'utf8'));
const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,' ').trim();
test('native retained report warnings reach actual Web iframe unchanged',async({page})=>{
 test.setTimeout(90000);
 const evidence:any={completed:false,state:fixture.state,authentication:'existing local E2E audit seam; not human OIDC',codeFlows:0};
 try{
  await seedLocalSession(page.context(),'admin');
  const get=async(url:string)=>{const response=await page.request.get(url,{timeout:10000});expect(response.status(),url).toBe(200);const body=await response.json();(evidence.prerequisites??=[]).push({url,status:response.status(),tenant:body.tenant??null,authMode:body.authMode??null,roles:body.roles??null,permissions:body.permissions??null,productAccessAllowed:body.productAccessAllowed??null,reportRunId:body.data?.meta?.reportId??null});return body};
  expect(await get('/api/auth/session')).toMatchObject({tenant:fixture.tenantId,roles:['admin'],authMode:'local-e2e'});
  const access=await get('/web-api/iam/me');expect(access).toMatchObject({principalType:'user',principalIds:['e2e-admin'],roles:['admin']});expect(access.permissions).toContain('report.template_data.read');
  expect(await get('/web-api/legal/me')).toMatchObject({productAccessAllowed:true});
  // The existing local legal leaf admits this audit session; no public document acceptance is performed.
  evidence.publicLegalRequired=false;evidence.authentication='Existing Reports admin local E2E session/IAM/legal audit leaves; not human OIDC or real IAM proof';
  const forwarded=await get('/web-api/reports/template-data?'+new URLSearchParams({site:fixture.site,windowMs:String(fixture.windowMs),timezone:'UTC'}));expect(forwarded.data.meta.reportId).toBe(fixture.reportRunId);expect(typeof forwarded.html).toBe('string');expect(forwarded.html.length).toBeGreaterThan(0);
  const responsePromise=page.waitForResponse(r=>new URL(r.url()).pathname==='/web-api/reports/template-data',{timeout:20000});
  await page.goto('/en/reports/template?'+new URLSearchParams({site:fixture.site,windowMs:String(fixture.windowMs),timezone:'UTC'}),{waitUntil:'domcontentloaded'});
  const response=await responsePromise;expect(response.status()).toBe(200);const native=await response.json();
  expect(native.data.meta.reportId).toBe(fixture.reportRunId);
  const frame=page.frameLocator('iframe');await expect(frame.getByText(fixture.reportRunId,{exact:false}).first()).toBeVisible();
  const text=normalize(await frame.locator('body').innerText());
  for(const warning of fixture.warningOracles)expect(text).toContain(normalize(warning));
  const state=native.data;
  if(fixture.state==='valid_zero'){expect(state.incidentFacts.total).toBe(0);expect(state.incidentFacts.completeness).toBe('complete');}
  if(fixture.state==='stale_owner'){expect(state.operatorFacts.areas[0].currentPeople.value).toBeNull();expect(text).toContain('Stale');}
  if(fixture.state==='partial_retained_history')expect(state.siteFacts.sources.watchlist.status).toBe('partial');
  if(fixture.state==='historical_lpr_unavailable'){const hits=state.siteFacts.sources.lprPolicyHits;expect(hits.status).toBe('unavailable');expect(hits.basis).toBe('historical_policy_evaluations_not_retained');expect(hits.metrics).toBeUndefined();}
  const rejection=[];
  for(const metric of ['unrecognized_metric','daily_detection_count']){
   const result=await page.request.get('/web-api/reports/template-data?'+new URLSearchParams({site:fixture.site,windowMs:String(fixture.windowMs),timezone:'UTC',metric}));
   expect(result.status()).toBe(400);rejection.push({metric,status:result.status(),body:(await result.text()).slice(0,2048)});
  }
  evidence.nativeData=native.data;evidence.html=native.html;evidence.htmlSHA256=createHash('sha256').update(native.html).digest('hex');evidence.iframeText=text;evidence.unknownMetricHttpRejections=rejection;evidence.completed=true;
  await page.screenshot({path:fixture.evidencePrefix+'.png',fullPage:true});
 }finally{writeFileSync(fixture.evidencePrefix+'.json',JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});}
});
