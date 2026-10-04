'use strict';
const fs=require('node:fs');
let browser=fs.readFileSync(__dirname+'/lp01-final-browser.cjs','utf8').replaceAll('LP01_RECEIPT_PATH','LP03_RECEIPT_PATH').replace('Six exact LP01 actions only','LP03 transport faults only: six before-commit and six lost-after-native-commit actions; pending escalation stays a retry');
const start=browser.indexOf('    for (const fixture of manifest.visits.filter(v => v.decision)) {');
const end=browser.indexOf('    proof.status =',start);
if(start<0||end<0)throw Error('Exact loop boundaries missing');
const body=`    for(const fixture of manifest.visits.filter(v=>v.decision)) {
      await check('LP03',fixture.scenario+': '+fixture.decision+' uncertain transport → same-key retry → cold history',async()=>{
        const target=await page();await openVisit(target,fixture);const before=await visits.findOne({tenantId:manifest.tenantId,id:fixture.id});
        const routePattern=\`**/web-api/lpr/visit-sessions/\${fixture.id}/decision\`;const detailsPattern=\`**/web-api/lpr/visit-sessions/\${fixture.id}\`;
        const attempts=[];let first=true,blockDetails=false,realReceipt;
        await target.route(routePattern,async route=>{
          attempts.push({key:route.request().headers()['idempotency-key'],body:route.request().postDataJSON()});
          if(!first)return route.continue();first=false;blockDetails=true;
          if(fixture.scenario==='lost-after-commit'){const response=await route.fetch();assert.equal(response.status(),201);realReceipt=await response.json();}
          return route.abort('failed');
        });
        await target.route(detailsPattern,route=>blockDetails?route.abort('failed'):route.continue());
        const dialog=await confirmation(target,fixture,fixture.decision);const note='Uncertain '+fixture.scenario+' '+fixture.decision+' note';
        await dialog.locator('#lpr-visit-decision-note').fill(note);await dialog.getByRole('button',{name:'Save decision',exact:true}).click();
        await expect(dialog.getByRole('button',{name:'Retry same decision',exact:true})).toBeVisible({timeout:30000});
        assert.equal((await ownerActions(fixture.id)).length,fixture.scenario==='precommit'?0:1);
        if(fixture.scenario==='precommit')assert.deepEqual(await visits.findOne({tenantId:manifest.tenantId,id:fixture.id}),before);
        else assert.ok(realReceipt?.status==='recorded'&&realReceipt.actionId&&realReceipt.visitId===fixture.id);
        await expect(dialog.locator('#lpr-visit-decision-note')).toHaveValue(note);await expect(dialog.locator('#lpr-visit-decision-note')).toHaveAttribute('readonly','');
        blockDetails=false;await dialog.getByRole('button',{name:'Retry same decision',exact:true}).click();
        if(fixture.decision==='escalated')await expect(target.locator('body')).toContainText('Decision saved. Escalation delivery is pending',{timeout:30000});
        else await expect(dialog.getByRole('button',{name:'Done',exact:true})).toBeVisible({timeout:30000});
        assert.equal(attempts.length,2);assert.ok(attempts[0].key);assert.equal(attempts[0].key,attempts[1].key);assert.deepEqual(attempts[0].body,attempts[1].body);
        const [saved]=await ownerActions(fixture.id);assert.equal((await ownerActions(fixture.id)).length,1);assert.equal(saved.decision,fixture.decision);assert.equal(saved.approvalNote,note);assert.equal(saved.idempotencyKey,attempts[0].key);assert.equal(saved.createdBySubject,'e2e-admin');assert.ok(Number.isFinite(saved.createdAt));
        await target.unroute(routePattern);await target.unroute(detailsPattern);await target.reload({waitUntil:'domcontentloaded'});await openVisit(target,fixture);
        await expect(target.getByText(note,{exact:fixture.decision!=='escalated'})).toBeVisible({timeout:30000});assert.equal((await ownerActions(fixture.id)).length,1);
        const cold=await lpr('lpr.visit_session',{id:fixture.id});assert.ok(JSON.stringify(cold).includes(saved.id));assert.ok(JSON.stringify(cold).includes(note));
        await target.close();return {visitId:fixture.id,decision:fixture.decision,scenario:fixture.scenario,attempts:2,sameKey:true,durableActions:1,actionId:saved.id,note,actor:saved.createdBySubject,time:saved.createdAt,coldOwnerAndBrowser:true};
      });
    }
`;
browser=browser.slice(0,start)+body+browser.slice(end);
browser=browser.replaceAll('passed-lp01-six-actions','passed-lp03-twelve-uncertainty');
fs.writeFileSync(__dirname+'/lp03-uncertainty-browser.cjs',browser);
let driver=fs.readFileSync(__dirname+'/lp01-final-connected.cjs','utf8').replaceAll('lp01-final-','lp03-uncertainty-').replaceAll('LP01_RECEIPT_PATH','LP03_RECEIPT_PATH').replaceAll('passed-lp01-six-actions','passed-lp03-twelve-uncertainty').replace('proof.browser.checks.length,6','proof.browser.checks.length,12');
const fixtureStart=driver.indexOf('    const fixtureVisits =');const fixtureEnd=driver.indexOf('\n    await visits.insertMany',fixtureStart);
if(fixtureStart<0||fixtureEnd<0)throw Error('Fixture anchors missing');
driver=driver.slice(0,fixtureStart)+`    const fixtureVisits=['precommit','lost-after-commit'].flatMap((scenario,s)=>actions.map((decision,i)=>({id:\`owned-\${scenario}-\${decision}\`,plateText:\`SYNTH\${String(s*6+i+1).padStart(3,'0')}\`,decision,scenario})));`+driver.slice(fixtureEnd);
fs.writeFileSync(__dirname+'/lp03-uncertainty-connected.cjs',driver);
console.log('New12-scenario LP03 native/browser drivers prepared; no product edits or runtime launch.');
