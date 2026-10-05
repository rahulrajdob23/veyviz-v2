'use strict';
// Genuine Web/Gateway GETs only. Native read-summary projection maintenance is retained.
const assert=require('node:assert/strict');
const exactGetPaths=['/api/lpr/lnpr-events','/api/lpr/lnpr-stats','/api/lpr/visit-sessions','/api/lpr/visit-summary'];
function matches(method,path){return method==='GET'&&(exactGetPaths.includes(path)||/^\/api\/lpr\/visit-sessions\/[^/]+$/.test(path));}
async function run({context,webUrl,human,dataset:d,measurement,proof}){
 assert(['operator','viewer','foreign'].includes(human.key));assert.equal(new URL(webUrl).hostname,'127.0.0.1');
 const empty=human.key==='foreign',camera=d.topology.newCameras[0],query=new URLSearchParams({cameraId:camera.id,from:String(measurement.from),to:String(measurement.to)}).toString();
 const read=async(route,status=200)=>{const response=await context.request.get(new URL('web-api/lpr/'+route,webUrl).href,{maxRedirects:0,timeout:8000});proof.http.push({method:'GET',route:'lpr/'+route,status:response.status()});assert.equal(response.status(),status,'original_LPR_scoped_native_status:'+route);return status===200?response.json():null;};
 const events=await read('lnpr-events?'+query),stats=await read('lnpr-stats?'+query),visits=await read('visit-sessions?'+query),summary=await read('visit-summary?'+query);
 assert.equal(events.meta.total,empty?0:2);assert.equal(events.data.length,empty?0:2);assert.equal(stats.totalDetections,empty?0:2);assert.equal(stats.uniquePlates,empty?0:1);
 assert.equal(visits.meta.total,empty?0:2);assert.equal(summary.totalVisits,empty?0:2);assert.equal(summary.uniqueVehicles,empty?0:1);
 if(empty){assert.deepEqual(events.data,[]);assert.deepEqual(visits.data,[]);await read('visit-sessions/'+d.a09.lpr.visitIds[0],404);}else{
  assert.deepEqual(visits.data.map(row=>row.id).sort(),[...d.a09.lpr.visitIds].sort());const visit=await read('visit-sessions/'+d.a09.lpr.visitIds[0]);assert.equal(visit.id,d.a09.lpr.visitIds[0]);
  await read('visit-sessions/'+d.scope.prefix+'-visit-never-created',404);
 }
 // No tenant-wide policy permission is added. This denial is a required scope boundary.
 await read('vehicle-policies',403);
 proof.checks.push({name:empty?'original five LPR routes: foreign/empty camera ACL cannot guess owned camera or visit':'original five LPR routes: assigned camera two visits/one vehicle and unknown visit404',passed:true,nativeCameraScope:true,ignoredSiteFilterUsed:false,policyInventoryDenied:true});
}
module.exports={run,matches,exactGetPaths};
if(require.main===module){assert(exactGetPaths.every(path=>matches('GET',path)));assert(matches('GET','/api/lpr/visit-sessions/owned-id'));for(const path of ['/api/lpr/vehicle-policies','/api/lpr/purposes','/api/lpr/visit-sessions/a/extra','/api/lpr/visit-sessions/'])assert(!matches('GET',path));assert(!matches('POST',exactGetPaths[0]));console.log(JSON.stringify({selfCheck:true,exactRoutes:5,excludedRoutes:4,nonGetDenied:true,effectsExecuted:0,authenticationFlows:0,acceptance:false}));}
