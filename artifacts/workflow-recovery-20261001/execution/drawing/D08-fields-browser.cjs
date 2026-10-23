'use strict';
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const {encode}=require('next-auth/jwt');
const clone=x=>JSON.parse(JSON.stringify(x));
const payload=d=>Object.fromEntries(['frame','entranceLines','perimeterPolygons','ignoreRegions','detectionGate','drawingRuleSet','validationErrors'].filter(k=>d?.[k]!==undefined).map(k=>[k,clone(d[k])]));
async function run(f){
 const {prior,current,proof,prefix,tenantId,registryId,webUrl,connection,calibration}=f;
 const api=`/web-api/topology/cameras/${registryId}/calibration`;
 let browser,context,page;
 const native=async()=>clone((await calibration.getForCamera(tenantId,registryId)).data);
 try{
  browser=await chromium.launch({headless:true,args:['--disable-dev-shm-usage']});
  context=await browser.newContext({baseURL:webUrl,viewport:{width:1280,height:1000},serviceWorkers:'block'});
  const token=await encode({secret:'playwright-smoke-secret-2026',maxAge:28800,token:{sub:'e2e-admin',name:'E2E Admin',email:'admin@local.test',preferredUsername:'admin',tenant:tenantId,roles:['admin'],accessToken:'local-e2e-access-token-admin',idToken:'local-e2e-id-token-admin',accessTokenExpires:Date.now()+28800000,authMode:'local-e2e'}});
  await context.addCookies([{name:'vv_tenant',value:tenantId,domain:'127.0.0.1',path:'/'},{name:'next-auth.session-token',value:token,domain:'127.0.0.1',path:'/',httpOnly:true,sameSite:'Lax'}]);
  page=await context.newPage();page.setDefaultTimeout(15000);
  const before=await native();assert.deepEqual(payload(before.draft),payload(current.D08.final.draft),'current_D08_saved_owner_state');
  assert.deepEqual(payload(before.published),payload(prior.D06.after.published),'published_v4_unchanged_before_resume');
  const responsePromise=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='GET');
  await page.goto(`/en/admin/tools/drawing?cameraId=${registryId}`,{waitUntil:'domcontentloaded'});assert.equal((await responsePromise).status(),200);
  const editor=page.getByTestId('drawing-rule-set-editor'),selector=editor.getByLabel('Select drawing rule');
  const ruleId=current.D08.final.createdRuleId;await selector.selectOption(ruleId);
  const enabled=editor.getByLabel('Rule enabled',{exact:true});assert.equal(await enabled.count(),1,'one_rule_enabled_control');
  const schedule=editor.getByLabel('Incident schedule',{exact:true});assert.equal(await schedule.inputValue(),'windows','owned_rule_has_windows_mode');
  const initial={enabled:await enabled.isChecked(),schedule:before.draft.drawingRuleSet.rules.find(r=>r.ruleId===ruleId).schedule};
  assert.equal(initial.enabled,true);assert.deepEqual(initial.schedule.windows,[],'known_empty_window_gap');
  await page.getByRole('button',{name:'Add schedule window',exact:true}).click();
  const start=editor.getByLabel('Start time',{exact:true}),end=editor.getByLabel('End time',{exact:true});
  assert.equal(await start.count(),1);assert.equal(await end.count(),1);
  await start.fill('08:30');await end.fill('16:30');
  await enabled.uncheck();assert.equal(await enabled.isChecked(),false,'disabled_state_in_UI');
  assert.equal(await start.inputValue(),'08:30');assert.equal(await end.inputValue(),'16:30');
  const undo=page.getByRole('button',{name:'Undo',exact:true}),redo=page.getByRole('button',{name:'Redo',exact:true});await expect(undo).toBeEnabled();
  proof.D08Fields={initial,uiAfterEdit:{enabled:await enabled.isChecked(),start:await start.inputValue(),end:await end.inputValue()},undoRedo:[]};
  // Enabled is the last discrete edit, so one undo restores it while retaining the schedule row.
  await undo.click();assert.equal(await enabled.isChecked(),true,'undo_restores_enabled');
  assert.equal(await start.count(),1,'undo_keeps_schedule_row');assert(await redo.isEnabled());proof.D08Fields.undoRedo.push({afterUndo:{enabled:await enabled.isChecked(),start:await start.inputValue(),end:await end.inputValue()},redoEnabled:await redo.isEnabled()});
  await redo.click();assert.equal(await enabled.isChecked(),false,'redo_restores_disabled');
  assert.equal(await start.inputValue(),'08:30');assert.equal(await end.inputValue(),'16:30');
  await editor.getByLabel('Rule name',{exact:true}).fill('D08 final schedule disabled');
  await expect(redo).toBeDisabled();
  proof.D08Fields.newEditClearsRedo=await redo.isDisabled();
  proof.D08Fields.undoRedo.push({afterRedoAndNewEdit:{enabled:await enabled.isChecked(),start:await start.inputValue(),end:await end.inputValue(),ruleName:await editor.getByLabel('Rule name',{exact:true}).inputValue()},redoDisabled:await redo.isDisabled()});
  const saveWait=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='PUT');
  await page.getByRole('button',{name:'Save Draft',exact:true}).click();const response=await saveWait,body=await response.json();assert.equal(response.status(),200,JSON.stringify(body));
  const after=await native(),rule=after.draft.drawingRuleSet.rules.find(r=>r.ruleId===ruleId);
  assert.equal(rule.name,'D08 final schedule disabled');assert.equal(rule.enabled,false);assert.equal(rule.schedule.mode,'windows');assert.equal(rule.schedule.windows.length,1);
  assert.deepEqual(rule.schedule.windows[0],{days:['mon','tue','wed','thu','fri'],startMinuteOfDay:510,endMinuteOfDay:990});
  assert.deepEqual(payload(body.data),payload(after.draft));assert.deepEqual(payload(after.published),payload(before.published));
  proof.D08Fields.save={status:response.status(),request:response.request().postDataJSON(),response:body};
  proof.D08Fields.final={draft:after.draft,published:after.published,ruleId,schedule:rule.schedule,enabled:rule.enabled,publicationUnchanged:true,ownerReadbackMatchesResponse:true};
  proof.checks.push({name:'D08_actual_schedule_window_enabled_undo_redo_branch_save_owner_readback',passed:true});
 } finally {await context?.close();await browser?.close();proof.D08Fields&&(proof.D08Fields.browserClosed=true);}
}
module.exports={run};
