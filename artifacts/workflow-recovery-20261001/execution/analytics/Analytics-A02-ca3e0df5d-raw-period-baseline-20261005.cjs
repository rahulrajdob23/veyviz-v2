'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{EJSON}=require('bson');
const digest=rows=>crypto.createHash('sha256').update(EJSON.stringify(rows,{relaxed:false})).digest('hex');
async function capture({connection,dataset,measurement}){
 const tenantId=dataset.scope.tenantId,siteId=dataset.scope.siteId,from=measurement.from,to=measurement.to;
 assert(Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&from<to);
 const cameras=await connection.db.collection('cameras').find({tenantId,siteId}).sort({_id:1}).limit(17).toArray();assert(cameras.length<=16,'bounded_owned_camera_inventory');
 const keys=[...new Set(cameras.flatMap(row=>[row.id,row.cameraId]).filter(Boolean))].sort();assert.equal(cameras.length,4,'current_owned_site_four_camera_baseline');
 const profiles=await connection.db.collection('watchlist_people').find({tenantId,withdrawal:{$exists:false}}).sort({_id:1}).limit(17).toArray();assert(profiles.length<=16,'bounded_retained_profile_inventory');
 const matches=await connection.db.collection('watchlist_matches').find({tenantId,occurredAt:{$gte:new Date(from),$lt:new Date(to)},$or:[{'match.cameraResourceId':{$in:keys}},{'match.cameraId':{$in:keys}}]}).sort({_id:1}).limit(65).toArray();assert(matches.length<=64,'bounded_current_period_retained_matches');
 const seen=new Set(),counts={matched:0,belowThreshold:0,indeterminate:0,unknownDecision:0};
 for(const row of matches){assert(typeof row.matchId==='string');if(seen.has(row.matchId))continue;seen.add(row.matchId);counts[({matched:'matched',below_threshold:'belowThreshold',indeterminate:'indeterminate'})[row.match?.decision]??'unknownDecision']++;}
 return{capturedAt:new Date().toISOString(),tenantId,siteId,from,to,rawEJSON:{cameras:EJSON.stringify(cameras,{relaxed:false}),profiles:EJSON.stringify(profiles,{relaxed:false}),matches:EJSON.stringify(matches,{relaxed:false})},sha256:{cameras:digest(cameras),profiles:digest(profiles),matches:digest(matches)},expected:{profileInventory:profiles.length,confirmedMatchAlerts:counts.matched,belowThresholdMatchAlerts:counts.belowThreshold,indeterminateMatchAlerts:counts.indeterminate,unknownDecisionMatchAlerts:counts.unknownDecision},qualification:'Independent bounded native raw rows, half-open period and matchId deduplication; no report output used as oracle'};
}
module.exports={capture};
