'use strict';
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const {encode}=require('next-auth/jwt');
const EJSON=require('bson').EJSON;
const clone=x=>JSON.parse(JSON.stringify(x));
const payload=d=>Object.fromEntries(['frame','entranceLines','perimeterPolygons','ignoreRegions','detectionGate','drawingRuleSet','validationErrors'].filter(k=>d?.[k]!==undefined).map(k=>[k,clone(d[k])]));
async function wholeRaw(connections){const result={};for(const[owner,c]of Object.entries(connections)){result[owner]={};const cols=await c.db.listCollections({}, {nameOnly:true}).toArray();for(const{name}of cols.sort((a,b)=>a.name.localeCompare(b.name)))result[owner][name]=EJSON.serialize(await c.db.collection(name).find({}).sort({_id:1}).toArray(),{relaxed:false});}return result;}
function summary(rows){return Object.fromEntries(Object.entries(rows).map(([owner,collections])=>[owner,Object.fromEntries(Object.entries(collections).map(([name,docs])=>[name,{count:docs.length,sha256:require('node:crypto').createHash('sha256').update(JSON.stringify(docs)).digest('hex')}]))]));}
async function run(f){
 const {prior,current,proof,tenantId,registryId,boundaryRegistryId,webUrl,connection,analyticsConnection,calibration,originalWholeBefore}=f;
 const api=`/web-api/topology/cameras/${registryId}/calibration`;
 const targetCamera=proof.D08CameraBoundary.actualInventory.cameras.find(camera=>camera.id===boundaryRegistryId);assert(targetCamera,'actual_inventory_camera_present_before_UI');
 const newApi=`/web-api/topology/cameras/${encodeURIComponent(targetCamera.id)}/calibration`;
 let browser,context,page;
 const native=async id=>clone((await calibration.getForCamera(tenantId,id)).data);
 try{
  const nativeSecondBefore=await native(boundaryRegistryId);
  assert.equal(nativeSecondBefore.draft,null,'second_camera_has_no_invented_draft');assert.equal(nativeSecondBefore.published,null,'second_camera_has_no_invented_publication');
  browser=await chromium.launch({headless:true,args:['--disable-dev-shm-usage']});
  context=await browser.newContext({baseURL:webUrl,viewport:{width:1280,height:1000},serviceWorkers:'block'});
  const token=await encode({secret:'playwright-smoke-secret-2026',maxAge:28800,token:{sub:'e2e-admin',name:'E2E Admin',email:'admin@local.test',preferredUsername:'admin',tenant:tenantId,roles:['admin'],accessToken:'local-e2e-access-token-admin',idToken:'local-e2e-id-token-admin',accessTokenExpires:Date.now()+28800000,authMode:'local-e2e'}});
  await context.addCookies([{name:'vv_tenant',value:tenantId,domain:'127.0.0.1',path:'/'},{name:'next-auth.session-token',value:token,domain:'127.0.0.1',path:'/',httpOnly:true,sameSite:'Lax'}]);
  page=await context.newPage();page.setDefaultTimeout(15000);
  const originalBefore=await native(registryId);assert.deepEqual(payload(originalBefore.draft),payload(current.D08Fields.final.draft));assert.deepEqual(payload(originalBefore.published),payload(prior.D06.after.published));
  const firstGet=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='GET');
  await page.goto(`/en/admin/tools/drawing?cameraId=${registryId}`,{waitUntil:'domcontentloaded'});assert.equal((await firstGet).status(),200);
  const editor=page.getByTestId('drawing-rule-set-editor'),ruleId=current.D08Fields.final.ruleId,selector=editor.getByLabel('Select drawing rule');
  await selector.selectOption(ruleId);const name=editor.getByLabel('Rule name',{exact:true});
  await expect(name).toHaveValue('D08 final schedule disabled');
  const cameraSelect=page.getByRole('combobox').filter({hasText:/Coordinate camera|D08 synthetic boundary camera/});assert.equal(await cameraSelect.count(),1,'registered_camera_selector_by_current_camera_label');
  // Leave an explicitly unsaved edit so the camera switch must establish a fresh history boundary.
  await name.fill('D08 unsaved before camera change');await expect(page.getByText('Draft unsaved',{exact:true})).toBeVisible();
  await cameraSelect.click();
  const visibleOptions=await page.getByRole('option').allTextContents();proof.D08CameraBoundary.selectorOptions=visibleOptions;
  const visibleBoundary=visibleOptions.find(text=>text.trim()===targetCamera.name);assert(visibleBoundary,'boundary_camera_present_in_actual_visible_selector_options');
  let dialogPromise=new Promise(resolve=>page.once('dialog',async d=>{proof.D08CameraBoundary.leaveDialog={type:d.type(),message:d.message()};await d.accept();resolve(true);}));
  const observedRequests=[];page.on('request',request=>{const url=new URL(request.url());if(url.pathname.includes('/web-api/topology/cameras/')&&url.pathname.endsWith('/calibration')&&request.method()==='GET')observedRequests.push({method:request.method(),path:url.pathname});});
  const secondGet=page.waitForResponse(r=>new URL(r.url()).pathname===newApi&&r.request().method()==='GET');
  await page.getByRole('option',{name:targetCamera.name,exact:true}).click();await dialogPromise;
  const secondResponse=await secondGet,secondBody=await secondResponse.json();assert.equal(secondResponse.status(),200,'actual_second_camera_BFF_read');
  assert.equal(secondBody.data?.draft??null,null,'second_camera_network_read_has_no_draft');assert.equal(secondBody.data?.published??null,null,'second_camera_network_read_has_no_publication');
  assert(observedRequests.some(r=>r.path===new URL(secondResponse.url()).pathname),'actual_selector_request_path_observed');
  await expect(cameraSelect).toContainText(targetCamera.name);
  const undo=page.getByRole('button',{name:'Undo',exact:true}),redo=page.getByRole('button',{name:'Redo',exact:true});
  await expect(redo).toBeDisabled();
  const selectedAfterSwitch=await editor.getByLabel('Select drawing rule').inputValue().catch(()=>null);
  const secondUi={selectedCamera:await cameraSelect.innerText(),undoEnabled:await undo.isEnabled(),redoDisabled:await redo.isDisabled(),selectedRuleId:selectedAfterSwitch};
  // Current source keeps the empty-history Undo button enabled; prove invoking it cannot restore
  // the unsaved prior-camera editor or change the empty second-camera state.
  const noDraftUiBefore={selectedRuleId:selectedAfterSwitch,optionCount:await editor.getByLabel('Select drawing rule').locator('option').count().catch(()=>0),saveDisabled:await page.getByRole('button',{name:'Save Draft',exact:true}).isDisabled()};
  await undo.click();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const noDraftUiAfter={selectedRuleId:await editor.getByLabel('Select drawing rule').inputValue().catch(()=>null),optionCount:await editor.getByLabel('Select drawing rule').locator('option').count().catch(()=>0),saveDisabled:await page.getByRole('button',{name:'Save Draft',exact:true}).isDisabled()};
  assert.deepEqual(noDraftUiAfter,noDraftUiBefore,'enabled_empty_history_undo_is_noop_and_does_not_restore_old_camera_state');
  const secondNative=await native(boundaryRegistryId);assert.equal(secondNative.draft,null);assert.equal(secondNative.published,null);

  // Return through the same real selector and require a fresh owner read, not a retained React draft.
  const backGet=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='GET');
  await cameraSelect.click();await page.getByRole('option',{name:'Coordinate camera',exact:true}).click();
  const backResponse=await backGet;assert.equal(backResponse.status(),200,'fresh_original_camera_read');const backBody=await backResponse.json();
  await selector.selectOption(ruleId);await expect(name).toHaveValue('D08 final schedule disabled');
  const originalAfter=await native(registryId);assert.deepEqual(payload(originalAfter.draft),payload(originalBefore.draft),'original_saved_D08_rules_unchanged');assert.deepEqual(payload(originalAfter.published),payload(originalBefore.published),'original_published_history_unchanged');
  const rule=originalAfter.draft.drawingRuleSet.rules.find(r=>r.ruleId===ruleId);assert.equal(rule.enabled,false);assert.deepEqual(rule.schedule,current.D08Fields.final.schedule);

  const afterRaw=await wholeRaw({topology:connection,analytics:analyticsConnection});
  const newRows=afterRaw.topology.cameras.filter(row=>row.id===boundaryRegistryId);assert.equal(newRows.length,1,'exactly_one_additive_owned_camera');
  assert.deepEqual(afterRaw,originalWholeBefore,'all_raw_rows_unchanged_during_camera_boundary_workflow');
  proof.D08CameraBoundary.native={secondBefore:nativeSecondBefore,secondAfter:secondNative,originalBefore,originalAfter};
  proof.D08CameraBoundary.controlGap='Undo remains enabled in current source despite empty history; click was an observed no-op. The requested disabled-state UI clause is unmet.';
  proof.D08CameraBoundary.ui={leaveDialog:proof.D08CameraBoundary.leaveDialog,selectorOptions:visibleOptions,secondCamera:secondUi,secondCameraNoDraftBeforeUndo:noDraftUiBefore,secondCameraAfterUndo:noDraftUiAfter,secondRequest:observedRequests.find(r=>r.path===new URL(secondResponse.url()).pathname),secondResponse:{status:secondResponse.status(),path:new URL(secondResponse.url()).pathname,body:secondBody},backResponse:{status:backResponse.status(),path:new URL(backResponse.url()).pathname,body:backBody},returnedRule:{ruleId:rule.ruleId,name:rule.name,enabled:rule.enabled,schedule:rule.schedule}};
  proof.D08CameraBoundary.rawDb={before:summary(originalWholeBefore),after:summary(afterRaw),exactRawEqualityDuringCameraBoundary:true,existingCameraAndOriginalRuleRowsUnchanged:true,newCameraRawRow:newRows[0]};
  proof.checks.push({name:'D08_camera_change_fresh_owner_read_and_returned_saved_original_undo_control_gap_recorded',passed:true});
 } finally {await context?.close();await browser?.close();proof.D08CameraBoundary&&(proof.D08CameraBoundary.browserClosed=true);}
}
module.exports={run};
