'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
exports.run=async function(f){
 const {root,proof,webUrl,cleanup,prefix,tenantId,registryId,siteId,runId,media}=f;
 const {chromium,expect}=require(path.join(root,'apps/web/node_modules/@playwright/test'));
 const {encode}=require(require.resolve('next-auth/jwt',{paths:[path.join(root,'apps/web')]}));
 const result={completed:false,variants:[],reads:[],blockedWrites:[],productResponsesFulfilled:0,
  scope:{tenantId,registryId},declaredInputs:'Seven supported native ingest calls in a separate owned tenant; actual Google SDK reading owned loopback objects/faults. Synthetic initial human identity/grants only. Pending is a read in flight; expired legacy URL is not asset-expiry evidence.'};proof.da05Media=result;
 const browser=await chromium.launch({headless:true});cleanup.push(()=>browser.close());const context=await browser.newContext({viewport:{width:1366,height:900},serviceWorkers:'block'});cleanup.push(()=>context.close());
 await context.tracing.start({screenshots:true,snapshots:true});cleanup.push(()=>context.tracing.stop({path:prefix+'-media-trace.zip'}));
 await context.route('**/*',async route=>{const q=route.request(),u=new URL(q.url());if(/^https?:/.test(u.protocol)&&!['localhost','127.0.0.1'].includes(u.hostname))return route.abort('blockedbyclient');if(u.pathname.startsWith('/web-api/')&&!['GET','HEAD','OPTIONS'].includes(q.method())){result.blockedWrites.push({path:u.pathname,method:q.method()});return route.abort('blockedbyclient');}return route.continue();});
 const token=await encode({secret:process.env.NEXTAUTH_SECRET,maxAge:28800,token:{sub:'owned-'+tenantId,name:'Owned media fixture user',tenant:tenantId,roles:['admin'],authMode:'local-e2e',accessToken:'local-e2e-access-token-admin-M-'+runId,accessTokenExpires:Date.now()+28800000}});
 await context.addCookies([{name:'next-auth.session-token',value:token,url:webUrl+'/',httpOnly:true,sameSite:'Lax'},{name:'vv_tenant',value:tenantId,url:webUrl+'/',sameSite:'Lax'}]);
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('response',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/web-api/'))result.reads.push({path:u.pathname,status:r.status(),method:r.request().method(),at:new Date().toISOString()});});
 const get=async url=>page.evaluate(async url=>{const r=await fetch(url,{cache:'no-store'}),type=r.headers.get('content-type');const body=type?.includes('json')?await r.json():{bytes:(await r.arrayBuffer()).byteLength};return{status:r.status,type,body};},url);
 await page.goto(webUrl+'/en/alerts',{waitUntil:'domcontentloaded'});
 for(const declaration of proof.mediaInputs){
  const {kind,mode,input}=declaration,id=input.alertId,preview='/web-api/media/alerts/'+encodeURIComponent(id)+'/preview',clip='/web-api/media/alerts/'+encodeURIComponent(id)+'/clip';
  const native=await get('/web-api/alerts?view=events&alertId='+encodeURIComponent(id)+'&limit=200');assert.equal(native.status,200);assert.equal(native.body.data.length,1);const row=native.body.data[0];(result.nativeEventResponses??=[]).push({kind,response:native});assert.equal(row.id,id);assert.equal(row.cameraId,registryId);assert.equal(row.tenantId,tenantId);assert.equal(row.snapshotUrl,preview);assert.equal(row.alertRecordingUrl,clip);const params=new URLSearchParams({alertId:id,cameraId:registryId});await page.goto(webUrl+'/en/alerts?'+params,{waitUntil:'domcontentloaded'});
  const detail=page.getByRole('dialog').first();await expect(detail).toBeVisible();
  const entry={kind,mode,alertId:id,linkedIncidentId:proof.mediaRowsBeforeBrowser.find(x=>x.id===id).incidentId,nativeRow:row,preview,clip};result.variants.push(entry);
  if(kind==='pending')entry.inFlight=await detail.evaluate(n=>({text:n.innerText,images:[...n.querySelectorAll('img')].map(x=>({src:x.getAttribute('src'),complete:x.complete,naturalWidth:x.naturalWidth}))}));
  entry.transport=await get(preview);const healthy=['healthy','pending','expired-url'].includes(kind);
  if(healthy)assert.equal(entry.transport.status,200);else assert(entry.transport.status>=400);
  const open=detail.getByRole('button',{name:'Open alert snapshot preview',exact:true});await expect(open).toBeVisible();await open.click();const modal=page.getByRole('dialog',{name:'Alert snapshot',exact:true});await expect(modal).toBeVisible();const image=modal.locator('img');await expect(image).toHaveAttribute('src',preview);
  await expect.poll(()=>image.evaluate(n=>n.complete)).toBe(true);
  entry.image=await image.evaluate(n=>({src:n.getAttribute('src'),currentSrc:n.currentSrc,complete:n.complete,naturalWidth:n.naturalWidth,naturalHeight:n.naturalHeight}));
  entry.unavailableCopy=await modal.getByText('Media unavailable',{exact:true}).count();entry.retryControls=await modal.getByRole('button',{name:/retry|refresh/i}).count();entry.modalText=await modal.innerText();
  if(healthy)assert(entry.image.naturalWidth>0,'owned valid PNG must really decode');else assert.equal(entry.image.naturalWidth,0,'fault object must not falsely decode');
  await page.screenshot({path:prefix+'-media-'+kind+'.png'});await page.keyboard.press('Escape');await expect(modal).not.toBeVisible();
  if(kind==='healthy'||!healthy){
   await detail.getByRole('button',{name:'Watch the video clip',exact:true}).click();const videoDialog=page.getByRole('dialog',{name:'Alert recording clip',exact:true});await expect(videoDialog).toBeVisible();const video=videoDialog.locator('video');await expect(video).toHaveAttribute('src',clip);if(healthy)await expect.poll(()=>video.evaluate(n=>n.readyState)).toBeGreaterThanOrEqual(2);else await expect.poll(()=>video.evaluate(n=>n.error?.code??null)).not.toBe(null);entry.video=await video.evaluate(n=>({src:n.getAttribute('src'),currentSrc:n.currentSrc,readyState:n.readyState,error:n.error?.code??null,duration:n.duration,videoWidth:n.videoWidth,videoHeight:n.videoHeight}));entry.videoUnavailableCopy=await videoDialog.getByText('Media unavailable',{exact:true}).count();entry.videoRetryControls=await videoDialog.getByRole('button',{name:/retry|refresh/i}).count();if(healthy){assert.equal(entry.video.error,null);assert(entry.video.videoWidth>0);}else {assert(entry.video.error>0);assert.equal(entry.video.videoWidth,0);}await page.keyboard.press('Escape');
  }
  if(!healthy){
   media.setMode(id,'healthy');entry.afterExternalRecovery=await get(preview);assert.equal(entry.afterExternalRecovery.status,200);await open.click();const recovered=page.getByRole('dialog',{name:'Alert snapshot',exact:true}).locator('img');await expect.poll(()=>recovered.evaluate(n=>n.complete)).toBe(true);entry.afterCloseReopen=await recovered.evaluate(n=>({src:n.getAttribute('src'),naturalWidth:n.naturalWidth,complete:n.complete}));assert.equal(entry.afterCloseReopen.src,preview);entry.sameIntendedAsset=true;await page.keyboard.press('Escape');
  }
  await page.keyboard.press('Escape');
 }
 result.completed=true;result.actualTransportRequests=media.requests;
 result.honestFailureStates=result.variants.filter(x=>!['healthy','pending','expired-url'].includes(x.kind)).every(x=>x.unavailableCopy>0&&x.retryControls===1&&x.videoUnavailableCopy>0&&x.videoRetryControls===1);
 fs.writeFileSync(prefix+'-media-browser.json',JSON.stringify(result,null,2),{flag:'wx'});
 assert(result.honestFailureStates,'Actual unavailable image/clip resource must have honest unavailable copy and one bounded same-owner retry; no blank broken-image success state');
};
