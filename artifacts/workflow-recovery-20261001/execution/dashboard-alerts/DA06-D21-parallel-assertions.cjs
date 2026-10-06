'use strict';
// Assertions only. Connected callers must provide genuine UI and independent native owner observations.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'),sorted=values=>[...values].sort();
function da06(observed){
 assert.equal(observed.productDataFulfilled,false,'mocked_API_cannot_accept_DA06');assert.equal(observed.socketPath,'/ws/alerts');assert.equal(observed.selectedBefore,observed.selectedAfter,'selected_public_id_must_survive_disconnect_catchup');assert.equal(observed.dialogCount,1);assert.equal(observed.duplicatePublicIds,0);assert.deepEqual(sorted(observed.listPublicIds),sorted(observed.nativePublicIds));assert.deepEqual(sorted(observed.detailPublicIds),sorted(observed.nativeDetailPublicIds));assert.equal(observed.browserDetectionCount,observed.nativeDetectionCount);assert.equal(observed.disconnectedObserved,true);assert.equal(observed.reconnectedObserved,true);assert.equal(observed.staleMarkerObserved,true,'actual_stale_or_last_updated_marker_required');assert.equal(observed.filterChangedAndRemoved,true);assert.equal(observed.deniedForeignLeaks,0);assert.equal(observed.independentColdMatched,true);return true;
}
function d21(observed){
 assert.equal(observed.productDataFulfilled,false,'mocked_API_cannot_accept_D21');assert.equal(observed.editorStayedOpen,true);assert.equal(observed.draftHashBeforeWorker,observed.draftHashAfterWorker,'worker_poll_must_not_erase_edits');assert.equal(observed.selectedRuleBefore,observed.selectedRuleAfter);assert.deepEqual(sorted(observed.ruleIdsBefore),sorted(observed.ruleIdsAfter));assert.equal(observed.delayedApply.calibrationVersion,observed.firstPublishedVersion);assert(observed.delayedApply.appliedAt&&observed.delayedApply.processorGeneration,'ready_without_explicit_application_is_not_applied');assert.equal(observed.partial.status,'blocked');assert(observed.partial.ruleReadiness.some(row=>row.status==='blocked'));assert(observed.partial.ruleReadiness.some(row=>row.status==='ready'));assert.equal(observed.partial.appliedAt,undefined);assert.equal(observed.correctedPublishedVersion,observed.firstPublishedVersion+1);assert.equal(observed.correctedApply.calibrationVersion,observed.correctedPublishedVersion);assert(observed.correctedApply.appliedAt&&observed.correctedApply.processorGeneration);assert.equal(observed.staleResponseStatus,409);assert.equal(observed.nativeBeforeStaleHash,observed.nativeAfterStaleHash);assert.equal(observed.browserAppliedVersion,observed.correctedPublishedVersion);assert.equal(observed.independentColdMatched,true);return true;
}
async function da06Page(page,{nativePublicIds,selectedPublicId,cameraDisplayName,requireStaleMarker=false}){
 const path=require('node:path'),{expect}=require(path.resolve(__dirname,'../../../../apps/web/node_modules/@playwright/test'));
 for(const id of nativePublicIds)await expect(page.getByTestId('alert-row-'+id)).toHaveCount(1);
 const dialog=page.getByRole('dialog');await expect(dialog).toHaveCount(1);await expect(dialog).toBeVisible();await expect(dialog).toContainText(cameraDisplayName);assert.equal(new URL(page.url()).searchParams.get('alertId'),selectedPublicId,'same_selected_public_deep_link');
 if(requireStaleMarker)await expect(page.getByText(/last updated|last synchronized|offline|stale/i).first()).toBeVisible();
 return{dialogCount:1,selectedPublicId,visibleOwnedRows:nativePublicIds.length,staleMarkerRequired:requireStaleMarker};
}
async function d21Page(page,{publishedVersion,draftName,ruleNames,report,applicationVersion}){
 const path=require('node:path'),{expect}=require(path.resolve(__dirname,'../../../../apps/web/node_modules/@playwright/test')),review=page.getByTestId('measurement-readiness-review');
 await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();await expect(review).toBeVisible();await expect(review).toContainText('Published version: v'+publishedVersion);await expect(page.getByLabel('Rule name',{exact:true})).toHaveValue(draftName);
 for(const name of ruleNames)await expect(review.getByRole('row').filter({hasText:name})).toHaveCount(1);
 if(applicationVersion!==undefined)await expect(review).toContainText('Last application receipt: v'+applicationVersion);else await expect(review).toContainText('Last application receipt: not reported');
 if(report.status==='blocked'){await expect(review).toContainText('blocked; checked');await expect(review).toContainText('ready; checked');await expect(review).toContainText('application unconfirmed');}
 if(report.appliedAt&&report.processorGeneration)await expect(review).toContainText('application receipt recorded');
 return{publishedVersion,draftName,ruleNames,applicationVersion:applicationVersion??null};
}
module.exports={hash,da06,d21,da06Page,d21Page};
