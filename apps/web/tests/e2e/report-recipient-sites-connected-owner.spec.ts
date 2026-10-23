import {readFileSync, writeFileSync} from 'node:fs';
import {expect, test, type APIRequestContext, type Page} from '@playwright/test';
import {seedLocalSession} from '@/tests/e2e/helpers/local-auth';
import {SETTINGS_MESSAGES} from '@/i18n/messages/settings';
import {REPORTS_MESSAGES} from '@/i18n/messages/reports';

const manifestPath = process.env.REPORT_RECIPIENT_SITES_MANIFEST;
if (!manifestPath) throw new Error('Requires the actual recipient-site-connected-browser fixture');
const fixture = JSON.parse(readFileSync(manifestPath,'utf8')) as {
  gatewayUrl:string; webUrl:string; tenantId:string; email:string; unassignedEmail:string; newEmail:string;
  siteRows:Array<{id:string;name:string}>; leafControl:string; evidencePrefix:string;
};
type Assignment = {email:string;siteIds:string[]};
type ColdRead = {settings:{emails:string[];delivery:{email:{enabled:boolean;useConfiguredRecipients:boolean;recipientSites:Assignment[]}}};
  counts:{jobs:number;attempts:number;runs:number;foreignSettings:number}};
const reportRecipients = '/web-api/reports/recipients';
const evidence = (name:string, value:unknown) => writeFileSync(`${fixture.evidencePrefix}-${name}.json`,JSON.stringify(value,null,2),{flag:'wx'});
const section = (page:Page) => page.getByTestId('report-email-input').locator('xpath=ancestor::section[1]');
const siteBox = (page:Page, email:string, id:string) => section(page).getByRole('checkbox',{name:`${email}: ${fixture.siteRows.find(site=>site.id===id)!.name}`,exact:true});
const sender = (page:Page) => page.locator('input[type="checkbox"][aria-describedby="report-email-recipient-status"]');
async function admit(page:Page, role:'admin'|'viewer'='admin') {
  await seedLocalSession(page.context(),role);
  const session = await page.request.get('/api/auth/session');
  expect(session.status()).toBe(200);
  expect(await session.json()).toMatchObject({tenant:fixture.tenantId,roles:[role],authMode:'local-e2e'});
  const access = await page.request.get('/web-api/iam/me'); expect(access.status()).toBe(200);
  const permissions = (await access.json()).permissions;
  if(role==='admin')expect(permissions).toContain('report.recipients.configure');
  else expect(permissions).not.toContain('report.recipients.configure');
  const legal = await page.request.get('/web-api/legal/me'); expect(legal.status()).toBe(200);
  expect(await legal.json()).toMatchObject({productAccessAllowed:true});
}
async function cold(request:APIRequestContext):Promise<ColdRead> {
  const response = await request.get(`${fixture.gatewayUrl}/qa/recipient-cold-read`,{headers:{'x-qa-leaf-control':fixture.leafControl}});
  expect(response.status(),'Fresh native Mongo settings read').toBe(200);
  const value = await response.json(); expect(value.counts).toEqual({jobs:0,attempts:0,runs:0,foreignSettings:0}); return value;
}
async function configure(request:APIRequestContext, siteIds:string[], emails=[fixture.email,fixture.unassignedEmail]) {
  const response = await request.put(`${fixture.gatewayUrl}/api/reports/recipients`,{headers:{authorization:'Bearer local-e2e-access-token-admin'},data:{
    emails,delivery:{email:{enabled:true,useConfiguredRecipients:true,recipientSites:siteIds.length?[{email:fixture.email,siteIds}]:[]}},
  }});
  expect(response.status(),'Native guarded owner configuration').toBe(200);
  const read = await cold(request);
  expect(read.settings.delivery.email.recipientSites).toEqual(siteIds.length?[{email:fixture.email,siteIds}]:[]);
}
async function openSettings(page:Page, locale:'en'|'ar'='en') {
  const response = page.waitForResponse(reply=>new URL(reply.url()).pathname===reportRecipients&&reply.request().method()==='GET');
  await page.goto(`/${locale}/settings`,{waitUntil:'domcontentloaded'});
  expect((await response).status(),'Actual Web BFF settings read').toBe(200);
  await expect(page.getByTestId('report-email-input')).toBeVisible();
  await expect(siteBox(page,fixture.email,'siteA')).toBeEnabled();
  await expect(siteBox(page,fixture.email,'siteB')).toBeEnabled();
}
async function toggleSite(page:Page, id:string, checked:boolean, keyboard=false) {
  const box = siteBox(page,fixture.email,id);
  const response = page.waitForResponse(reply=>new URL(reply.url()).pathname===reportRecipients&&reply.request().method()==='PUT');
  if(keyboard){await box.focus();await expect(box).toBeFocused();await box.press('Space');}
  else await box.setChecked(checked);
  expect((await response).status(),'Actual settings mutation response').toBe(200);
  if(checked)await expect(box).toBeChecked();else await expect(box).not.toBeChecked();
  await expect(box).toBeEnabled();
}
async function scopeAvailability(page:Page, scope:string, available:boolean) {
  // Stable native report form: first field window, second field selected site.
  await page.locator('form').getByRole('textbox').nth(1).fill(scope);
  await expect(page.locator('#report-email-recipient-status')).toHaveText(available?
    REPORTS_MESSAGES.en.reports.page.emailRecipientsAvailable:REPORTS_MESSAGES.en.reports.page.emailRecipientsMissing);
  if(available)await expect(sender(page)).toBeEnabled();else await expect(sender(page)).toBeDisabled();
}

test.describe('actual assigned-site report recipient browser',()=>{
  test.describe.configure({mode:'serial'});test.setTimeout(90000);

  test('native settings A/B edit persists cold, has an unassigned warning, and supports keyboard focus/reload',async ({page,request})=>{
    await configure(request,['siteB']);await admit(page);await openSettings(page);
    await expect(siteBox(page,fixture.email,'siteB')).toBeChecked();
    await expect(siteBox(page,fixture.email,'siteA')).not.toBeChecked();
    const unassigned = section(page).getByText(fixture.unassignedEmail,{exact:true}).locator('..');
    await expect(unassigned.getByText(SETTINGS_MESSAGES.en.settings.reports.noAssignedSites,{exact:true})).toBeVisible();
    await toggleSite(page,'siteB',false);await toggleSite(page,'siteA',true,true);
    const read = await cold(request);
    expect(read.settings.delivery.email).toMatchObject({enabled:true,useConfiguredRecipients:true,
      recipientSites:[{email:fixture.email,siteIds:['siteA']}]});
    await page.reload({waitUntil:'domcontentloaded'});
    await expect(siteBox(page,fixture.email,'siteA')).toBeChecked();
    await expect(siteBox(page,fixture.email,'siteB')).not.toBeChecked();
    evidence('editor-cold-keyboard',{passed:true,cold:read,reloadRetainsSiteA:true,keyboard:'Focused actual checkbox changed using Space'});
  });

  test('selected site A is unavailable for B-only; actual A edit enables A while B/all/unknown stay unavailable, without sending',async ({page,request})=>{
    await configure(request,['siteB']);await admit(page);await page.goto('/en/reports',{waitUntil:'domcontentloaded'});
    await scopeAvailability(page,'siteA',false);
    await openSettings(page);await toggleSite(page,'siteB',false);await toggleSite(page,'siteA',true);
    await page.goto('/en/reports',{waitUntil:'domcontentloaded'});
    await scopeAvailability(page,'siteA',true);
    await sender(page).check();await expect(sender(page)).toBeChecked();
    await scopeAvailability(page,'siteB',false);await expect(sender(page)).not.toBeChecked();
    await scopeAvailability(page,'all',false);await scopeAvailability(page,'unknown-site',false);
    evidence('scope-availability',{passed:true,AafterBOnly:false,AafterActualAssignment:true,BafterAOnly:false,all:false,unknown:false,
      cold:await cold(request),reportRequestsSubmitted:0});
  });

  test('emails-only offline replay preserves current server revocation instead of restoring cached site grants',async ({page,request})=>{
    await configure(request,['siteA']);await admit(page);await openSettings(page);
    await expect(siteBox(page,fixture.email,'siteA')).toBeChecked();
    await page.context().setOffline(true);
    try {
      await page.getByTestId('report-email-input').fill(fixture.newEmail);
      await page.getByTestId('report-email-add-button').click();
      await expect(section(page).getByText(fixture.newEmail,{exact:true})).toBeVisible();
      await expect(section(page).getByTestId('report-email-queue-state')).toContainText(/queued/i);
      const before = await cold(request);
      expect(before.settings.emails).not.toContain(fixture.newEmail);
      expect(before.settings.delivery.email.recipientSites).toEqual([{email:fixture.email,siteIds:['siteA']}]);
      await configure(request,[]);
      const replay = page.waitForResponse(reply=>new URL(reply.url()).pathname===reportRecipients&&reply.request().method()==='PUT'&&reply.request().headers()['x-pwa-replay']==='1');
      await page.context().setOffline(false);
      expect((await replay).status(),'Actual online queue replay reaches guarded owner').toBe(200);
      await expect(section(page).getByTestId('report-email-queue-state')).toHaveText(SETTINGS_MESSAGES.en.settings.reports.synced);
      const after = await cold(request);
      expect(after.settings.emails).toContain(fixture.newEmail);expect(after.settings.delivery.email.recipientSites).toEqual([]);
      await page.reload({waitUntil:'domcontentloaded'});
      await expect(siteBox(page,fixture.email,'siteA')).not.toBeChecked();
      await expect(siteBox(page,fixture.email,'siteB')).not.toBeChecked();
      evidence('offline-no-resurrection',{passed:true,before,after,serverRevokedWhileBrowserOffline:true,actualEmailsOnlyReplay:true});
    } finally {await page.context().setOffline(false);}
  });

  test('actual Arabic controls at 390px preserve assignment and direction without horizontal overflow',async ({page,request})=>{
    await configure(request,['siteA']);await page.setViewportSize({width:390,height:844});await admit(page);await openSettings(page,'ar');
    await expect(page.locator('html')).toHaveAttribute('dir','rtl');
    await expect(section(page).getByText(SETTINGS_MESSAGES.ar.settings.reports.assignedSites,{exact:true}).first()).toBeVisible();
    await expect(siteBox(page,fixture.email,'siteA')).toBeChecked();
    await toggleSite(page,'siteB',true,true);
    const read = await cold(request);expect(read.settings.delivery.email.recipientSites).toEqual([{email:fixture.email,siteIds:['siteA','siteB']}]);
    const width = await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
    expect(width.scroll,'Actual complete Arabic settings page bounds').toBeLessThanOrEqual(width.width+1);
    await page.screenshot({path:`${fixture.evidencePrefix}-arabic-phone.png`,fullPage:true});
    evidence('arabic-phone',{passed:true,viewport:width,cold:read,fixtureLabels:'Owned synthetic site names preserved',locale:'ar'});
  });

  test('viewer and foreign-site direct configurations refuse with native owner unchanged and zero sends',async ({page,request})=>{
    await configure(request,['siteA']);const before = await cold(request);
    await admit(page,'viewer');await page.goto('/en/settings',{waitUntil:'domcontentloaded'});
    // MenuRouteGate redirects this admitted viewer to the first permitted menu (Dashboard).
    await expect(page).toHaveURL(/\/en\/?$/);
    await expect(page.getByRole('heading',{name:'Dashboard',exact:true,level:1})).toBeVisible();
    await expect(page.getByTestId('report-email-input')).toHaveCount(0);
    const body = {emails:[fixture.email],delivery:{email:{enabled:true,recipientSites:[{email:fixture.email,siteIds:['siteA']}]}}};
    const viewer = await request.put(`${fixture.gatewayUrl}/api/reports/recipients`,{headers:{authorization:'Bearer local-e2e-access-token-viewer'},data:body});
    expect(viewer.status()).toBe(403);
    const foreign = await request.put(`${fixture.gatewayUrl}/api/reports/recipients`,{headers:{'x-qa-principal':'foreign'},data:body});
    expect(foreign.status(),'Actual other-tenant site membership refusal').toBe(400);
    const supplied = await request.put(`${fixture.gatewayUrl}/api/reports/recipients`,{headers:{authorization:'Bearer local-e2e-access-token-admin'},data:{...body,tenantId:'foreign'}});
    expect(supplied.status(),'Strict public DTO refuses supplied tenant authority').toBe(400);
    const after = await cold(request);expect(after).toEqual(before);
    evidence('denied-scope',{passed:true,viewerRoute:new URL(page.url()).pathname,recipientControlsAbsent:true,
      viewer:403,foreignSite:400,suppliedTenant:400,ownerUnchanged:true,counts:after.counts});
  });
});
