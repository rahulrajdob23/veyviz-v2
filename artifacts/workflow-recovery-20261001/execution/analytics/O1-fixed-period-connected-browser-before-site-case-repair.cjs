const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
exports.run=async function(f){
 const {root,proof,webUrl,siteId,T,final,cleanup,prefix}=f;
 require('ts-node').register({transpileOnly:true,compilerOptions:{module:'commonjs',moduleResolution:'node',jsx:'react-jsx',esModuleInterop:true}});
 require('tsconfig-paths').register({baseUrl:path.join(root,'apps/web'),paths:{'@/*':['./*']}});
 const {chromium,expect}=require(path.join(root,'apps/web/node_modules/@playwright/test'));
 const {seedLocalSession}=require(path.join(root,'apps/web/tests/e2e/helpers/local-auth.ts'));
 const browser=await chromium.launch({headless:true});cleanup.push(()=>browser.close());
 const context=await browser.newContext({viewport:{width:1920,height:1080},timezoneId:'Asia/Kolkata',serviceWorkers:'block'});cleanup.push(()=>context.close());
 await context.tracing.start({screenshots:true,snapshots:true});cleanup.push(()=>context.tracing.stop({path:prefix+'-trace.zip'}));
 let blocked=0;await context.route('**/*',async route=>{const r=route.request(),u=new URL(r.url());if(/^https?:/.test(u.protocol)&&!['localhost','127.0.0.1'].includes(u.hostname))return route.abort('blockedbyclient');if(u.pathname.startsWith('/web-api/')&&!['GET','HEAD','OPTIONS'].includes(r.method())){blocked++;return route.abort('blockedbyclient');}return route.continue();});
 await seedLocalSession(context,'admin');const page=await context.newPage();page.setDefaultTimeout(20000);
 const rows=proof.browserResponses=[],pending=[];page.on('response',r=>{const u=new URL(r.url());if(!u.pathname.startsWith('/web-api/'))return;const row={path:u.pathname,search:u.search,status:r.status()};rows.push(row);if(/\/(alerts(?:\/stats)?|analytics\/queue-breaches|analytics\/infrastructure|dashboard\/snapshot)$/.test(u.pathname))pending.push(r.json().then(v=>row.response=v).catch(()=>{}));});
 async function settle(){await Promise.all(pending);}
 function latest(p,from,to,predicate=()=>true){return rows.filter(r=>r.path===p&&r.status===200&&r.response&&new URLSearchParams(r.search).get('from')===String(from)&&new URLSearchParams(r.search).get('to')===String(to)&&new URLSearchParams(r.search).get('siteId')===siteId&&predicate(r)).at(-1);}
 function checked(name,observed){proof.checks.push({name,passed:true,observed});}
 async function visibleRows(ids){for(const id of ids)await expect(page.getByTestId('alert-row-'+id)).toBeVisible();assert.equal(await page.locator('[data-testid^="alert-row-"]').count(),ids.length);}
 async function selectOwnedSite(){const selector=page.getByRole('combobox').filter({hasText:'All sites'}).first();await expect(selector).toBeVisible();await selector.click();await page.getByRole('option',{name:'Owned O1 site',exact:true}).click();}
 proof.fixedPeriods=[];
 try{
  // Select the real authorized site through the existing global control, not request interception.
  proof.browserStep='owned site selection';await page.goto(webUrl+'/en',{waitUntil:'domcontentloaded'});
  const siteSelect=page.getByRole('combobox').filter({hasText:'All sites'}).first();await expect(siteSelect).toBeVisible();await siteSelect.click();await page.getByRole('option',{name:'Owned O1 site',exact:true}).click();
  for(const [name,from,to,total,detections,newTotal,ongoing,queueTotal,queueDetections] of [['selected',T+25000,T+60000,2,3,0,2,1,2],['full',T,T+200000,3,6,3,0,2,4]]){
   const params=new URLSearchParams({from:String(from),to:String(to)}),sources=final.sources.filter(s=>s.ts>=from&&s.ts<to),ids=[...new Set(sources.map(s=>s.incidentId))].sort();
   const representatives=final.incidents.filter(i=>ids.includes(i.id)).map(i=>i.latestEventId).sort(),period={name,from,to,siteId,expected:{total,detections,newTotal,ongoing,queueTotal,queueDetections,incidentIds:ids}};proof.fixedPeriods.push(period);
   proof.browserStep=name+' Dashboard literal interval';await page.goto(webUrl+'/en?'+params,{waitUntil:'domcontentloaded'});await selectOwnedSite();
   const link=page.locator('a[href*="/alerts?"]').filter({hasText:/System Incidents/i}).first();await expect(link.locator('.text-3xl')).toHaveText(String(total));
   await expect(link).toContainText(new Date(from).toISOString());await expect(link).toContainText(new Date(to).toISOString());await expect(link).toContainText(siteId);
   const target=new URL(await link.getAttribute('href'),page.url());for(const [key,value]of Object.entries({from,to,siteId,view:'incidents',timeBasis:'detection_event_time'}))assert.equal(target.searchParams.get(key),String(value));assert.equal(target.searchParams.get('severity'),null);
   await expect.poll(async()=>{await settle();return latest('/web-api/alerts/stats',from,to,r=>!new URLSearchParams(r.search).has('severity'))?.response.total;}).toBe(total);
   const stats=latest('/web-api/alerts/stats',from,to,r=>!new URLSearchParams(r.search).has('severity')).response;
   assert.equal(stats.detectionTotal,detections);assert.equal(stats.newTotal,newTotal);assert.equal(stats.ongoingTotal,ongoing);assert.deepEqual(stats.items.map(i=>i.id).sort(),ids);assert.equal(stats.from,from);assert.equal(stats.to,to);
   period.dashboard={href:target.pathname+target.search,stats};checked(name+' Dashboard exact literal incident period/count/membership',period.dashboard);
   proof.browserStep=name+' Dashboard to actual Alerts';await link.click();await visibleRows(representatives);await settle();
   const list=latest('/web-api/alerts',from,to).response;assert.equal(list.meta.total,total);assert.deepEqual(list.data.map(r=>r.incidentId).sort(),ids);
   for(const row of list.data)assert.deepEqual([...row.sourceEventIds].sort(),final.sources.filter(s=>s.incidentId===row.incidentId).map(s=>s.id).sort());
   period.alerts=list;checked(name+' natural Dashboard→Alerts exact same period/site and whole source memberships',{url:page.url(),incidentIds:ids});
   // Actual source detail + natural Back; no invented incident detail endpoint.
   const member=final.incidents.find(i=>i.detectionCount===3);await page.getByTestId('alert-row-'+member.latestEventId).click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await expect(dialog).toContainText(/3 detections/);await dialog.locator('summary').filter({hasText:/Technical details/i}).click();await expect(dialog).toContainText('queue-rule');await expect(dialog).toContainText('queue-geometry');await page.keyboard.press('Escape');await expect(dialog).toBeHidden();await page.goBack();await expect.poll(()=>new URL(page.url()).pathname).toBe('/en');for(const[k,v]of params)assert.equal(new URL(page.url()).searchParams.get(k),v);await expect(page.locator('a[href*="/alerts?"]').filter({hasText:/System Incidents/i}).first().locator('.text-3xl')).toHaveText(String(total));checked(name+' native detail and Back retain literal Dashboard period',{sourceId:member.latestEventId,incidentId:member.id});
   proof.browserStep=name+' Analytics literal incident period';await page.goto(webUrl+'/en/analytics?'+params,{waitUntil:'domcontentloaded'});await selectOwnedSite();await page.getByRole('button',{name:'Operational',exact:true}).click();
   const analyticsLink=page.getByRole('link',{name:'Open Alerts',exact:true});await expect(analyticsLink).toBeVisible();const module=analyticsLink.locator('..');await expect(page.getByText(/Incident period \(UTC\)/).first()).toContainText(new Date(from).toISOString());await expect(page.getByText(/Incident period \(UTC\)/).first()).toContainText(new Date(to).toISOString());await expect(page.getByText(/Incident period \(UTC\)/).first()).toContainText(siteId);
   await expect.poll(async()=>{await settle();return latest('/web-api/analytics/infrastructure',from,to)?.response.alertsByFloor?.reduce((n,r)=>n+r.count,0);}).toBe(total);
   const infrastructure=latest('/web-api/analytics/infrastructure',from,to).response;assert.equal(infrastructure.alertsByZone.reduce((n,r)=>n+r.count,0),total);await expect(module).toContainText('('+total+')');
   await expect.poll(async()=>{await settle();return latest('/web-api/analytics/queue-breaches',from,to)?.response.detectionTotal;}).toBe(queueDetections);
   const queue=latest('/web-api/analytics/queue-breaches',from,to).response;assert.equal(queue.total,queueTotal);assert.equal(queue.timeBasis,'detection_event_time');assert.deepEqual(queue.items.map(r=>r.id).sort(),[...new Set(sources.filter(s=>s.type==='ai_rule_queue_threshold').map(s=>s.incidentId))].sort());
   const dest=new URL(await analyticsLink.getAttribute('href'),page.url());for(const[k,v]of Object.entries({from,to,siteId,view:'incidents',timeBasis:'detection_event_time',category:'operational'}))assert.equal(dest.searchParams.get(k),String(v));
   period.analytics={href:dest.pathname+dest.search,infrastructure,queue};checked(name+' actual Analytics grouped total and queue subset use identical literal range/site',period.analytics);
   await analyticsLink.click();await visibleRows(representatives);await settle();const analyticsList=latest('/web-api/alerts',from,to,r=>new URLSearchParams(r.search).get('category')==='operational').response;assert.deepEqual(analyticsList.data.map(r=>r.incidentId).sort(),ids);assert.equal(analyticsList.meta.total,total);period.analytics.list=analyticsList;checked(name+' Analytics→Alerts exact period/site/category and memberships',{url:page.url(),incidentIds:ids});
  }
  // Each invalid URL must stop these consumers before their default incident metric hooks mount.
  proof.invalidPeriods=[];
  for(const route of ['/en?from=1','/en?from=2&to=1','/en?from=1&from=1&to=2','/en/analytics?to=2','/en/analytics?from=NaN&to=2','/en/analytics?from=1&to=2&to=2']){
   proof.browserStep='invalid period '+route;await settle();const index=rows.length;await page.goto(webUrl+route,{waitUntil:'domcontentloaded'});await expect(page.getByRole('alert')).toContainText('Invalid incident period');await page.waitForTimeout(500);await settle();const requests=rows.slice(index).filter(r=>/\/(alerts(?:\/stats)?|analytics\/queue-breaches|analytics\/infrastructure)$/.test(r.path));proof.invalidPeriods.push({route,requests});assert.equal(requests.length,0,'invalid range must not mount/fetch an unrelated default incident period');
  }
  checked('six invalid partial/reversed/duplicate periods refuse visible default metric fallback',proof.invalidPeriods);assert.equal(blocked,0,'browser performs read-only navigation');proof.blockedBrowserWrites=blocked;
  proof.browserLimits=['Synthetic initial identities/grants and owned frame inputs; native HTTP/TCP owners/persistence and actual Web/BFF rendering/navigation are authoritative.','Same explicit from/to applies only to incident surfaces; risk/LPR/measurement/trend presets remain independent.','No observations at literal endpoints; native inclusive API boundary is not relabeled exclusive, and no cache/OIDC/mTLS/physical sensor/provider claim.'];await page.screenshot({path:prefix+'-browser.png',fullPage:true});
 }catch(e){proof.browserFailure={step:proof.browserStep,name:e.name,message:e.message};await settle();await page.screenshot({path:prefix+'-failure.png',fullPage:true}).catch(()=>{});throw e;}
 finally{fs.writeFileSync(prefix+'-browser.json',JSON.stringify({step:proof.browserStep,checks:proof.checks,responses:rows,periods:proof.fixedPeriods,invalidPeriods:proof.invalidPeriods,limits:proof.browserLimits,failure:proof.browserFailure,blockedBrowserWrites:blocked},null,2)+'\n');}
};
