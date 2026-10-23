'use strict';
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const {encode}=require('next-auth/jwt');
const clone=x=>JSON.parse(JSON.stringify(x));
const payload=d=>Object.fromEntries(['frame','entranceLines','perimeterPolygons','ignoreRegions','detectionGate','drawingRuleSet','validationErrors'].filter(k=>d?.[k]!==undefined).map(k=>[k,clone(d[k])]));

async function run(f){
 const {prior,current,proof,prefix,tenantId,registryId,webUrl,typeKey,connection,analyticsConnection,calibration}=f;
 const api=`/web-api/topology/cameras/${registryId}/calibration`;
 let browser,context,page;
 const native=async()=>clone((await calibration.getForCamera(tenantId,registryId)).data);
 const checkpoint=async(name)=>{
  const editor=page.getByTestId('drawing-rule-set-editor');
  const selected=await editor.getByLabel('Select drawing rule').inputValue().catch(()=>null);
  const get=async(label)=>editor.getByLabel(label,{exact:true}).inputValue().catch(()=>null);
  const buttons=page.getByRole('button');
  const undo=buttons.filter({hasText:'Undo'}).first(),redo=buttons.filter({hasText:'Redo'}).first();
  proof.D08.checkpoints.push({name,selectedRuleId:selected,shapeName:await get('Shape name'),ruleName:await get('Rule name'),threshold:await get('Threshold'),dirty:await page.getByText('Draft unsaved',{exact:true}).count().then(n=>n>0),undoEnabled:await undo.isEnabled().catch(()=>false),redoEnabled:await redo.isEnabled().catch(()=>false)});
 };
 const save=async()=>{
  const responsePromise=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='PUT');
  await page.getByRole('button',{name:'Save Draft',exact:true}).click();
  const response=await responsePromise,body=await response.json();
  proof.D08.save={status:response.status(),request:response.request().postDataJSON(),response:body};
  assert.equal(response.status(),200,JSON.stringify(body));
  const state=await native();assert.deepEqual(payload(body.data),payload(state.draft));
  return state;
 };
 try{
  browser=await chromium.launch({headless:true,args:['--disable-dev-shm-usage']});
  context=await browser.newContext({baseURL:webUrl,viewport:{width:1280,height:1000},serviceWorkers:'block'});
  const token=await encode({secret:'playwright-smoke-secret-2026',maxAge:28800,token:{sub:'e2e-admin',name:'E2E Admin',email:'admin@local.test',preferredUsername:'admin',tenant:tenantId,roles:['admin'],accessToken:'local-e2e-access-token-admin',idToken:'local-e2e-id-token-admin',accessTokenExpires:Date.now()+28800000,authMode:'local-e2e'}});
  await context.addCookies([{name:'vv_tenant',value:tenantId,domain:'127.0.0.1',path:'/'},{name:'next-auth.session-token',value:token,domain:'127.0.0.1',path:'/',httpOnly:true,sameSite:'Lax'}]);
  page=await context.newPage();page.setDefaultTimeout(15000);
  const initial=await native();
  assert.deepEqual(payload(initial.draft),payload(current.native.draft),'same_D06_final_draft_before_D08');
  assert.deepEqual(payload(initial.published),payload(prior.D06.after.published),'same_D06_final_publication_before_D08');
  proof.D08={initial:{draft:initial.draft,published:initial.published},checkpoints:[],cameraCount:prior.snapshots.final.topology.cameras.length,cameraBoundary:'not exercised: retained same-database fixture contains only coordinate-camera'};
  const getPromise=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='GET');
  await page.goto(`/en/admin/tools/drawing?cameraId=${registryId}`,{waitUntil:'domcontentloaded'});
  assert.equal((await getPromise).status(),200);
  const canvas=page.getByTestId('drawing-interaction-canvas');await expect(canvas).toBeVisible();
  const editor=page.getByTestId('drawing-rule-set-editor');await expect(editor).toBeVisible();
  const selector=editor.getByLabel('Select drawing rule');
  const initialOptions=await selector.locator('option').evaluateAll(os=>os.map(o=>o.value));
  const cleanSaveDisabled=await page.getByRole('button',{name:'Save Draft',exact:true}).isDisabled();
  proof.D08.cleanSaveDisabled=cleanSaveDisabled;

  // Escape abandons an unfinished polygon before any persisted edit.
  const beforeEscape=await selector.locator('option').count();
  await page.getByRole('button',{name:'Count Zone',exact:true}).click();
  let box=await canvas.boundingBox();assert(box&&box.width>100);
  for(const [x,y] of [[.2,.2],[.45,.2]])await canvas.click({position:{x:box.width*x,y:box.height*y}});
  await page.keyboard.press('Escape');
  await expect(selector.locator('option')).toHaveCount(beforeEscape);
  proof.D08.escapeIncomplete={optionCountBefore:beforeEscape,optionCountAfter:await selector.locator('option').count()};

  // Draw and immediately select a new rule; use actual canvas pointer events.
  await page.getByRole('button',{name:'Count Zone',exact:true}).click();
  box=await canvas.boundingBox();assert(box);
  for(const [x,y] of [[.22,.25],[.48,.25],[.48,.48]])await canvas.click({position:{x:box.width*x,y:box.height*y}});
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button',{name:'Save Draft',exact:true})).toBeEnabled();
  const newRuleId=await selector.inputValue();assert(newRuleId&&!initialOptions.includes(newRuleId),'created_rule_selected');
  await checkpoint('draw_selected_dirty');

  // One real drag gesture must create an undoable history entry.
  await page.getByRole('button',{name:'Select',exact:true}).click();
  box=await canvas.boundingBox();assert(box);
  await page.mouse.move(box.x+box.width*.35,box.y+box.height*.25);await page.mouse.down();
  await page.mouse.move(box.x+box.width*.38,box.y+box.height*.28,{steps:6});await page.mouse.up();
  await checkpoint('drag_one_gesture');

  const shapeName=editor.getByLabel('Shape name',{exact:true});
  const ruleName=editor.getByLabel('Rule name',{exact:true});
  await shapeName.fill('D08 owned shape edit');await ruleName.fill('D08 owned rule edit');
  const threshold=editor.getByLabel('Threshold',{exact:true});await threshold.fill('29');
  await editor.getByLabel('Alert Type',{exact:true}).selectOption(typeKey);
  const schedule=editor.getByLabel('Incident schedule',{exact:true});
  if(await schedule.count()){
   await schedule.selectOption('windows');
   const start=editor.getByLabel('Start time',{exact:true}),end=editor.getByLabel('End time',{exact:true});
   if(await start.count()){await start.fill('09:00');await end.fill('17:00');}
  }
  const enabled=editor.getByLabel('Rule enabled',{exact:true});
  if(await enabled.count())await enabled.uncheck();
  await checkpoint('rename_condition_mapping_schedule_enabled');

  // Delete key in a focused text field is text editing only.
  const nameBefore=await ruleName.inputValue();await ruleName.focus();await ruleName.press('End');await ruleName.press('Delete');
  assert.equal(await ruleName.inputValue(),nameBefore,'Delete in field does not delete the selected rule');
  assert.equal(await selector.locator('option').count(),initialOptions.length+1,'focused Delete leaves geometry/rules selected');
  proof.D08.focusedDelete={nameUnchanged:true,ruleOptionsBefore:initialOptions.length+1,ruleOptionsAfter:await selector.locator('option').count()};

  const undo=page.getByRole('button',{name:'Undo',exact:true});const redo=page.getByRole('button',{name:'Redo',exact:true});
  await expect(undo).toBeEnabled();await undo.click();await checkpoint('undo_latest_edit');await expect(redo).toBeEnabled();
  // A new edit after undo truncates redo. Keep it on an owned synthetic rule.
  await ruleName.fill('D08 new branch edit');await expect(redo).toBeDisabled();
  proof.D08.redoInvalidatedByNewEdit=await redo.isDisabled();await checkpoint('new_edit_clears_redo');

  // Delete the newly created shape, then undo/redo its removal and prove identity selection.
  await page.once('dialog',d=>{proof.D08.deleteDialog={type:d.type(),message:d.message()};d.accept();});
  await editor.getByRole('button',{name:'Delete shape and rules',exact:true}).click();
  await expect(selector.locator('option')).toHaveCount(initialOptions.length);
  await undo.click();await expect(selector.locator('option')).toHaveCount(initialOptions.length+1);
  assert.equal(await selector.inputValue(),newRuleId,'undo restores selected rule identity');
  await redo.click();await expect(selector.locator('option')).toHaveCount(initialOptions.length);
  await undo.click();await expect(selector.locator('option')).toHaveCount(initialOptions.length+1);
  assert.equal(await selector.inputValue(),newRuleId);
  await checkpoint('delete_undo_redo_undo');

  // Check undo returns to the saved baseline only after removing this new edit history.
  const afterEdit=await save();
  assert.equal(afterEdit.published.calibrationVersion,initial.published.calibrationVersion,'D08 does not publish');
  assert.deepEqual(payload(afterEdit.published),payload(initial.published),'immutable publication unchanged');
  assert(afterEdit.draft.perimeterPolygons.some(g=>g.id===newRuleId||g.name==='D08 owned shape edit')||afterEdit.draft.drawingRuleSet.rules.some(r=>r.ruleId===newRuleId),'new shape/rule persisted');
  proof.D08.final={draft:afterEdit.draft,published:afterEdit.published,createdRuleId:newRuleId,actualDraftSave:true,publicationUnchanged:true};
  proof.checks.push({name:'D08_native_draw_drag_fields_delete_undo_redo_new_branch_save_publication_unchanged',passed:true});
 } finally {await context?.close();await browser?.close();proof.D08&&(proof.D08.browserClosed=true);}
}
module.exports={run};
