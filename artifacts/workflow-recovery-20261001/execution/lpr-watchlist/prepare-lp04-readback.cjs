'use strict';
const fs=require('node:fs');
let browser=fs.readFileSync(__dirname+'/lp01-final-browser.cjs','utf8').replaceAll('LP01_RECEIPT_PATH','LP04_RECEIPT_PATH').replace('Six exact LP01 actions only','LP04 six real committed actions with blocked immediate detail transport; retry only owner details');
const start=browser.indexOf('    for (const fixture of manifest.visits.filter(v => v.decision)) {'),end=browser.indexOf('    proof.status =',start);
if(start<0||end<0)throw Error('Known six-action loop missing');
browser=browser.slice(0,start)+`    for(const fixture of manifest.visits.filter(v=>v.decision)) {
      await check('LP04',fixture.decision+': accepted save/detail transport failure → details retry → cold read',async()=>{
        const target=await page();await openVisit(target,fixture);let committed=false;let posts=0;
        target.on('response',response=>{if(new URL(response.url()).pathname.endsWith('/'+fixture.id+'/decision')&&response.ok()){committed=true;posts++;}});
        const detailPattern='**/web-api/lpr/visit-sessions/'+fixture.id;
        await target.route(detailPattern,route=>committed?route.abort('failed'):route.continue());
        const dialog=await confirmation(target,fixture,fixture.decision);const note='Saved unavailable '+fixture.decision+' note';
        await dialog.locator('#lpr-visit-decision-note').fill(note);await dialog.getByRole('button',{name:'Save decision',exact:true}).click();
        await expect(dialog).toContainText('accepted this decision, but the latest visit details are unavailable',{timeout:30000});
        const focusRetained=await dialog.evaluate(node=>node.contains(document.activeElement));
        await expect(dialog.locator('#lpr-visit-decision-note')).toHaveValue(note);assert.equal(posts,1);
        const [saved]=await ownerActions(fixture.id);assert.equal((await ownerActions(fixture.id)).length,1);assert.equal(saved.approvalNote,note);assert.equal(saved.decision,fixture.decision);assert.equal(saved.createdBySubject,'e2e-admin');
        await dialog.getByRole('button',{name:'Cancel',exact:true}).click();committed=false;
        await target.getByRole('dialog',{name:'Visit inspector',exact:true}).getByRole('button',{name:'Refresh visit',exact:true}).click();
        await expect(target.getByText(note,{exact:fixture.decision!=='escalated'})).toBeVisible({timeout:30000});assert.equal(posts,1);assert.equal((await ownerActions(fixture.id)).length,1);
        await target.unroute(detailPattern);await target.reload({waitUntil:'domcontentloaded'});await openVisit(target,fixture);
        await expect(target.getByText(note,{exact:fixture.decision!=='escalated'})).toBeVisible({timeout:30000});assert.equal((await ownerActions(fixture.id)).length,1);
        proof.focusObservations??=[];proof.focusObservations.push({visitId:fixture.id,decision:fixture.decision,focusRetained});save();
        assert.equal(focusRetained,true,'Saved-but-unavailable confirmation must retain keyboard focus within the dialog');
        await target.close();return {visitId:fixture.id,decision:fixture.decision,posts:1,durableActions:1,noteRetained:true,detailsRetryWithoutDecisionResubmission:true,focusRetained,coldRead:true};
      });
    }
`+browser.slice(end);
browser=browser.replaceAll('passed-lp01-six-actions','passed-lp04-six-actions');
fs.writeFileSync(__dirname+'/lp04-readback-browser.cjs',browser);
let driver=fs.readFileSync(__dirname+'/lp01-final-connected.cjs','utf8').replaceAll('lp01-final-','lp04-readback-').replaceAll('LP01_RECEIPT_PATH','LP04_RECEIPT_PATH').replaceAll('passed-lp01-six-actions','passed-lp04-six-actions').replace('"-ppe_jK42AXphvtb64TT5"','"48f2KkSWM-nEEIJr7ygqm"');
fs.writeFileSync(__dirname+'/lp04-readback-connected.cjs',driver);
console.log('NEW LP04 six-action saved/readback/focus/details-only retry driver prepared.');
