'use strict';
const assert=require('node:assert/strict');
exports.run=async function({page,context,expect,webUrl,params,row,incidentId,registryId,T,prefix,result}){
 result.responsive=[];
 for(const variant of [
  {name:'English phone',locale:'en',width:390,height:844,zoom:1},
  {name:'Arabic RTL phone',locale:'ar',width:390,height:844,zoom:1},
  {name:'English 200 percent CSS zoom',locale:'en',width:1366,height:900,zoom:2},
 ]){
  await page.setViewportSize({width:variant.width,height:variant.height});
  await page.goto(webUrl+'/'+variant.locale+'/alerts?'+params,{waitUntil:'domcontentloaded'});
  if(variant.zoom===2)await page.evaluate(()=>{document.documentElement.style.zoom='2';});
  const date=await page.evaluate(ts=>new Date(ts).toLocaleString(),row.ts);
  const trigger=variant.width<768
   ?page.getByRole('button').filter({hasText:row.cameraName}).filter({hasText:date}).first()
   :page.getByTestId('alert-row-'+row.id);
  await expect(trigger).toBeVisible();await trigger.focus();await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog').first();await expect(dialog).toBeVisible();
  const observation=await dialog.evaluate(n=>({
   width:n.clientWidth,scrollWidth:n.scrollWidth,htmlDir:document.documentElement.dir,
   zoom:getComputedStyle(document.documentElement).zoom,text:n.innerText,
   description:(()=>{const d=document.getElementById(n.getAttribute('aria-describedby'));return d?{width:d.clientWidth,scrollWidth:d.scrollWidth}:null;})(),
   links:[...n.querySelectorAll('a')].map(a=>({href:a.getAttribute('href'),width:a.getBoundingClientRect().width/Number(getComputedStyle(document.documentElement).zoom||1),parentWidth:a.parentElement.clientWidth})),
  }));
  assert(observation.scrollWidth<=observation.width+1,variant.name+' sheet overflow');
  assert(observation.description.scrollWidth<=observation.description.width+1,variant.name+' camera overflow');
  assert(observation.links.every(x=>x.width<=x.parentWidth+1),variant.name+' action overflow');
  if(variant.locale==='ar'){
   assert.equal(observation.htmlDir,'rtl');
   assert(observation.text.includes('طول الطابور'));
   assert(observation.text.includes(new Intl.NumberFormat('ar').format(12)));
   assert(observation.text.includes(new Intl.NumberFormat('ar').format(11)));
  }else await expect(dialog.getByText('Queue depth: 12 · Limit: 11',{exact:true})).toBeVisible();
  if(variant.zoom===2)assert.equal(observation.zoom,'2');
  const history=dialog.locator('summary').filter({hasText:variant.locale==='ar'?'سجل الاكتشافات':'Detection history'});
  await history.click();await expect(dialog.locator('article')).toHaveCount(3);
  const actual=await page.evaluate(async id=>{const r=await fetch('/web-api/alerts/incidents/'+encodeURIComponent(id),{cache:'no-store'});return{status:r.status,body:await r.json()};},incidentId);
  assert.equal(actual.status,200);assert.equal(actual.body.detectionCount,3);assert.deepEqual(actual.body.sourceEvents.map(x=>x.id).sort(),row.sourceEventIds.slice().sort());
  for(const link of observation.links){const u=new URL(link.href,webUrl);assert.equal(u.searchParams.get('cameraId'),registryId);if(u.pathname.replace(/^\/(en|ar)(?=\/)/,'')==='/recordings'){
   const from=Number(u.searchParams.get('from')),to=Number(u.searchParams.get('to')),anchor=from+90000;
   assert.equal(to-from,180000);assert(actual.body.sourceEvents.some(source=>source.ts===anchor),'recording anchor must be an actual intended incident source timestamp');
   assert(actual.body.sourceEvents.every(source=>source.ts>=from&&source.ts<=to),'near-alert recording window must retain all intended repeated detections');
   observation.recordingAnchor={from,to,anchor,ownerFirstSeenAt:row.firstSeenAt,ownerLastSeenAt:row.lastSeenAt,sourceTimestamps:actual.body.sourceEvents.map(source=>source.ts)};
  }else{assert.equal(u.searchParams.get('from'),String(T));assert.equal(u.searchParams.get('to'),String(T+200000));}}
  // Tab must reach one primary action through the actual dialog focus trap.
  const action=dialog.locator('a').first();let actionReached=false;for(let tabs=0;tabs<24;tabs++){await page.keyboard.press('Tab');if(await action.evaluate(n=>n===document.activeElement)){actionReached=true;break;}}assert(actionReached,variant.name+' keyboard Tab must reach primary action');await expect(action).toBeFocused();await expect(action).toBeInViewport();
  await page.screenshot({path:prefix+'-'+variant.locale+'-'+variant.width+'-zoom'+variant.zoom+'.png'});
  await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();await expect(trigger).toBeFocused();
  result.responsive.push({variant,observation,sourceFilterSiteId:params.get('siteId'),ownerAlertSiteId:row.siteId,actualOwnerId:actual.body.id,exactSourceIds:actual.body.sourceEvents.map(x=>x.id),escapeClosed:true,focusReturned:true,actionReached:true,
   qualification:variant.zoom===2?'Actual CSS zoom=2 in Chromium; browser-menu zoom is not claimed.':'Actual viewport and localized product route.'});
 }
 result.checks.push({name:'Phone English/Arabic RTL and 200 percent CSS zoom detail remains readable, same owner sources, camera/window action URLs and keyboard focus',passed:true});
};
