import {test,expect} from '../../../../apps/web/node_modules/@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {seedLocalSession} from '../../../../apps/web/tests/e2e/helpers/local-auth';
const proof=JSON.parse(readFileSync(process.env.R17_MAIN_RECEIPT!,'utf8'));
test('actual compiled Web and native Reports show the exact stored seasonal forecast',async({page})=>{
 const evidence:any={completed:false,authentication:'Existing Reports local admin E2E IAM/legal audit leaves; no human OIDC or new IAM identity/grant',tenantId:proof.tenantId};
 try{
  await seedLocalSession(page.context(),'admin');
  const get=async(url:string)=>{const response=await page.request.get(url);expect(response.status()).toBe(200);return response.json();};
  expect(await get('/api/auth/session')).toMatchObject({tenant:proof.tenantId,roles:['admin'],authMode:'local-e2e'});
  expect((await get('/web-api/iam/me')).permissions).toContain('report.template_data.read');
  expect(await get('/web-api/legal/me')).toMatchObject({productAccessAllowed:true});
  const query=new URLSearchParams({site:'site-a',windowMs:'86400000',timezone:'UTC'});
  const forwarded=await get('/web-api/reports/template-data?'+query);expect(forwarded.data.meta.reportId).toBe(proof.context.reportRunId);expect(forwarded.data.forecast).toEqual(proof.forecast);
  const reply=page.waitForResponse(response=>new URL(response.url()).pathname==='/web-api/reports/template-data');
  await page.goto('/en/reports/template?'+query,{waitUntil:'domcontentloaded'});const native=await(await reply).json();
  expect(native.data.forecast).toEqual(proof.forecast);expect(native.data.meta.reportId).toBe(proof.context.reportRunId);
  const frame=page.frameLocator('iframe');await expect(frame.getByText('Daily detection forecast',{exact:true})).toBeVisible();
  const text=(await frame.locator('body').innerText()).normalize('NFKC').replace(/\s+/g,' ').trim();
  expect(text).toContain('Four held-out observations per horizon cannot establish 90% coverage');
  expect(text).toContain(proof.forecast.scope.sourceRevision);expect(text).toContain('Held-out mean absolute error: 0.525 detections');
  const number=(value:number)=>new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(value);
  for(const row of proof.forecast.forecast){expect(text).toContain(row.day);expect(text).toContain(number(row.point));expect(text).toContain(number(row.lower)+'–'+number(row.upper));}
  evidence.nativeForecast=native.data.forecast;evidence.nativeReportId=native.data.meta.reportId;evidence.iframeText=text;
  evidence.htmlSHA256=createHash('sha256').update(native.html).digest('hex');expect(evidence.htmlSHA256).toBe(proof.custody.htmlSha256);
  evidence.metadata={method:native.data.forecast.method,trainingRange:native.data.forecast.trainingRange,quality:native.data.forecast.quality,calibration:native.data.forecast.calibration};
  evidence.visible={horizons:7,empiricalRanges:true,heldOutMae:true,sourceRevision:true,coverageCaveat:true};
  evidence.limitations=['Method/training/full quality are native JSON metadata, not visible forecast labels','Existing local E2E audit seam does not prove human OIDC'];
  await page.screenshot({path:process.env.R17_UI_PREFIX+'.png',fullPage:true});evidence.completed=true;
 }finally{writeFileSync(process.env.R17_UI_PREFIX+'.json',JSON.stringify(evidence,null,2),{flag:'wx'});}
});
