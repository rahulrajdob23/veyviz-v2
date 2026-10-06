'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),mongoose=require('mongoose'),c=require('../applying-human/Applying-human-common.cjs'),r=require('../ai-sync/runtime.cjs');
process.once('message',async input=>{
 const receipt={kind:'C01-connected-prefix-independent-cold',completed:false,ownerWrites:0,authFlows:0,fullChainComplete:false},file=path.join(__dirname,'C01-C02-cold-'+Date.now()+'.json');let connection,browser;
 try{
  require('./C01-C02-native-custody-20261006.cjs').verify();assert.match(input.fixture.database,/^workflow_d21_[a-f0-9]{32}$/);assert(input.callbackProof?.human&&input.storageState?.cookies?.length,'genuine parent code-flow session binding required');
  connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:input.fixture.database,autoCreate:false,autoIndex:false,maxPoolSize:1}).asPromise();
  const p=f=>r.product('topology',f+'.js'),model=(name,file,schema)=>connection.model('CCold'+name,p('models/'+file+'.model')[schema]);
  const calibrations=model('Calibrations','camera-calibration','CameraCalibrationSchema'),cameras=model('Cameras','camera','CameraSchema'),native=new(p('services/camera-calibrations.service').CameraCalibrationsService)(calibrations,cameras);
  const owner=(await native.getForCamera(input.fixture.scope.tenantId,input.fixture.camera.id)).data;assert.deepEqual(owner.published,input.expected.published);const before=await c.whole(connection);
  const {chromium,expect}=require(path.join(c.root,'apps/web/node_modules/@playwright/test'));browser=await chromium.launch({headless:true,args:['--disable-dev-shm-usage']});const context=await browser.newContext({storageState:input.storageState,viewport:{width:1280,height:1000},serviceWorkers:'block'}),page=await context.newPage();
  const url=new URL('en/admin/tools/drawing?cameraId='+encodeURIComponent(input.fixture.camera.id),input.webUrl);await page.goto(url.href,{waitUntil:'domcontentloaded'});const editor=page.getByTestId('drawing-rule-set-editor');await expect(editor).toBeVisible({timeout:20000});
  const reply=await context.request.get(new URL('/web-api/topology/cameras/'+encodeURIComponent(input.fixture.camera.id)+'/calibration',input.webUrl).href);assert.equal(reply.status(),200);const body=await reply.json();assert.deepEqual(body.data.published,input.expected.published);
  for(const id of input.expected.identity.ruleIds){await editor.getByLabel('Select drawing rule').selectOption(id);await expect(editor).toContainText(input.expected.identity.geometryId);}
  const checkpoint=JSON.parse(fs.readFileSync(path.join(input.workerStateDirectory,'active-config.json')));assert.equal(checkpoint.appliedCursor,input.expected.applied.appliedCursor);assert.equal(require('../ai-sync/applying-mock/active-config.cjs').hash(checkpoint.active),input.expected.applied.activeSHA);assert.equal(await c.whole(connection),before);
  receipt.identity=input.expected.identity;receipt.actualHTTPStatus=reply.status();receipt.nativeOwnerMatched=true;receipt.actualUIRuleIDsMatched=true;receipt.sameObservedHumanSession=true;receipt.workerCheckpointMatched=true;receipt.completed=true;
 }catch(error){receipt.error=c.publicError(error);process.exitCode=1;}
 finally{await browser?.close();await connection?.close();fs.writeFileSync(file,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({artifact:path.relative(c.root,file),sha256:c.sha(fs.readFileSync(file)),completed:receipt.completed}));}
});
